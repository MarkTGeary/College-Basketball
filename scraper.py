import requests
from bs4 import BeautifulSoup
import time
import re
import espn

BASE_URL = "https://www.sports-reference.com/cbb"
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/120.0.0.0 Safari/537.36"
    )
}

_cache = {}
CACHE_TTL = 3600


def _get(url, params=None):
    key = url + str(params)
    entry = _cache.get(key)
    if entry:
        ts, data, final_url = entry
        if time.time() - ts < CACHE_TTL:
            return data, final_url

    time.sleep(0.5)
    resp = requests.get(url, headers=HEADERS, params=params, timeout=15)
    resp.raise_for_status()
    _cache[key] = (time.time(), resp.text, resp.url)
    return resp.text, resp.url


def _parse_table(soup, table_id):
    """Parse a sports-reference stats table into list of dicts."""
    table = soup.find("table", {"id": table_id})
    if not table:
        return []

    rows = []
    for tr in table.select("tbody tr"):
        if "thead" in tr.get("class", []) or "spacer" in tr.get("class", []):
            continue
        row = {}
        for th in tr.find_all(["td", "th"]):
            stat = th.get("data-stat", "")
            if not stat:
                continue
            a = th.find("a")
            if a and a.get("href"):
                row[stat + "_link"] = a["href"]
            row[stat] = th.get_text(strip=True)
        if row:
            rows.append(row)

    return rows


# ---------------------------------------------------------------------------
# Season helpers
# ---------------------------------------------------------------------------

def get_available_seasons():
    current_year = get_current_season()
    seasons = []
    for y in range(current_year, current_year - 10, -1):
        seasons.append({"label": f"{y-1}-{str(y)[2:]}", "value": y})
    return seasons


def get_current_season(today=None):
    """Return the ending year of the current men's basketball season."""
    from datetime import date

    today = today or date.today()
    return today.year + 1 if today.month >= 11 else today.year


# ---------------------------------------------------------------------------
# Team stats
# ---------------------------------------------------------------------------

def _sports_reference_all_teams(season: int):
    url = f"{BASE_URL}/seasons/men/{season}-school-stats.html"
    html, _ = _get(url)
    soup = BeautifulSoup(html, "lxml")
    rows = _parse_table(soup, "basic_school_stats")
    return [r for r in rows if r.get("school_name")]


def _sports_reference_team_stats(team_slug: str, season: int):
    url = f"{BASE_URL}/schools/{team_slug}/men/{season}.html"
    html, _ = _get(url)
    soup = BeautifulSoup(html, "lxml")

    # Team-level per-game row (entity="Team")
    team_per_game = _parse_table(soup, "season-total_per_game")
    team_totals = _parse_table(soup, "season-total_totals")
    # Individual player tables
    player_per_game = _parse_table(soup, "players_per_game")
    player_totals = _parse_table(soup, "players_totals")

    # Roster table — has height/weight not present in per-game tables
    roster_rows = _parse_table(soup, "roster")
    height_weight = {
        r["player"].strip(): {"height": r.get("height", ""), "weight": r.get("weight", "")}
        for r in roster_rows if r.get("player")
    }
    for p in player_per_game:
        hw = height_weight.get(p.get("name_display", "").strip())
        if hw:
            p.update(hw)

    # Team summary from meta section
    summary = {}
    meta_div = soup.find("div", id="meta")
    if meta_div:
        h1 = meta_div.find("h1")
        if h1:
            summary["Name"] = h1.get_text(strip=True)
        for p in meta_div.find_all("p"):
            text = p.get_text(" ", strip=True)
            if ":" in text:
                k, _, v = text.partition(":")
                summary[k.strip()] = v.strip()

    return {
        "team_slug": team_slug,
        "season": season,
        "summary": summary,
        "team_per_game": team_per_game,   # Team-level per-game row
        "team_totals": team_totals,
        "player_per_game": player_per_game,
        "player_totals": player_totals,
    }


def search_teams(query: str, season: int):
    all_teams = get_all_teams(season)
    q = query.lower()
    return [
        t for t in all_teams
        if q in t.get("school_name", "").lower()
    ]


# ---------------------------------------------------------------------------
# Player stats
# ---------------------------------------------------------------------------

def _sports_reference_search_players(query: str):
    """Search for players by name. Handles both redirect (unique match) and list results."""
    url = f"{BASE_URL}/search/search.fcgi"
    html, final_url = _get(url, params={"search": query})
    soup = BeautifulSoup(html, "lxml")

    results = []

    # If sports-reference redirected straight to a player page
    if "/cbb/players/" in final_url and "search.fcgi" not in final_url:
        slug = re.search(r"/cbb/players/([^/]+)\.html", final_url)
        if slug:
            meta = soup.find("div", id="meta")
            name = meta.find("h1").get_text(strip=True) if meta and meta.find("h1") else slug.group(1)
            years = ""
            if meta:
                for p in meta.find_all("p"):
                    txt = p.get_text(" ", strip=True)
                    if re.search(r"\d{4}", txt):
                        years = txt
                        break
            results.append({
                "name": name,
                "slug": slug.group(1),
                "blurb": years,
            })
        return results

    # Multiple results page
    for div in soup.find_all("div", class_="search-item"):
        name_div = div.find("div", class_="search-item-name")
        url_div  = div.find("div", class_="search-item-url")
        if not name_div:
            continue
        a = name_div.find("a")
        href = url_div.get_text(strip=True) if url_div else (a["href"] if a else "")
        if "/cbb/players/" not in href:
            continue
        slug_match = re.search(r"/cbb/players/([^/]+)\.html", href)
        if not slug_match:
            continue
        results.append({
            "name": a.get_text(strip=True) if a else "",
            "slug": slug_match.group(1),
            "blurb": div.get_text(" ", strip=True),
        })

    return results[:30]


def _sports_reference_player_stats(player_slug: str):
    url = f"https://www.sports-reference.com/cbb/players/{player_slug}.html"
    html, _ = _get(url)
    soup = BeautifulSoup(html, "lxml")

    meta = {}
    meta_div = soup.find("div", id="meta")
    if meta_div:
        h1 = meta_div.find("h1")
        if h1:
            meta["name"] = h1.get_text(strip=True)
        for p in meta_div.find_all("p"):
            text = p.get_text(" ", strip=True)
            if ":" in text:
                k, _, v = text.partition(":")
                meta[k.strip()] = v.strip()

    per_game = _parse_table(soup, "players_per_game")
    totals   = _parse_table(soup, "players_totals")

    return {
        "slug": player_slug,
        "meta": meta,
        "per_game": per_game,
        "totals": totals,
    }


# ---------------------------------------------------------------------------
# Advanced / KenPom-style team stats (four factors, pace, ratings)
# ---------------------------------------------------------------------------

def get_advanced_team_stats(season: int) -> list:
    """
    Fetch and merge three pages to build a complete KenPom-style feature row
    for every team in *season*:

      1. /advanced-school-stats  → pace, off_rtg, offensive four-factors, srs, sos
      2. /advanced-opponent-stats → def_rtg, defensive four-factors (opp_* columns)
      3. /school-stats            → fg3_pct (3-point shooting %)

    The returned dicts use the canonical column names expected by ml_model.py:
        pace, off_rtg, def_rtg,
        off_efg_pct, off_tov_pct, off_orb_pct, off_ft_per_fga,
        def_efg_pct, def_tov_pct, def_orb_pct, def_ft_per_fga,
        three_point_attempt_rate, fg3_pct, srs, sos
    """
    # ---- Page 1: offensive advanced stats ----
    url_adv = f"{BASE_URL}/seasons/men/{season}-advanced-school-stats.html"
    html_adv, _ = _get(url_adv)
    soup_adv = BeautifulSoup(html_adv, "lxml")
    adv_rows = _parse_table(soup_adv, "adv_school_stats")

    # ---- Page 2: defensive (opponent) advanced stats ----
    url_opp = f"{BASE_URL}/seasons/men/{season}-advanced-opponent-stats.html"
    html_opp, _ = _get(url_opp)
    soup_opp = BeautifulSoup(html_opp, "lxml")
    opp_rows = _parse_table(soup_opp, "adv_opp_stats")

    # ---- Page 3: basic stats for fg3_pct ----
    url_basic = f"{BASE_URL}/seasons/men/{season}-school-stats.html"
    html_basic, _ = _get(url_basic)
    soup_basic = BeautifulSoup(html_basic, "lxml")
    basic_rows = _parse_table(soup_basic, "basic_school_stats")

    # Index page 2 & 3 by school_name for fast lookup
    opp_by_name   = {r["school_name"]: r for r in opp_rows   if r.get("school_name")}
    basic_by_name = {r["school_name"]: r for r in basic_rows if r.get("school_name")}

    # Renames: actual scraped column → canonical ml_model column name
    # Offensive four-factors (from adv_school_stats)
    OFF_RENAMES = {
        "efg_pct":          "off_efg_pct",
        "tov_pct":          "off_tov_pct",
        "orb_pct":          "off_orb_pct",
        "ft_rate":          "off_ft_per_fga",
        "fg3a_per_fga_pct": "three_point_attempt_rate",
    }
    # Defensive four-factors (from adv_opp_stats)
    DEF_RENAMES = {
        "opp_off_rtg":          "def_rtg",
        "opp_efg_pct":          "def_efg_pct",
        "opp_tov_pct":          "def_tov_pct",
        "opp_orb_pct":          "def_orb_pct",
        "opp_ft_rate":          "def_ft_per_fga",
    }

    merged = []
    for row in adv_rows:
        name = row.get("school_name", "")
        if not name:
            continue

        combined = dict(row)  # start with offensive advanced row

        # Apply offensive renames
        for old, new in OFF_RENAMES.items():
            if old in combined:
                combined[new] = combined.pop(old)

        # Merge defensive stats
        orow = opp_by_name.get(name, {})
        for old, new in DEF_RENAMES.items():
            if old in orow:
                combined[new] = orow[old]

        # Pull fg3_pct from basic stats page
        brow = basic_by_name.get(name, {})
        if "fg3_pct" in brow:
            combined["fg3_pct"] = brow["fg3_pct"]

        merged.append(combined)

    return merged


# ---------------------------------------------------------------------------
# Season player leaders (per-game table)
# ---------------------------------------------------------------------------

def _sports_reference_season_player_stats(season: int):
    url = f"{BASE_URL}/seasons/men/{season}-players.html"
    html, _ = _get(url)
    soup = BeautifulSoup(html, "lxml")
    rows = _parse_table(soup, "players")
    return [r for r in rows if r.get("player")]


def _source_blocked(exc):
    return isinstance(exc, requests.HTTPError) and exc.response is not None and exc.response.status_code in (403, 404)


def get_all_teams(season: int):
    try:
        rows = _sports_reference_all_teams(season)
        if rows:
            return rows
    except requests.HTTPError as exc:
        if not _source_blocked(exc):
            raise
    return espn.team_season_rows(season)


def get_team_stats(team_slug: str, season: int):
    if team_slug.startswith("espn-"):
        return espn.team_detail(team_slug.removeprefix("espn-"), season)
    try:
        data = _sports_reference_team_stats(team_slug, season)
        if data.get("team_per_game") or data.get("player_per_game"):
            return data
    except requests.HTTPError as exc:
        if not _source_blocked(exc):
            raise
    return espn.team_detail(team_slug, season)


def search_players(query: str, season: int | None = None):
    season = season or get_current_season()
    try:
        return _sports_reference_search_players(query)
    except requests.HTTPError as exc:
        if not _source_blocked(exc):
            raise
    return espn.search_players(query, season)


def get_player_stats(player_slug: str):
    if player_slug.startswith("espn-"):
        return espn.player_detail(player_slug)
    try:
        return _sports_reference_player_stats(player_slug)
    except requests.HTTPError as exc:
        if not _source_blocked(exc):
            raise
    raise ValueError("Sports Reference player URL is unavailable; search for the player to open the ESPN profile.")


def get_season_player_stats(season: int):
    try:
        rows = _sports_reference_season_player_stats(season)
        if rows:
            return rows
    except requests.HTTPError as exc:
        if not _source_blocked(exc):
            raise
    return espn.player_season_rows(season)
