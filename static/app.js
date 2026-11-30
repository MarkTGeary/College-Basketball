'use strict';

// ============================================================
// Helpers
// ============================================================

function qs(sel, ctx = document) { return ctx.querySelector(sel); }
function qsa(sel, ctx = document) { return [...ctx.querySelectorAll(sel)]; }

async function apiFetch(path) {
  const res = await fetch(path);
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json;
}

function loading() {
  return '<div class="loading-wrap"><div class="spinner"></div></div>';
}

function showToast(msg, ms = 2500) {
  const t = qs('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  setTimeout(() => t.classList.add('hidden'), ms);
}

function errHtml(msg) {
  return `<div class="error-msg">${msg}</div>`;
}

// ============================================================
// Season picker
// ============================================================

const today = new Date();
let currentSeason = today.getFullYear() + (today.getMonth() >= 10 ? 1 : 0);

function resetSeasonViews() {
  compareSelections.players = [null, null];
  compareSelections.teams = [null, null];
  predictSelections = { a: null, b: null };
  qsa('.compare-slot, .predict-slot').forEach(slot => {
    qsa('input', slot).forEach(input => { input.value = ''; });
    qsa('.compare-dropdown, .compare-selected-label', slot).forEach(el => { el.innerHTML = ''; });
  });
  qs('#teams-table-wrap').innerHTML = '<p class="hint">Search for a team or click "Show All Teams" to load the full season standings.</p>';
  qs('#compare-result').innerHTML = '';
  qs('#player-search-results').innerHTML = '';
  qs('#leaders-result').innerHTML = '';
  qs('#predict-result').innerHTML = '';
}

async function initSeasons() {
  try {
    const seasons = await apiFetch('/api/seasons');
    const sel = qs('#season-select');
    if (!seasons.length) throw new Error('No seasons available');
    currentSeason = seasons[0].value;
    window.BracketApp?.setSeason(currentSeason);
    seasons.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.value;
      opt.textContent = s.label;
      if (s.value === currentSeason) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      currentSeason = parseInt(sel.value, 10);
      resetSeasonViews();
      window.BracketApp?.setSeason(currentSeason);
    });
  } catch (e) {
    console.error('Failed to load seasons', e);
  }
}

// ============================================================
// Tab navigation
// ============================================================

qsa('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    qsa('.tab-btn').forEach(b => b.classList.remove('active'));
    qsa('.tab').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    qs(`#tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// ============================================================
// Sortable table helper
// ============================================================

function makeSortable(table) {
  const headers = qsa('th', table);
  let lastCol = -1, asc = true;

  headers.forEach((th, ci) => {
    th.addEventListener('click', () => {
      if (lastCol === ci) { asc = !asc; } else { asc = false; }
      lastCol = ci;
      headers.forEach(h => { h.classList.remove('sorted-asc', 'sorted-desc'); });
      th.classList.add(asc ? 'sorted-asc' : 'sorted-desc');

      const tbody = table.querySelector('tbody');
      const rows = [...tbody.querySelectorAll('tr')];
      rows.sort((a, b) => {
        const aVal = a.cells[ci]?.textContent.trim() || '';
        const bVal = b.cells[ci]?.textContent.trim() || '';
        const aNum = parseFloat(aVal.replace(/,/g, ''));
        const bNum = parseFloat(bVal.replace(/,/g, ''));
        if (!isNaN(aNum) && !isNaN(bNum)) return asc ? aNum - bNum : bNum - aNum;
        return asc ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      });
      rows.forEach(r => tbody.appendChild(r));
    });
  });
}

// ============================================================
// Teams tab
// ============================================================

const TEAM_COLS = [
  { key: 'school_name', label: 'Team' },
  { key: 'conf_abbr',   label: 'Conf' },
  { key: 'wins',        label: 'W' },
  { key: 'losses',      label: 'L' },
  { key: 'win_loss_pct',label: 'W%' },
  { key: 'pts',         label: 'Pts (Total)' },
  { key: 'opp_pts',     label: 'OPP Pts' },
  { key: 'fg_pct',      label: 'FG%' },
  { key: 'fg3_pct',     label: '3P%' },
  { key: 'ft_pct',      label: 'FT%' },
  { key: 'trb',         label: 'REB' },
  { key: 'ast',         label: 'AST' },
  { key: 'stl',         label: 'STL' },
  { key: 'blk',         label: 'BLK' },
  { key: 'tov',         label: 'TOV' },
];

function slugFromLink(link) {
  return link?.match(/schools\/([^/]+)\//)?.[1] || '';
}

function renderTeamsTable(teams) {
  if (!teams.length) return '<p class="hint">No teams found.</p>';

  const cols = TEAM_COLS.filter(c => c.key === 'school_name' || teams.some(t => t[c.key] !== undefined && t[c.key] !== ''));
  const ths = cols.map(c => `<th>${c.label}</th>`).join('');
  const rows = teams.map(t => {
    const slug = slugFromLink(t.school_name_link || '');
    const cells = cols.map(c => {
      if (c.key === 'school_name') {
        return `<td class="name-cell">
          ${slug
            ? `<a href="#" class="team-link" data-slug="${slug}">${t.school_name || ''}</a>`
            : (t.school_name || '')}
        </td>`;
      }
      return `<td>${t[c.key] || ''}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  return `
    <div class="table-wrap">
      <table id="teams-table">
        <thead><tr>${ths}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function loadTeams(query = null) {
  const wrap = qs('#teams-table-wrap');
  wrap.innerHTML = loading();
  try {
    let teams;
    if (query) {
      teams = await apiFetch(`/api/teams/search?q=${encodeURIComponent(query)}&season=${currentSeason}`);
    } else {
      teams = await apiFetch(`/api/teams?season=${currentSeason}`);
    }
    wrap.innerHTML = renderTeamsTable(teams);
    const tbl = qs('#teams-table');
    if (tbl) makeSortable(tbl);

    qsa('.team-link', wrap).forEach(a => {
      a.addEventListener('click', e => { e.preventDefault(); loadTeamDetail(a.dataset.slug); });
    });
  } catch (e) {
    wrap.innerHTML = errHtml(e.message);
  }
}

async function loadTeamDetail(slug) {
  const wrap = qs('#teams-table-wrap');
  wrap.innerHTML = loading();
  try {
    const data = await apiFetch(`/api/teams/${slug}?season=${currentSeason}`);
    wrap.innerHTML = renderTeamDetail(data, slug);
    qsa('table', wrap).forEach(t => makeSortable(t));
  } catch (e) {
    wrap.innerHTML = errHtml(e.message);
  }
}

function renderTeamDetail(data, slug) {
  const summaryHtml = Object.entries(data.summary || {})
    .map(([k, v]) => `<div><b>${k}:</b> ${v}</div>`)
    .join('');

  const teamName = data.summary?.Name || slug.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

  const backBtn = `<button class="secondary" id="back-to-teams" style="margin-bottom:16px">← Back to Teams</button>`;
  const header = `
    <div class="player-header">
      <div>
        <h2>${teamName}</h2>
        <div class="meta">${summaryHtml}</div>
      </div>
    </div>`;

  // Team-level per-game row
  const teamRow = (data.team_per_game || []).find(r => r.entity === 'Team');
  const teamStatsHtml = teamRow ? renderKeyValueCard('Team Per-Game Stats', {
    'PPG':  teamRow.pts_per_g,
    'OPP PPG': '',
    'RPG':  teamRow.trb_per_g,
    'APG':  teamRow.ast_per_g,
    'SPG':  teamRow.stl_per_g,
    'BPG':  teamRow.blk_per_g,
    'TOV':  teamRow.tov_per_g,
    'FG%':  teamRow.fg_pct,
    '3P%':  teamRow.fg3_pct,
    'FT%':  teamRow.ft_pct,
  }) : '';

  const rosterHtml = renderGenericTable(data.player_per_game, 'Roster — Per-Game Stats');

  return backBtn + header + teamStatsHtml + rosterHtml;
}

function renderKeyValueCard(title, obj) {
  const items = Object.entries(obj)
    .filter(([, v]) => v)
    .map(([k, v]) => `<div class="kv-item"><span class="kv-label">${k}</span><span class="kv-val">${v}</span></div>`)
    .join('');
  return `
    <div class="section-title">${title}</div>
    <div class="kv-card">${items}</div>`;
}

qs('#team-search-btn').addEventListener('click', () => {
  const q = qs('#team-search').value.trim();
  if (q) loadTeams(q); else loadTeams();
});
qs('#team-search').addEventListener('keydown', e => { if (e.key === 'Enter') qs('#team-search-btn').click(); });
qs('#team-all-btn').addEventListener('click', () => loadTeams());
qs('#teams-table-wrap').addEventListener('click', e => {
  if (e.target.id === 'back-to-teams') {
    qs('#teams-table-wrap').innerHTML = '<p class="hint">Search for a team or click "Show All Teams".</p>';
  }
});

// ============================================================
// Generic table renderer
// ============================================================

function renderGenericTable(rows, title = '') {
  if (!rows || !rows.length) return '';
  const keys = [...new Set(rows.flatMap(r => Object.keys(r).filter(k => !k.endsWith('_link'))))];

  const ths = keys.map(k => `<th>${k.replace(/_/g, ' ')}</th>`).join('');
  const trs = rows.map(r => {
    const cells = keys.map(k => {
      const val = r[k] || '';
      const link = r[k + '_link'];
      const playerSlug = link?.match(/\/cbb\/players\/([^/]+)\.html/)?.[1];
      if (playerSlug) {
        return `<td class="name-cell"><a href="#" class="player-detail-link" data-slug="${playerSlug}">${val}</a></td>`;
      }
      return `<td>${val}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  const id = `gen-table-${Math.random().toString(36).slice(2)}`;
  return `
    ${title ? `<div class="section-title">${title}</div>` : ''}
    <div class="table-wrap">
      <table id="${id}">
        <thead><tr>${ths}</tr></thead>
        <tbody>${trs}</tbody>
      </table>
    </div>`;
}

// ============================================================
// Players tab
// ============================================================

qs('#player-search-btn').addEventListener('click', () => {
  const q = qs('#player-search').value.trim();
  if (q) searchPlayers(q);
});
qs('#player-search').addEventListener('keydown', e => { if (e.key === 'Enter') qs('#player-search-btn').click(); });

async function searchPlayers(query) {
  const resultsEl = qs('#player-search-results');
  const detailEl  = qs('#player-detail');
  detailEl.innerHTML = '';
  resultsEl.innerHTML = loading();
  try {
    const results = await apiFetch(`/api/players/search?q=${encodeURIComponent(query)}&season=${currentSeason}`);
    if (!results.length) {
      resultsEl.innerHTML = '<p class="hint">No players found.</p>';
      return;
    }
    // If only one result, go straight to detail
    if (results.length === 1) {
      resultsEl.innerHTML = '';
      loadPlayerDetail(results[0].slug);
      return;
    }
    const items = results.map(r =>
      `<li data-slug="${r.slug}">
        <strong>${r.name}</strong>
        <span>${r.blurb.replace(r.name, '').trim()}</span>
      </li>`
    ).join('');
    resultsEl.innerHTML = `<ul class="results-list">${items}</ul>`;
    qsa('.results-list li', resultsEl).forEach(li => {
      li.addEventListener('click', () => {
        if (li.dataset.slug) loadPlayerDetail(li.dataset.slug);
      });
    });
  } catch (e) {
    resultsEl.innerHTML = errHtml(e.message);
  }
}

async function loadPlayerDetail(slug) {
  const detailEl = qs('#player-detail');
  qs('#player-search-results').innerHTML = '';
  detailEl.innerHTML = loading();
  try {
    const data = await apiFetch(`/api/players/${slug}`);
    detailEl.innerHTML = renderPlayerDetail(data);
    qsa('table', detailEl).forEach(t => makeSortable(t));
  } catch (e) {
    detailEl.innerHTML = errHtml(e.message);
  }
}

function renderPlayerDetail(data) {
  const meta = { ...data.meta };
  const name = meta.name || data.slug;
  delete meta.name;

  const metaHtml = Object.entries(meta)
    .slice(0, 8)
    .map(([k, v]) => `<div><b>${k}:</b> <span>${v}</span></div>`)
    .join('');

  const header = `
    <div class="player-header">
      <div>
        <h2>${name}</h2>
        <div class="meta">${metaHtml}</div>
      </div>
    </div>`;

  const pgHtml  = renderGenericTable(data.per_game, 'Per-Game Stats');
  const totHtml = renderGenericTable(data.totals, 'Season Totals');

  return header + pgHtml + totHtml;
}

// Handle player links in any table (event delegation on body)
document.addEventListener('click', e => {
  if (e.target.classList.contains('player-detail-link')) {
    e.preventDefault();
    const slug = e.target.dataset.slug;
    if (slug) {
      qs('[data-tab="players"]').click();
      loadPlayerDetail(slug);
    }
  }
});

// ============================================================
// Compare tab
// ============================================================

let compareSelections = { players: [null, null], teams: [null, null] };
let compareMode = 'players';

qsa('.compare-type').forEach(btn => {
  btn.addEventListener('click', () => {
    qsa('.compare-type').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    compareMode = btn.dataset.type;
    qs('#compare-players-inputs').classList.toggle('hidden', compareMode !== 'players');
    qs('#compare-teams-inputs').classList.toggle('hidden', compareMode !== 'teams');
    qs('#compare-result').innerHTML = '';
  });
});

// Generic debounced search dropdown builder
function wireCompareSearch(inputEl, dropdownEl, labelEl, mode, slotIdx) {
  let debounce;
  inputEl.addEventListener('input', () => {
    clearTimeout(debounce);
    const q = inputEl.value.trim();
    if (!q) { dropdownEl.innerHTML = ''; return; }
    debounce = setTimeout(async () => {
      try {
        let items = [];
        if (mode === 'players') {
          const results = await apiFetch(`/api/players/search?q=${encodeURIComponent(q)}&season=${currentSeason}`);
          items = results.slice(0, 10).map(r => ({ slug: r.slug, name: r.name }));
        } else {
          const results = await apiFetch(`/api/teams/search?q=${encodeURIComponent(q)}&season=${currentSeason}`);
          items = results.slice(0, 10).map(r => ({
            slug: slugFromLink(r.school_name_link || ''),
            name: r.school_name,
          }));
        }
        dropdownEl.innerHTML = items.map(item =>
          `<div data-slug="${item.slug}" data-name="${item.name}">${item.name}</div>`
        ).join('');
        qsa('div', dropdownEl).forEach(d => {
          d.addEventListener('click', () => {
            compareSelections[mode][slotIdx] = { slug: d.dataset.slug, name: d.dataset.name };
            labelEl.textContent = '✓ ' + d.dataset.name;
            dropdownEl.innerHTML = '';
            inputEl.value = d.dataset.name;
          });
        });
      } catch {}
    }, 350);
  });
}

// Wire player slots
qsa('#compare-players-inputs .compare-slot').forEach((slot, idx) => {
  wireCompareSearch(
    slot.querySelector('.compare-search-input'),
    slot.querySelector('.compare-dropdown'),
    slot.querySelector('.compare-selected-label'),
    'players', idx
  );
});

// Wire team slots
qsa('#compare-teams-inputs .compare-slot').forEach((slot, idx) => {
  wireCompareSearch(
    slot.querySelector('.compare-team-input'),
    slot.querySelector('.compare-dropdown'),
    slot.querySelector('.compare-selected-label'),
    'teams', idx
  );
});

qs('#compare-players-btn').addEventListener('click', async () => {
  const [a, b] = compareSelections.players;
  if (!a || !b) { showToast('Select two players first'); return; }
  const wrap = qs('#compare-result');
  wrap.innerHTML = loading();
  try {
    const [pa, pb] = await Promise.all([
      apiFetch(`/api/players/${a.slug}`),
      apiFetch(`/api/players/${b.slug}`),
    ]);
    wrap.innerHTML = renderPlayerCompare(pa, pb);
  } catch (e) {
    wrap.innerHTML = errHtml(e.message);
  }
});

qs('#compare-teams-btn').addEventListener('click', async () => {
  const [a, b] = compareSelections.teams;
  if (!a || !b) { showToast('Select two teams first'); return; }
  const wrap = qs('#compare-result');
  wrap.innerHTML = loading();
  try {
    const [ta, tb] = await Promise.all([
      apiFetch(`/api/teams/${a.slug}?season=${currentSeason}`),
      apiFetch(`/api/teams/${b.slug}?season=${currentSeason}`),
    ]);
    wrap.innerHTML = renderTeamCompare(ta, tb, a.name, b.name);
    qsa('table', wrap).forEach(t => makeSortable(t));
  } catch (e) {
    wrap.innerHTML = errHtml(e.message);
  }
});

// ---- Player compare ----
// Real per-game stat keys from sports-reference player pages
const COMPARE_PLAYER_STATS = [
  { key: 'games',      label: 'Games' },
  { key: 'pts_per_g',  label: 'PPG' },
  { key: 'trb_per_g',  label: 'RPG' },
  { key: 'ast_per_g',  label: 'APG' },
  { key: 'stl_per_g',  label: 'SPG' },
  { key: 'blk_per_g',  label: 'BPG' },
  { key: 'fg_pct',     label: 'FG%' },
  { key: 'fg3_pct',    label: '3P%' },
  { key: 'ft_pct',     label: 'FT%' },
  { key: 'tov_per_g',  label: 'TOV' },
  { key: 'mp_per_g',   label: 'MPG' },
];

function selectedSeasonRow(perGame) {
  const label = `${currentSeason - 1}-${String(currentSeason).slice(2)}`;
  return (perGame || []).find(r => r.year_id === label) || null;
}

function renderPlayerCompare(pa, pb) {
  const ra = selectedSeasonRow(pa.per_game);
  const rb = selectedSeasonRow(pb.per_game);
  const na = pa.meta?.name || pa.slug;
  const nb = pb.meta?.name || pb.slug;
  const seasonLabel = `${currentSeason - 1}-${String(currentSeason).slice(2)}`;
  if (!ra || !rb) {
    const missing = [!ra ? na : null, !rb ? nb : null].filter(Boolean).join(' and ');
    return `<p class="hint">No ${seasonLabel} per-game stats found for ${missing}.</p>`;
  }
  const sa = ra.year_id;
  const sb = rb.year_id;

  const lowerBetter = new Set(['tov_per_g']);

  const rows = COMPARE_PLAYER_STATS.map(({ key, label }) => {
    const va = parseFloat(ra[key]) || 0;
    const vb = parseFloat(rb[key]) || 0;
    let classA = '', classB = '';
    if (va !== 0 || vb !== 0) {
      if (va !== vb) {
        const aWins = lowerBetter.has(key) ? va < vb : va > vb;
        classA = aWins ? 'winner' : 'loser';
        classB = aWins ? 'loser' : 'winner';
      }
    }
    return `<tr>
      <td class="${classA}">${va || '—'}</td>
      <td style="text-align:center;color:var(--muted)">${label}</td>
      <td class="${classB}">${vb || '—'}</td>
    </tr>`;
  }).join('');

  const metaA = Object.entries(pa.meta || {}).filter(([k]) => k !== 'name').slice(0, 4)
    .map(([k, v]) => `<div><b>${k}:</b> ${v}</div>`).join('');
  const metaB = Object.entries(pb.meta || {}).filter(([k]) => k !== 'name').slice(0, 4)
    .map(([k, v]) => `<div><b>${k}:</b> ${v}</div>`).join('');

  return `
    <div style="display:flex;gap:16px;margin-bottom:16px;flex-wrap:wrap">
      <div class="player-header" style="flex:1;min-width:200px">
        <div><h2>${na}</h2><div class="meta">${metaA}</div></div>
      </div>
      <div class="player-header" style="flex:1;min-width:200px">
        <div><h2>${nb}</h2><div class="meta">${metaB}</div></div>
      </div>
    </div>
    <div class="table-wrap">
      <table class="compare-table">
        <thead>
          <tr>
            <th style="width:35%">${na}<br><small style="color:var(--muted);font-weight:400">${sa}</small></th>
            <th style="text-align:center;width:30%">Stat</th>
            <th style="width:35%">${nb}<br><small style="color:var(--muted);font-weight:400">${sb}</small></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <p style="color:var(--muted);font-size:0.8rem;margin-top:8px">Showing ${seasonLabel} per-game averages.</p>`;
}

// ---- Team compare ----
const COMPARE_TEAM_STATS = [
  { key: 'wins',        label: 'Wins' },
  { key: 'losses',      label: 'Losses',  low: true },
  { key: 'win_loss_pct',label: 'Win%' },
  { key: 'pts_per_g',   label: 'PPG' },
  { key: 'fg_pct',      label: 'FG%' },
  { key: 'fg3_pct',     label: '3P%' },
  { key: 'ft_pct',      label: 'FT%' },
  { key: 'trb_per_g',   label: 'RPG' },
  { key: 'ast_per_g',   label: 'APG' },
  { key: 'stl_per_g',   label: 'SPG' },
  { key: 'blk_per_g',   label: 'BPG' },
  { key: 'tov_per_g',   label: 'TOV',    low: true },
];

function parseRecord(summary) {
  const m = (summary?.Record || '').match(/(\d+)-(\d+)/);
  if (!m) return {};
  const w = parseInt(m[1]), l = parseInt(m[2]);
  return { wins: w, losses: l, win_loss_pct: (w / (w + l)).toFixed(3) };
}

function renderTeamCompare(ta, tb, nameA, nameB) {
  // team_per_game has the "Team" entity row with real per-game numbers
  const rowA = (ta.team_per_game || []).find(r => r.entity === 'Team') || {};
  const rowB = (tb.team_per_game || []).find(r => r.entity === 'Team') || {};

  // Merge per-game + totals + wins/losses parsed from summary.Record
  const totA = (ta.team_totals || []).find(r => r.entity === 'Team') || (ta.team_totals || [])[0] || {};
  const totB = (tb.team_totals || []).find(r => r.entity === 'Team') || (tb.team_totals || [])[0] || {};

  const rA = { ...totA, ...rowA, ...parseRecord(ta.summary) };
  const rB = { ...totB, ...rowB, ...parseRecord(tb.summary) };

  const rows = COMPARE_TEAM_STATS.map(({ key, label, low }) => {
    const va = parseFloat(rA[key]) || 0;
    const vb = parseFloat(rB[key]) || 0;
    let classA = '', classB = '';
    if (va !== vb) {
      const aWins = low ? va < vb : va > vb;
      classA = aWins ? 'winner' : 'loser';
      classB = aWins ? 'loser' : 'winner';
    }
    return `<tr>
      <td class="${classA}">${va || '—'}</td>
      <td style="text-align:center;color:var(--muted)">${label}</td>
      <td class="${classB}">${vb || '—'}</td>
    </tr>`;
  }).join('');

  const ratingKeys = new Set(['ORtg', 'DRtg']);
  const fmtSummary = (summary) => {
    const lines = Object.entries(summary || {})
      .filter(([k]) => k !== 'Name' && !ratingKeys.has(k))
      .map(([k, v]) => `<div><b>${k}:</b> ${v}</div>`).join('');
    const offRtg = summary?.['ORtg'];
    const defRtg = summary?.['DRtg'];
    const ratings = (offRtg || defRtg)
      ? `<div class="kenpom-ratings">${offRtg ? `<span><b>Off Rtg:</b> ${offRtg}</span>` : ''}${defRtg ? `<span><b>Def Rtg:</b> ${defRtg}</span>` : ''}</div>`
      : '';
    return ratings + lines;
  };
  const summaryA = fmtSummary(ta.summary);
  const summaryB = fmtSummary(tb.summary);

  const rosterHtml = renderTeamRosterCompare(ta.player_per_game, tb.player_per_game, nameA, nameB);

  return `
    <div style="display:flex;gap:16px;margin-bottom:16px;flex-wrap:wrap">
      <div class="player-header" style="flex:1;min-width:200px">
        <div><h2>${nameA}</h2><div class="meta">${summaryA}</div></div>
      </div>
      <div class="player-header" style="flex:1;min-width:200px">
        <div><h2>${nameB}</h2><div class="meta">${summaryB}</div></div>
      </div>
    </div>
    <div class="table-wrap">
      <table class="compare-table">
        <thead>
          <tr>
            <th style="width:35%">${nameA}</th>
            <th style="text-align:center;width:30%">Stat</th>
            <th style="width:35%">${nameB}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${rosterHtml}`;
}

const ROSTER_COLS = [
  { key: 'name_display', label: 'Player' },
  { key: 'pos',          label: 'Pos' },
  { key: 'height',       label: 'Ht' },
  { key: 'weight',       label: 'Wt' },
  { key: 'games',        label: 'G' },
  { key: 'mp_per_g',     label: 'MPG' },
  { key: 'pts_per_g',    label: 'PPG' },
  { key: 'trb_per_g',    label: 'RPG' },
  { key: 'ast_per_g',    label: 'APG' },
  { key: 'stl_per_g',    label: 'SPG' },
  { key: 'blk_per_g',    label: 'BPG' },
  { key: 'fg_pct',       label: 'FG%' },
  { key: 'fg3_pct',      label: '3P%' },
  { key: 'ft_pct',       label: 'FT%' },
];

function renderRosterTable(players, teamName) {
  const filtered = (players || []).filter(p => p.name_display && p.name_display !== 'Team Totals');
  const sorted = [...filtered].sort((a, b) => {
    const ma = parseFloat(a.mp_per_g) || 0;
    const mb = parseFloat(b.mp_per_g) || 0;
    return mb - ma;
  });

  if (!sorted.length) return `<p class="hint">No roster data available.</p>`;

  const ths = ROSTER_COLS.map(c => `<th>${c.label}</th>`).join('');
  const trs = sorted.map(p => {
    const cells = ROSTER_COLS.map(c => {
      const val = p[c.key] || '—';
      if (c.key === 'name_display') {
        const link = p['name_display_link'];
        const slug = link?.match(/\/cbb\/players\/([^/]+)\.html/)?.[1];
        return slug
          ? `<td class="name-cell"><a href="#" class="player-detail-link" data-slug="${slug}">${val}</a></td>`
          : `<td class="name-cell">${val}</td>`;
      }
      return `<td>${val}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');

  const id = `roster-${Math.random().toString(36).slice(2)}`;
  return `
    <div class="section-title">${teamName} — Roster</div>
    <div class="table-wrap">
      <table id="${id}">
        <thead><tr>${ths}</tr></thead>
        <tbody>${trs}</tbody>
      </table>
    </div>`;
}

function renderTeamRosterCompare(playersA, playersB, nameA, nameB) {
  return `
    <div class="section-title" style="margin-top:24px">Rosters (sorted by MPG)</div>
    <div style="display:flex;gap:24px;flex-wrap:wrap;align-items:flex-start">
      <div style="flex:1;min-width:300px">${renderRosterTable(playersA, nameA)}</div>
      <div style="flex:1;min-width:300px">${renderRosterTable(playersB, nameB)}</div>
    </div>`;
}

// ============================================================
// Leaders tab
// ============================================================

const LEADERS_STAT_KEYS = {
  pts:     'pts_per_g',
  trb:     'trb_per_g',
  ast:     'ast_per_g',
  stl:     'stl_per_g',
  blk:     'blk_per_g',
  fg_pct:  'fg_pct',
  fg3_pct: 'fg3_pct',
  ft_pct:  'ft_pct',
};

qs('#leaders-load-btn').addEventListener('click', loadLeaders);

async function loadLeaders() {
  const statSel  = qs('#leaders-stat');
  const statKey  = LEADERS_STAT_KEYS[statSel.value] || 'pts_per_g';
  const statLabel = statSel.options[statSel.selectedIndex].text;
  const wrap = qs('#leaders-result');
  wrap.innerHTML = loading();
  try {
    const data = await apiFetch(`/api/leaders?season=${currentSeason}&stat=${statKey}`);
    if (!data.length) { wrap.innerHTML = '<p class="hint">No data found.</p>'; return; }

    const rows = data.slice(0, 50).map((r, i) => {
      const playerKey = r.player || r.name_display || r.name || '';
      const playerLink = r.player_link || r.name_display_link || '';
      const slug = playerLink?.match(/\/cbb\/players\/([^/]+)\.html/)?.[1] || '';
      const nameCell = slug
        ? `<a href="#" class="player-detail-link" data-slug="${slug}">${playerKey}</a>`
        : playerKey;
      const val = r[statKey] || '—';
      const team = r.team_name_abbr || r.school_abbr || '';
      return `<tr>
        <td class="rank-cell">${i + 1}</td>
        <td class="name-cell">${nameCell}</td>
        <td>${team}</td>
        <td>${val}</td>
      </tr>`;
    }).join('');

    wrap.innerHTML = `
      <div class="section-title">${statLabel} Leaders — ${currentSeason - 1}-${String(currentSeason).slice(2)}</div>
      <div class="table-wrap">
        <table id="leaders-table">
          <thead><tr><th>#</th><th>Player</th><th>Team</th><th>${statLabel}</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
    const tbl = qs('#leaders-table');
    if (tbl) makeSortable(tbl);
  } catch (e) {
    wrap.innerHTML = errHtml(e.message);
  }
}

// ============================================================
// CSS for kv-card (injected to avoid extra file)
// ============================================================
const style = document.createElement('style');
style.textContent = `
  .kv-card {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
    margin-bottom: 16px;
  }
  .kv-item { display: flex; flex-direction: column; min-width: 70px; }
  .kv-label { font-size: 0.75rem; color: var(--muted); }
  .kv-val { font-size: 1.2rem; font-weight: 700; color: var(--accent2); }
`;
document.head.appendChild(style);

// ============================================================
// Predict tab
// ============================================================

let predictSelections = { a: null, b: null };

function wirePredictSearch(inputEl, dropdownEl, labelEl, key) {
  let debounce;
  inputEl.addEventListener('input', () => {
    clearTimeout(debounce);
    const q = inputEl.value.trim();
    if (!q) { dropdownEl.innerHTML = ''; return; }
    debounce = setTimeout(async () => {
      try {
        const results = await apiFetch(`/api/teams/search?q=${encodeURIComponent(q)}&season=${currentSeason}`);
        const items = results.slice(0, 10).map(r => ({
          slug: slugFromLink(r.school_name_link || ''),
          name: r.school_name,
        }));
        dropdownEl.innerHTML = items.map(item =>
          `<div data-slug="${item.slug}" data-name="${item.name}">${item.name}</div>`
        ).join('');
        qsa('div', dropdownEl).forEach(d => {
          d.addEventListener('click', () => {
            predictSelections[key] = { slug: d.dataset.slug, name: d.dataset.name };
            labelEl.textContent = '✓ ' + d.dataset.name;
            dropdownEl.innerHTML = '';
            inputEl.value = d.dataset.name;
          });
        });
      } catch { /* ignore */ }
    }, 350);
  });
}

wirePredictSearch(
  qs('#predict-input-a'), qs('#predict-dropdown-a'), qs('#predict-selected-a'), 'a'
);
wirePredictSearch(
  qs('#predict-input-b'), qs('#predict-dropdown-b'), qs('#predict-selected-b'), 'b'
);

// ---- Train button ----
let _trainPollInterval = null;

qs('#predict-train-btn').addEventListener('click', async () => {
  const statusEl = qs('#predict-train-status');
  statusEl.textContent = 'Starting training…';
  statusEl.className = 'train-status running';
  try {
    await fetch('/api/ml/train', { method: 'POST' });
    pollTrainStatus();
  } catch (e) {
    statusEl.textContent = 'Error: ' + e.message;
    statusEl.className = 'train-status error';
  }
});

function pollTrainStatus() {
  if (_trainPollInterval) clearInterval(_trainPollInterval);
  _trainPollInterval = setInterval(async () => {
    try {
      const s = await apiFetch('/api/ml/status');
      const statusEl = qs('#predict-train-status');
      if (s.state === 'running') {
        statusEl.textContent = 'Training in progress… (scraping historical seasons)';
        statusEl.className = 'train-status running';
      } else if (s.state === 'done') {
        const r = s.result || {};
        statusEl.textContent =
          `Model ready — ${(r.examples || 0).toLocaleString()} examples, ` +
          `${r.seasons?.length || '?'} seasons, CV accuracy: ${((r.cv_accuracy || 0) * 100).toFixed(1)}%`;
        statusEl.className = 'train-status done';
        clearInterval(_trainPollInterval);
      } else if (s.state === 'error') {
        statusEl.textContent = 'Training failed: ' + s.message;
        statusEl.className = 'train-status error';
        clearInterval(_trainPollInterval);
      }
    } catch { /* ignore poll errors */ }
  }, 3000);
}

// Check status on tab load
(async () => {
  try {
    const s = await apiFetch('/api/ml/status');
    const statusEl = qs('#predict-train-status');
    if (s.state === 'done' && s.result) {
      const r = s.result;
      statusEl.textContent =
        `Model ready — ${(r.examples || 0).toLocaleString()} examples, ` +
        `CV accuracy: ${((r.cv_accuracy || 0) * 100).toFixed(1)}%`;
      statusEl.className = 'train-status done';
    } else if (s.state === 'running') {
      statusEl.textContent = 'Training in progress…';
      statusEl.className = 'train-status running';
      pollTrainStatus();
    } else if (s.state === 'idle') {
      // Check if a saved model already exists by attempting a dummy status
      statusEl.textContent = 'ESPN estimates need no training. Train the Sports Reference model to use advanced stats.';
      statusEl.className = 'train-status';
    }
  } catch { /* ignore */ }
})();

// ---- Predict button ----
qs('#predict-btn').addEventListener('click', async () => {
  const { a, b } = predictSelections;
  if (!a || !b) { showToast('Select both teams first'); return; }
  if (a.slug === b.slug) { showToast('Select two different teams'); return; }

  const wrap = qs('#predict-result');
  wrap.innerHTML = loading();
  try {
    const data = await apiFetch(
      `/api/predict?team_a=${encodeURIComponent(a.slug)}&team_b=${encodeURIComponent(b.slug)}&season=${currentSeason}`
    );
    wrap.innerHTML = renderPrediction(data, a.name, b.name);
  } catch (e) {
    wrap.innerHTML = errHtml(e.message);
  }
});

function renderPrediction(data, nameA, nameB) {
  const isEspnEstimate = data.method === 'espn_estimate';
  const pA = Math.round(data.team_a.win_prob * 100);
  const pB = Math.round(data.team_b.win_prob * 100);
  const winner = data.predicted_winner === data.team_a.slug ? nameA : nameB;
  const conf = Math.round(data.confidence * 100);

  // Win probability bars
  const probBar = `
    <div class="prob-section">
      <div class="prob-winner-label">${isEspnEstimate ? 'ESPN stat estimate' : 'Predicted winner'}: <strong>${winner}</strong> (${conf}%${isEspnEstimate ? ' estimated chance' : ' confidence'})</div>
      ${data.note ? `<p class="predict-note">${data.note}</p>` : ''}
      <div class="prob-bars">
        <div class="prob-bar-wrap">
          <span class="prob-team-name">${nameA}</span>
          <div class="prob-bar">
            <div class="prob-fill fill-a" style="width:${pA}%"></div>
          </div>
          <span class="prob-pct">${pA}%</span>
        </div>
        <div class="prob-bar-wrap">
          <span class="prob-team-name">${nameB}</span>
          <div class="prob-bar">
            <div class="prob-fill fill-b" style="width:${pB}%"></div>
          </div>
          <span class="prob-pct">${pB}%</span>
        </div>
      </div>
    </div>`;

  // Stat advantages table — sort by feature importance (most impactful first)
  const adv = [...(data.advantages || [])].sort((a, b) => b.importance - a.importance);

  const advRows = adv.map(row => {
    const classA = row.better_team === 'tie' ? '' : row.better_team === 'a' ? 'winner' : 'loser';
    const classB = row.better_team === 'tie' ? '' : row.better_team === 'b' ? 'winner' : 'loser';
    const impPct  = Math.round((row.importance || 0) * 100 * 10) / 10;
    return `<tr>
      <td class="${classA}">${fmtStat(row.team_a)}</td>
      <td class="stat-label-cell">${row.stat}</td>
      <td class="${classB}">${fmtStat(row.team_b)}</td>
      <td class="importance-cell" title="${isEspnEstimate ? 'Estimate weight' : 'Feature importance'}">${impPct > 0 ? impPct + '%' : ''}</td>
    </tr>`;
  }).join('');

  const advTable = `
    <div class="section-title">Stat Breakdown <span style="font-size:0.8rem;color:var(--muted);font-weight:400">(sorted by ${isEspnEstimate ? 'estimate weight' : 'model importance'})</span></div>
    <div class="table-wrap">
      <table class="compare-table predict-adv-table">
        <thead>
          <tr>
            <th style="width:28%">${nameA}</th>
            <th style="text-align:center;width:30%">Stat</th>
            <th style="width:28%">${nameB}</th>
            <th style="width:14%" title="How much this stat influences the ${isEspnEstimate ? 'estimate' : 'model'}">${isEspnEstimate ? 'Weight' : 'Impact'}</th>
          </tr>
        </thead>
        <tbody>${advRows}</tbody>
      </table>
    </div>`;

  return probBar + advTable;
}

function fmtStat(val) {
  if (val === null || val === undefined) return '—';
  const n = parseFloat(val);
  if (isNaN(n)) return val;
  // Percentages stored as decimals (< 2) → show as %
  if (Math.abs(n) < 2 && Math.abs(n) > 0) return (n * 100).toFixed(1) + '%';
  return n % 1 === 0 ? n.toFixed(0) : n.toFixed(1);
}

// ============================================================
// Init
// ============================================================
initSeasons();
