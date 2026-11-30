"""ESPN season-stat fallback for Sports Reference access failures.

ESPN season numbers are ending years: 2027 means 2026-27.
"""

import time

import requests

SITE = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball"
STATS = "https://site.web.api.espn.com/apis/common/v3/sports/basketball/mens-college-basketball"
CACHE_TTL = 3600
_cache = {}


def _json(url, **params):
    key = (url, tuple(sorted(params.items())))
    entry = _cache.get(key)
    if entry and time.time() - entry[0] < CACHE_TTL:
        return entry[1]
    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()
    data = response.json()
    _cache[key] = (time.time(), data)
    return data


def _all_pages(url, season, page_size):
    first = _json(url, season=season, limit=page_size, page=1)
    key = "athletes" if "byathlete" in url else "teams"
    rows = list(first.get(key, []))
    count = first.get("pagination", {}).get("pages", 1)
    for page in range(2, count + 1):
        rows.extend(_json(url, season=season, limit=page_size, page=page).get(key, []))
    return first.get("categories", []), rows


def _stats(metadata, categories):
    result = {}
    for definition, values in zip(metadata, categories):
        for name, value in zip(definition.get("names", []), values.get("values", [])):
            if name and value is not None and name not in result:
                result[name] = value
    return result


def _value(stats, key):
    value = stats.get(key)
    if value is None:
        return ""
    return f"{value:.3f}".rstrip("0").rstrip(".") if isinstance(value, float) else str(value)


def _player_row(athlete, stats, season):
    player_id = athlete.get("id", "")
    name = athlete.get("displayName", "")
    return {
        "player": name,
        "player_link": f"/cbb/players/espn-{player_id}.html",
        "name_display": name,
        "name_display_link": f"/cbb/players/espn-{player_id}.html",
        "team_name_abbr": athlete.get("teamShortName", ""),
        "team_id": str(athlete.get("teamId", "")),
        "year_id": f"{season - 1}-{str(season)[2:]}",
        "games": _value(stats, "gamesPlayed"),
        "mp_per_g": _value(stats, "avgMinutes"),
        "pts_per_g": _value(stats, "avgPoints"),
        "trb_per_g": _value(stats, "avgRebounds"),
        "ast_per_g": _value(stats, "avgAssists"),
        "stl_per_g": _value(stats, "avgSteals"),
        "blk_per_g": _value(stats, "avgBlocks"),
        "tov_per_g": _value(stats, "avgTurnovers"),
        "fg_pct": _value(stats, "fieldGoalPct"),
        "fg3_pct": _value(stats, "threePointFieldGoalPct"),
        "ft_pct": _value(stats, "freeThrowPct"),
        "pos": (athlete.get("position") or {}).get("abbreviation", ""),
    }


def player_season_rows(season):
    metadata, items = _all_pages(f"{STATS}/statistics/byathlete", season, 1000)
    division_one_ids = {team["id"] for team in team_catalog()}
    return [_player_row(item["athlete"], _stats(metadata, item.get("categories", [])), season)
            for item in items if item.get("athlete", {}).get("id")
            and str(item["athlete"].get("teamId", "")) in division_one_ids]


def team_catalog():
    data = _json(f"{SITE}/teams", limit=500)
    return [entry["team"] for entry in data["sports"][0]["leagues"][0]["teams"]]


def _team_lookup(slug):
    slug = str(slug).lower()
    for team in team_catalog():
        if slug in (str(team.get("id")), team.get("slug", "").lower(),
                    team.get("location", "").lower().replace(" ", "-")):
            return team
    raise ValueError(f"Unknown ESPN team: {slug}")


def team_season_rows(season):
    metadata, items = _all_pages(f"{STATS}/statistics/byteam", season, 500)
    catalog_ids = {team["id"] for team in team_catalog()}
    rows = []
    for item in items:
        team = item.get("team", {})
        if team.get("id") not in catalog_ids:
            continue
        stats = _stats(metadata, item.get("categories", []))
        slug = team.get("slug", team["id"])
        rows.append({
            "school_name": team.get("displayName", ""),
            "school_name_link": f"/cbb/schools/espn-{slug}/men/{season}.html",
            "games": _value(stats, "gamesPlayed"),
            "pts": _value(stats, "points"),
            "fg_pct": _value(stats, "fieldGoalPct"),
            "fg3_pct": _value(stats, "threePointFieldGoalPct"),
            "ft_pct": _value(stats, "freeThrowPct"),
            "trb": _value(stats, "totalRebounds"),
            "ast": _value(stats, "assists"),
            "stl": _value(stats, "steals"),
            "blk": _value(stats, "blocks"),
            "tov": _value(stats, "turnovers"),
        })
    return sorted(rows, key=lambda row: row["school_name"])


def team_detail(slug, season):
    team = _team_lookup(slug)
    team_id = team["id"]
    detail = _json(f"{SITE}/teams/{team_id}", season=season)["team"]
    stat_data = _json(f"{SITE}/teams/{team_id}/statistics", season=season)
    categories = stat_data.get("results", {}).get("stats", {}).get("categories", [])
    stats = {stat["name"]: stat.get("value") for category in categories
             for stat in category.get("stats", []) if stat.get("name")}
    record_items = detail.get("record", {}).get("items", [])
    record = next((item for item in record_items if item.get("description") == "Overall Record"), {})
    record_stats = {stat["name"]: stat.get("value") for stat in record.get("stats", [])}
    wins = int(record_stats.get("wins") or 0)
    losses = int(record_stats.get("losses") or 0)
    row = {
        "entity": "Team",
        "pts_per_g": _value(stats, "avgPoints"),
        "trb_per_g": _value(stats, "avgRebounds"),
        "ast_per_g": _value(stats, "avgAssists"),
        "stl_per_g": _value(stats, "avgSteals"),
        "blk_per_g": _value(stats, "avgBlocks"),
        "tov_per_g": _value(stats, "avgTurnovers"),
        "fg_pct": _value(stats, "fieldGoalPct"),
        "fg3_pct": _value(stats, "threePointFieldGoalPct"),
        "ft_pct": _value(stats, "freeThrowPct"),
    }
    roster = _json(f"{SITE}/teams/{team_id}/roster", season=season).get("athletes", [])
    player_rows = {row["name_display_link"].split("espn-")[-1].split(".")[0]: row
                   for row in player_season_rows(season) if row["team_id"] == team_id}
    players = []
    for athlete in roster:
        player = player_rows.get(str(athlete.get("id")), {}).copy()
        if not player:
            player = _player_row(athlete, {}, season)
        player["height"] = athlete.get("displayHeight", "")
        player["weight"] = athlete.get("displayWeight", "")
        players.append(player)
    return {
        "team_slug": slug,
        "season": season,
        "summary": {"Name": detail.get("displayName", ""), "Record": f"{wins}-{losses}", "Source": "ESPN"},
        "team_per_game": [row],
        "team_totals": [{"entity": "Team", "wins": wins, "losses": losses,
                         "pts": _value(stats, "points"), "trb": _value(stats, "totalRebounds")}],
        "player_per_game": players,
        "player_totals": [],
    }


def search_players(query, season):
    query = query.lower()
    rows = player_season_rows(season)
    matches = [row for row in rows if query in row["player"].lower()]
    return [{"name": row["player"],
             "slug": row["player_link"].split("/")[-1].removesuffix(".html"),
             "blurb": row["team_name_abbr"]} for row in matches[:30]]


def player_detail(slug):
    if not slug.startswith("espn-"):
        raise ValueError("ESPN player IDs start with espn-")
    player_id = slug.removeprefix("espn-")
    data = _json(f"{STATS}/athletes/{player_id}/stats")
    category = next((cat for cat in data.get("categories", []) if cat.get("name") == "averages"), {})
    names = category.get("names", [])
    rows = []
    for season in category.get("statistics", []):
        year = season.get("season", {}).get("year")
        if not year:
            continue
        stats = dict(zip(names, season.get("stats", [])))
        athlete = {"id": player_id, "displayName": slug, "teamShortName": "",
                   "position": {"abbreviation": season.get("position", "")}}
        row = _player_row(athlete, {
            "gamesPlayed": stats.get("gamesPlayed"), "avgMinutes": stats.get("avgMinutes"),
            "avgPoints": stats.get("avgPoints"), "avgRebounds": stats.get("avgRebounds"),
            "avgAssists": stats.get("avgAssists"), "avgSteals": stats.get("avgSteals"),
            "avgBlocks": stats.get("avgBlocks"), "avgTurnovers": stats.get("avgTurnovers"),
            "fieldGoalPct": stats.get("fieldGoalPct"),
            "threePointFieldGoalPct": stats.get("threePointFieldGoalPct"),
            "freeThrowPct": stats.get("freeThrowPct"),
        }, year)
        row["team_name_abbr"] = data.get("teams", {}).get(season.get("teamSlug"), {}).get("shortDisplayName", "")
        rows.append(row)
    # ESPN's career-stat response omits the player's display name.
    profile = _json(f"{STATS}/athletes/{player_id}").get("athlete", {})
    name = profile.get("displayName", slug)
    for row in rows:
        row["player"] = row["name_display"] = name
    return {"slug": slug, "meta": {"name": name, "Source": "ESPN"},
            "per_game": rows, "totals": []}
