"""
Basketball ML Predictor
=======================
Trains on historical KenPom-style team stats from sports-reference:
  - Pace, Offensive/Defensive Rating
  - Four Factors: eFG%, TOV%, ORB%, FT rate (both offense & defense sides)
  - 3-point attempt rate, 3P%, SRS, SOS

For each pair of historical teams, the team with the higher SRS is treated as
the winner. The model learns to map stat differentials → win probability.
"""

import os
import re
import threading
import numpy as np
import joblib
import requests

# ---------------------------------------------------------------------------
# Feature columns (must match column names returned by scraper)
# ---------------------------------------------------------------------------

FEATURE_COLS = [
    "pace",          # possessions per 40 min
    "off_rtg",       # offensive rating (pts per 100 poss)
    "def_rtg",       # defensive rating (pts allowed per 100 poss)
    "off_efg_pct",   # effective FG% (offense)
    "off_tov_pct",   # turnover % (offense)
    "off_orb_pct",   # offensive rebound %
    "off_ft_per_fga",# FT rate (offense)
    "def_efg_pct",   # opponent effective FG% (defense)
    "def_tov_pct",   # opponent TOV% – forced turnovers
    "def_orb_pct",   # opponent ORB% (defensive rebounding quality)
    "def_ft_per_fga",# opponent FT rate (defense foul discipline)
    "three_point_attempt_rate",  # 3PAr – how often they shoot 3s
    "fg3_pct",       # 3-point shooting %
    "srs",           # simple rating system (overall strength)
    "sos",           # strength of schedule
]

MODEL_PATH = os.path.join(os.path.dirname(__file__), "bball_model.pkl")

# Module-level state
_model = None
_team_stats_cache: dict[int, dict[str, dict]] = {}  # {season: {slug: features}}

# Training status (for the background-thread approach)
_train_status = {"state": "idle", "message": "", "result": None}
_train_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _safe_float(val, default: float = 0.0) -> float:
    try:
        v = float(val)
        return v if np.isfinite(v) else default
    except (TypeError, ValueError):
        return default


def _slug_from_link(link: str) -> str:
    """Extract team slug from a sports-reference href."""
    if not link:
        return ""
    m = re.search(r"/cbb/schools/([^/]+)/", link)
    return m.group(1) if m else ""


def _row_to_features(row: dict) -> dict:
    """Convert a scraped advanced-stats row to a float feature dict."""
    return {col: _safe_float(row.get(col)) for col in FEATURE_COLS}


# ---------------------------------------------------------------------------
# Team feature lookup
# ---------------------------------------------------------------------------

def get_team_features(slug: str, season: int) -> dict | None:
    """Return the feature vector for a team-season, loading data if needed."""
    if season not in _team_stats_cache:
        _load_season(season)
    return _team_stats_cache.get(season, {}).get(slug)


def _load_season(season: int):
    """Fetch and cache advanced stats for all teams in *season*."""
    import scraper
    rows = scraper.get_advanced_team_stats(season)
    season_map: dict[str, dict] = {}
    for row in rows:
        slug = _slug_from_link(row.get("school_name_link", ""))
        if slug:
            season_map[slug] = _row_to_features(row)
    _team_stats_cache[season] = season_map
    return season_map


# ---------------------------------------------------------------------------
# Training data
# ---------------------------------------------------------------------------

def build_training_data(seasons: list[int], pairs_per_season: int = 6000):
    """
    For each season, randomly sample *pairs_per_season* team pairs.
    Label = 1 when team_a has higher SRS (stronger team).
    Features = element-wise difference (team_a_feat - team_b_feat).

    Returns (X, y) as numpy arrays.
    """
    import scraper

    X_rows, y_rows = [], []
    rng = np.random.default_rng(42)

    for season in seasons:
        print(f"  Collecting {season}…", flush=True)
        try:
            rows = scraper.get_advanced_team_stats(season)
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code == 403:
                raise RuntimeError(
                    "Training unavailable: Sports Reference blocks advanced stats, "
                    "and ESPN's live stats do not provide compatible model features."
                ) from exc
            print(f"  Season {season} failed: {exc}", flush=True)
            continue
        except Exception as exc:
            print(f"  ⚠  Season {season} failed: {exc}", flush=True)
            continue

        # Build list of (slug, features, srs)
        teams = []
        season_map: dict[str, dict] = {}
        for row in rows:
            slug = _slug_from_link(row.get("school_name_link", ""))
            if not slug:
                continue
            feats = _row_to_features(row)
            season_map[slug] = feats
            teams.append((slug, feats, _safe_float(row.get("srs"))))

        _team_stats_cache[season] = season_map

        if len(teams) < 2:
            print(f"  ⚠  Season {season}: too few teams ({len(teams)})", flush=True)
            continue

        # Random pairwise sampling
        n = len(teams)
        max_pairs = n * (n - 1) // 2
        k = min(pairs_per_season, max_pairs)
        sampled_pairs: set[tuple[int, int]] = set()
        attempts = 0
        while len(sampled_pairs) < k and attempts < k * 10:
            i, j = rng.integers(0, n, size=2)
            if i != j:
                pair = (min(i, j), max(i, j))
                sampled_pairs.add(pair)
            attempts += 1

        pair_count = 0
        for i, j in sampled_pairs:
            _, feat_a, srs_a = teams[i]
            _, feat_b, srs_b = teams[j]
            srs_diff = srs_a - srs_b
            if abs(srs_diff) < 0.5:   # skip near-ties — too noisy for training
                continue
            diff = [feat_a.get(c, 0.0) - feat_b.get(c, 0.0) for c in FEATURE_COLS]
            label = 1 if srs_diff > 0 else 0
            X_rows.append(diff)
            y_rows.append(label)
            # Add the symmetric example to keep balanced classes
            X_rows.append([-d for d in diff])
            y_rows.append(1 - label)
            pair_count += 1

        print(f"  Season {season}: {len(teams)} teams → {pair_count} usable pairs", flush=True)

    return np.array(X_rows, dtype=np.float32), np.array(y_rows, dtype=np.int32)


# ---------------------------------------------------------------------------
# Train / load
# ---------------------------------------------------------------------------

def train(seasons: list[int] | None = None, verbose: bool = True) -> dict:
    """Train the model on historical seasons and persist to disk."""
    global _model

    from sklearn.ensemble import GradientBoostingClassifier
    from sklearn.preprocessing import StandardScaler
    from sklearn.pipeline import Pipeline
    from sklearn.model_selection import cross_val_score

    if seasons is None:
        seasons = list(range(2018, 2025))   # 2017-18 through 2023-24

    if verbose:
        print(f"Building training data for seasons {seasons}…", flush=True)

    X, y = build_training_data(seasons)

    if len(X) < 100:
        raise RuntimeError(
            f"Only {len(X)} training examples collected — check scraper/network."
        )

    if verbose:
        print(f"Training on {len(X):,} examples with {X.shape[1]} features…", flush=True)

    pipeline = Pipeline([
        ("scaler", StandardScaler()),
        ("clf", GradientBoostingClassifier(
            n_estimators=150,
            max_depth=4,
            learning_rate=0.08,
            subsample=0.8,
            min_samples_leaf=20,
            random_state=42,
        )),
    ])

    # Quick 3-fold CV estimate before full fit
    cv_scores = cross_val_score(pipeline, X, y, cv=3, scoring="accuracy", n_jobs=-1)
    cv_mean = float(cv_scores.mean())
    if verbose:
        print(f"CV accuracy: {cv_mean:.3f} ± {cv_scores.std():.3f}", flush=True)

    pipeline.fit(X, y)
    _model = pipeline
    joblib.dump(pipeline, MODEL_PATH)

    if verbose:
        print(f"Model saved → {MODEL_PATH}", flush=True)

    return {
        "examples": len(X),
        "features": int(X.shape[1]),
        "seasons": seasons,
        "cv_accuracy": round(cv_mean, 4),
        "feature_names": FEATURE_COLS,
    }


def load_model() -> bool:
    """Load persisted model from disk. Returns True if successful."""
    global _model
    if _model is not None:
        return True
    if os.path.exists(MODEL_PATH):
        _model = joblib.load(MODEL_PATH)
        return True
    return False


# ---------------------------------------------------------------------------
# Background training
# ---------------------------------------------------------------------------

def train_background(seasons: list[int] | None = None):
    """Launch training in a daemon thread; track progress via get_train_status()."""
    global _train_status

    with _train_lock:
        if _train_status["state"] == "running":
            return  # already in progress

        _train_status = {"state": "running", "message": "Training started…", "result": None}

    def _run():
        global _train_status
        try:
            result = train(seasons=seasons, verbose=True)
            with _train_lock:
                _train_status = {"state": "done", "message": "Training complete.", "result": result}
        except Exception as exc:
            with _train_lock:
                _train_status = {"state": "error", "message": str(exc), "result": None}

    t = threading.Thread(target=_run, daemon=True)
    t.start()


def get_train_status() -> dict:
    with _train_lock:
        return dict(_train_status)


# ---------------------------------------------------------------------------
# Prediction
# ---------------------------------------------------------------------------

# Stat labels shown to the user, and whether lower is better for team_a
_STAT_META = [
    ("pace",                     "Pace (poss/40 min)",       False),
    ("off_rtg",                  "Offensive Rating",          False),
    ("def_rtg",                  "Defensive Rating",          True),   # lower = better defense
    ("off_efg_pct",              "eFG% (Offense)",            False),
    ("off_tov_pct",              "Turnover % (Offense)",      True),   # lower = fewer giveaways
    ("off_orb_pct",              "Off Rebound %",             False),
    ("off_ft_per_fga",           "FT Rate (Offense)",         False),
    ("def_efg_pct",              "Opp eFG% (Defense)",        True),   # lower = better defense
    ("def_tov_pct",              "Forced TO %",               False),
    ("def_orb_pct",              "Opp ORB % Allowed",         True),
    ("def_ft_per_fga",           "Opp FT Rate (Defense)",     True),
    ("three_point_attempt_rate", "3-Point Attempt Rate",      False),
    ("fg3_pct",                  "3-Point %",                 False),
    ("srs",                      "SRS (Overall Strength)",    False),
    ("sos",                      "Strength of Schedule",      False),
]


def predict(team_a_slug: str, team_b_slug: str, season: int | None = None) -> dict:
    """
    Predict the win probability for team_a vs team_b in *season*.

    Returns a dict with win probabilities, predicted winner, confidence,
    and a breakdown of stat advantages.
    """
    if season is None:
        season = scraper.get_current_season()

    if team_a_slug.startswith("espn-") or team_b_slug.startswith("espn-"):
        return {"error": "Prediction unavailable for ESPN teams: this model requires Sports Reference advanced stats."}

    if not load_model():
        return {
            "error": (
                "Model not trained yet. Training requires Sports Reference advanced stats; "
                "the live ESPN fallback does not provide compatible model features."
            )
        }

    try:
        feat_a = get_team_features(team_a_slug, season)
        feat_b = get_team_features(team_b_slug, season)
    except requests.HTTPError as exc:
        if exc.response is not None and exc.response.status_code in (403, 404):
            return {"error": "Prediction unavailable: Sports Reference advanced stats cannot be accessed, and ESPN stats are not compatible with this model."}
        raise

    if feat_a is None:
        return {"error": f"No advanced stats found for '{team_a_slug}' in {season} season."}
    if feat_b is None:
        return {"error": f"No advanced stats found for '{team_b_slug}' in {season} season."}

    diff = np.array(
        [[feat_a.get(c, 0.0) - feat_b.get(c, 0.0) for c in FEATURE_COLS]],
        dtype=np.float32,
    )

    proba = _model.predict_proba(diff)[0]
    # proba[1] = P(team_a wins), proba[0] = P(team_b wins)
    prob_a = float(proba[1])
    prob_b = float(proba[0])

    # Feature importances (if GBM)
    importances: dict[str, float] = {}
    try:
        clf = _model.named_steps["clf"]
        fi = clf.feature_importances_
        importances = {FEATURE_COLS[i]: round(float(fi[i]), 4) for i in range(len(FEATURE_COLS))}
    except Exception:
        pass

    # Build per-stat advantage breakdown
    advantages = []
    for col, label, lower_is_better in _STAT_META:
        val_a = feat_a.get(col, 0.0)
        val_b = feat_b.get(col, 0.0)
        diff_val = val_a - val_b
        if lower_is_better:
            better_team = "b" if diff_val > 0 else "a"
        else:
            better_team = "a" if diff_val > 0 else "b"
        advantages.append({
            "stat":        label,
            "key":         col,
            "team_a":      round(val_a, 3),
            "team_b":      round(val_b, 3),
            "diff":        round(diff_val, 3),
            "better_team": better_team,
            "importance":  importances.get(col, 0.0),
        })

    return {
        "team_a": {"slug": team_a_slug, "win_prob": round(prob_a, 4)},
        "team_b": {"slug": team_b_slug, "win_prob": round(prob_b, 4)},
        "predicted_winner": team_a_slug if prob_a >= 0.5 else team_b_slug,
        "confidence": round(max(prob_a, prob_b), 4),
        "advantages": advantages,
        "model_trained": True,
    }
