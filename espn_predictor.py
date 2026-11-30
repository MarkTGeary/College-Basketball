"""Simple matchup estimates from ESPN's available season team statistics.

These are heuristic probabilities, not a model fitted to historical game results.
"""

import math
import re

import espn


# Positive weights favor larger values; turnovers favor smaller values.
STATS = (
    ("pts", "Points per game", 0.30, False, True),
    ("fg_pct", "Field goal %", 0.17, False, False),
    ("fg3_pct", "3-point %", 0.12, False, False),
    ("ft_pct", "Free throw %", 0.04, False, False),
    ("trb", "Rebounds per game", 0.14, False, True),
    ("ast", "Assists per game", 0.08, False, True),
    ("stl", "Steals per game", 0.06, False, True),
    ("blk", "Blocks per game", 0.03, False, True),
    ("tov", "Turnovers per game", 0.06, True, True),
)


def _number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError):
        return None


def _features(row):
    games = _number(row.get("games"))
    if not games or games <= 0:
        return None
    values = {}
    for key, _, _, _, per_game in STATS:
        value = _number(row.get(key))
        if value is None:
            continue
        if per_game:
            value /= games
        elif value <= 1:
            value *= 100
        values[key] = value
    return values, games


def _slug(row):
    match = re.search(r"/schools/espn-([^/]+)/", row.get("school_name_link", ""))
    return f"espn-{match.group(1)}" if match else None


def predict(team_a_slug, team_b_slug, season):
    """Estimate a matchup using comparable ESPN team-season rows."""
    if team_a_slug == team_b_slug:
        return {"error": "Select two different teams."}

    rows = espn.team_season_rows(season)
    by_slug = {_slug(row): row for row in rows}
    a = by_slug.get(team_a_slug)
    b = by_slug.get(team_b_slug)
    if a is None or b is None:
        return {"error": "ESPN season stats are unavailable for one or both teams."}

    league = [item for row in rows if (item := _features(row)) is not None]
    features_a = _features(a)
    features_b = _features(b)
    if features_a is None or features_b is None:
        return {"error": "ESPN has no games played for one or both teams this season."}
    values_a, games_a = features_a
    values_b, games_b = features_b

    advantages = []
    score = 0.0
    total_weight = 0.0
    for key, label, weight, lower_is_better, _ in STATS:
        if key not in values_a or key not in values_b:
            continue
        league_values = [values[key] for values, _ in league if key in values]
        if len(league_values) < 10:
            continue
        mean = sum(league_values) / len(league_values)
        variance = sum((value - mean) ** 2 for value in league_values) / len(league_values)
        spread = math.sqrt(variance)
        if spread < 1e-9:
            continue
        difference = values_a[key] - values_b[key]
        z_difference = max(-3.0, min(3.0, difference / spread))
        score += weight * z_difference * (-1 if lower_is_better else 1)
        total_weight += weight
        advantages.append({
            "stat": label,
            "key": key,
            "team_a": round(values_a[key], 2),
            "team_b": round(values_b[key], 2),
            "diff": round(difference, 2),
            "better_team": "a" if difference * (-1 if lower_is_better else 1) > 0 else
                           "b" if difference else "tie",
            "importance": weight,
        })

    if total_weight < 0.5:
        return {"error": "ESPN has too few comparable team stats for a prediction."}

    # Shrink early-season estimates toward 50/50 while team samples are small.
    sample_factor = min(1.0, min(games_a, games_b) / 10.0)
    margin = max(-4.0, min(4.0, score / total_weight * sample_factor))
    prob_a = 1 / (1 + math.exp(-margin))
    prob_b = 1 - prob_a
    return {
        "team_a": {"slug": team_a_slug, "win_prob": round(prob_a, 4)},
        "team_b": {"slug": team_b_slug, "win_prob": round(prob_b, 4)},
        "predicted_winner": team_a_slug if prob_a >= 0.5 else team_b_slug,
        "confidence": round(max(prob_a, prob_b), 4),
        "advantages": advantages,
        "model_trained": False,
        "method": "espn_estimate",
        "note": "Estimate from ESPN season averages, not a calibrated game-win probability. It does not account for opponent strength, injuries, or venue.",
    }
