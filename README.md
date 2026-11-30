# CBB Stats — College Basketball Research Tool

A web app for exploring NCAA men's basketball stats. It uses [Sports Reference](https://www.sports-reference.com/cbb) when available and falls back to ESPN's season statistics endpoints when Sports Reference blocks requests. The season picker defaults to the active men's college basketball season (2026-27 as of November 2026). A separate gradient boosting model predicts game outcomes only when Sports Reference advanced team metrics are accessible.

## Features

- **Teams** — search and view per-game and season totals for any team
- **Players** — search players and view per-game/season stats
- **Compare** — side-by-side comparison of two teams or players
- **Bracket** — build a 64-team March Madness bracket, choose winners, and compare teams in each matchup
- **Leaders** — season leaderboards sortable by any stat
- **Predict** — train an ML model on historical seasons, then predict a winner for any two teams with a full stat-advantage breakdown

## Tech Stack

| Layer | Library |
|---|---|
| Web server | Flask + Flask-CORS |
| Data | requests + BeautifulSoup4 + lxml; Sports Reference with ESPN fallback |
| ML | scikit-learn (Gradient Boosting), NumPy, joblib |

## Setup

**Requirements:** Python 3.11+

1. Clone the repo and enter the directory:
   ```bash
   git clone <repo-url>
   cd bball
   ```

2. Create and activate a virtual environment (recommended):
   ```bash
   python -m venv .venv
   # Windows
   .venv\Scripts\activate
   # macOS/Linux
   source .venv/bin/activate
   ```

3. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```

## Running the App

```bash
python app.py
```

Then open [http://localhost:5000](http://localhost:5000) in your browser.

## Bracket

Open the **Bracket** tab and choose a season. The 64 first-round slots start empty, so you can fill in the announced field later. Assign a team to each seed, then pick winners to advance them through the championship. Open a matchup's comparison to see the same team stats used by the Compare tab.

The bracket is saved automatically in this browser, separately for each season. **Reset bracket** clears the selected season's teams and picks. Browser storage does not sync across devices.

## Training the ML Model

The prediction feature requires training the model first:

1. Open the **Predict** tab in the UI and click **Train Model**, or call the API directly:
   ```bash
   curl -X POST http://localhost:5000/api/ml/train
   ```
2. Training scrapes advanced stats for seasons 2018–2024 (roughly 6,000 team pairs per season). It runs in a background thread — poll for completion:
   ```bash
   curl http://localhost:5000/api/ml/status
   ```
3. Once status shows `"done"`, the model is saved to `bball_model.pkl` and will be loaded automatically on future runs.

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/seasons` | List available seasons |
| GET | `/api/teams?season=2027` | All teams for a season |
| GET | `/api/teams/search?q=duke&season=2027` | Search teams by name |
| GET | `/api/teams/<slug>?season=2027` | Team stats (per-game + player breakdown) |
| GET | `/api/players/search?q=boozer&season=2027` | Search players in a season |
| GET | `/api/players/<slug>` | Player career stats where available; ESPN profiles expose season averages |
| GET | `/api/players/season/<season>` | All player stats for a season |
| GET | `/api/leaders?season=2027&stat=pts_per_g` | Top 50 players by stat |
| GET | `/api/compare/teams?slug=duke&slug=kansas&season=2027` | Side-by-side team comparison |
| GET | `/api/compare/players?slug=<a>&slug=<b>` | Side-by-side player comparison |
| GET | `/api/predict?team_a=duke&team_b=kansas&season=2027` | Win probability prediction when advanced stats are accessible |
| POST | `/api/ml/train` | Start background model training |
| GET | `/api/ml/status` | Check training status |

## Notes

- Sports Reference and ESPN responses are cached in memory for 1 hour to reduce request load.
- ESPN's fallback supplies current team and player averages, roster data, and leaderboards. It does not supply the full totals shown by some Sports Reference profiles or the exact advanced metrics needed by the existing prediction model; prediction returns a clear unavailable error for ESPN teams.
- The scraper adds a 0.5-second delay between requests to be respectful to the source site.
- The model is trained using stat differentials (team_a − team_b) across 15 KenPom-style features: pace, offensive/defensive rating, four factors, 3-point rate, 3P%, SRS, and SOS.
