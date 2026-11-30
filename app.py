from flask import Flask, jsonify, render_template, request
from flask_cors import CORS
import scraper
import ml_model
import espn_predictor

app = Flask(__name__)
CORS(app)


def err(msg, code=400):
    return jsonify({"error": msg}), code


# ---------------------------------------------------------------------------
# Pages
# ---------------------------------------------------------------------------

@app.route("/")
def index():
    return render_template("index.html")


# ---------------------------------------------------------------------------
# Seasons
# ---------------------------------------------------------------------------

@app.route("/api/seasons")
def api_seasons():
    return jsonify(scraper.get_available_seasons())


# ---------------------------------------------------------------------------
# Teams
# ---------------------------------------------------------------------------

@app.route("/api/teams")
def api_teams():
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    try:
        teams = scraper.get_all_teams(season)
        return jsonify(teams)
    except Exception as e:
        return err(str(e))


@app.route("/api/teams/search")
def api_teams_search():
    query = request.args.get("q", "").strip()
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    if not query:
        return err("q parameter required")
    try:
        results = scraper.search_teams(query, season)
        return jsonify(results)
    except Exception as e:
        return err(str(e))


@app.route("/api/teams/<team_slug>")
def api_team_detail(team_slug):
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    try:
        data = scraper.get_team_stats(team_slug, season)
        return jsonify(data)
    except Exception as e:
        return err(str(e))


# ---------------------------------------------------------------------------
# Players
# ---------------------------------------------------------------------------

@app.route("/api/players/search")
def api_players_search():
    query = request.args.get("q", "").strip()
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    if not query:
        return err("q parameter required")
    try:
        results = scraper.search_players(query, season)
        return jsonify(results)
    except Exception as e:
        return err(str(e))


@app.route("/api/players/<path:player_slug>")
def api_player_detail(player_slug):
    try:
        data = scraper.get_player_stats(player_slug)
        return jsonify(data)
    except Exception as e:
        return err(str(e))


@app.route("/api/players/season/<int:season>")
def api_season_players(season):
    try:
        data = scraper.get_season_player_stats(season)
        return jsonify(data)
    except Exception as e:
        return err(str(e))


# ---------------------------------------------------------------------------
# Leaders
# ---------------------------------------------------------------------------

@app.route("/api/leaders")
def api_leaders():
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    stat = request.args.get("stat", "pts_per_g")
    try:
        data = scraper.get_season_player_stats(season)
        # Sort by requested stat descending, filter rows that have the stat
        valid = [r for r in data if r.get(stat) and r[stat] != '']
        try:
            valid.sort(key=lambda r: float(r.get(stat, 0) or 0), reverse=True)
        except Exception:
            pass
        return jsonify(valid[:50])
    except Exception as e:
        return err(str(e))


# ---------------------------------------------------------------------------
# Comparison
# ---------------------------------------------------------------------------

@app.route("/api/compare/players")
def api_compare_players():
    slugs = request.args.getlist("slug")
    if len(slugs) < 2:
        return err("Provide at least 2 slug parameters")
    try:
        players = [scraper.get_player_stats(s) for s in slugs]
        return jsonify(players)
    except Exception as e:
        return err(str(e))


@app.route("/api/compare/teams")
def api_compare_teams():
    team_slugs = request.args.getlist("slug")
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    if len(team_slugs) < 2:
        return err("Provide at least 2 slug parameters")
    try:
        teams = [scraper.get_team_stats(s, season) for s in team_slugs]
        return jsonify(teams)
    except Exception as e:
        return err(str(e))


# ---------------------------------------------------------------------------
# ML / Prediction
# ---------------------------------------------------------------------------

@app.route("/api/ml/train", methods=["POST"])
def api_ml_train():
    """Kick off background model training. Returns immediately."""
    body = request.get_json(silent=True) or {}
    seasons = body.get("seasons")  # optional list of ints
    ml_model.train_background(seasons=seasons)
    return jsonify({"status": "started"})


@app.route("/api/ml/status")
def api_ml_status():
    return jsonify(ml_model.get_train_status())


@app.route("/api/predict")
def api_predict():
    team_a = request.args.get("team_a", "").strip()
    team_b = request.args.get("team_b", "").strip()
    season = request.args.get("season", type=int, default=scraper.get_current_season())
    if not team_a or not team_b:
        return err("team_a and team_b query params required")
    try:
        if team_a.startswith("espn-") and team_b.startswith("espn-"):
            result = espn_predictor.predict(team_a, team_b, season)
        elif team_a.startswith("espn-") or team_b.startswith("espn-"):
            return err("Select two teams from the same stats source.")
        else:
            result = ml_model.predict(team_a, team_b, season)
        if "error" in result:
            return err(result["error"])
        return jsonify(result)
    except Exception as e:
        return err(str(e))


if __name__ == "__main__":
    app.run(debug=True, port=5000)
