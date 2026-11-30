/* March Madness bracket. All choices are kept per season in this browser. */
(() => {
  'use strict';

  const REGIONS = ['East', 'West', 'South', 'Midwest'];
  const SEEDS = [1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15];
  const ROUND_NAMES = ['Round of 64', 'Round of 32', 'Sweet 16', 'Elite Eight'];
  const STORE_PREFIX = 'cbb-bracket-v1-';
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  let root = null;
  let season = null;
  let state = emptyState();
  let activeRegion = 0;
  let editorSlot = null;
  let catalog = null;
  let catalogSeason = null;
  let catalogRequest = 0;
  let comparisonRequest = 0;

  function emptyState() {
    return { version: 1, teams: Array(64).fill(null), picks: {} };
  }

  function key() { return `${STORE_PREFIX}${season}`; }

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(key()));
      if (!saved || saved.version !== 1 || !Array.isArray(saved.teams) || saved.teams.length !== 64) return emptyState();
      const used = new Set();
      const teams = saved.teams.map(team => {
        if (!team || typeof team.slug !== 'string' || typeof team.name !== 'string' ||
            !/^[a-z0-9-]+$/.test(team.slug) || used.has(team.slug)) return null;
        used.add(team.slug);
        return { slug: team.slug, name: team.name.slice(0, 120) };
      });
      const picks = saved.picks && typeof saved.picks === 'object' && !Array.isArray(saved.picks)
        ? saved.picks : {};
      return { version: 1, teams, picks: { ...picks } };
    } catch (_) {
      return emptyState();
    }
  }

  function save() {
    try {
      localStorage.setItem(key(), JSON.stringify(state));
      return true;
    } catch (_) {
      const notice = root?.querySelector('#bracket-notice');
      if (notice) notice.textContent = 'Your browser could not save this bracket. Free browser storage before leaving this page.';
      return false;
    }
  }

  function id(region, round, match) { return `r${region}-${round}-${match}`; }

  function participants(matchId) {
    const regionMatch = /^r([0-3])-([0-3])-([0-7])$/.exec(matchId);
    if (regionMatch) {
      const region = Number(regionMatch[1]);
      const round = Number(regionMatch[2]);
      const match = Number(regionMatch[3]);
      if (match >= 8 / (2 ** round)) return [null, null];
      if (round === 0) {
        const offset = region * 16 + match * 2;
        return [state.teams[offset], state.teams[offset + 1]];
      }
      return [winner(id(region, round - 1, match * 2)), winner(id(region, round - 1, match * 2 + 1))];
    }
    if (matchId === 'semi-0') return [winner(id(0, 3, 0)), winner(id(1, 3, 0))];
    if (matchId === 'semi-1') return [winner(id(2, 3, 0)), winner(id(3, 3, 0))];
    if (matchId === 'final') return [winner('semi-0'), winner('semi-1')];
    return [null, null];
  }

  function winner(matchId) {
    const slug = state.picks[matchId];
    return participants(matchId).find(team => team && team.slug === slug) || null;
  }

  function normalizePicks() {
    const validIds = new Set();
    for (let round = 0; round < 4; round++) {
      for (let region = 0; region < 4; region++) {
        for (let match = 0; match < 8 / (2 ** round); match++) {
          const matchId = id(region, round, match);
          validIds.add(matchId);
          if (!participants(matchId).some(team => team && team.slug === state.picks[matchId])) {
            delete state.picks[matchId];
          }
        }
      }
    }
    for (const matchId of ['semi-0', 'semi-1', 'final']) {
      validIds.add(matchId);
      if (!participants(matchId).some(team => team && team.slug === state.picks[matchId])) {
        delete state.picks[matchId];
      }
    }
    for (const matchId of Object.keys(state.picks)) {
      if (!validIds.has(matchId)) delete state.picks[matchId];
    }
  }

  function renderTeam(team, matchId, position, slot, canPick) {
    const selected = team && state.picks[matchId] === team.slug;
    const seed = slot === null ? '' : `<span class="bracket-seed">${SEEDS[slot % 16]}</span>`;
    const name = team ? escapeHtml(team.name) : 'To be announced';
    const edit = slot === null ? '' : `<button type="button" class="bracket-edit" data-edit-slot="${slot}" aria-label="Choose seed ${SEEDS[slot % 16]} team">Edit</button>`;
    const pick = team && canPick ? `<button type="button" class="bracket-pick${selected ? ' active' : ''}" data-pick="${matchId}" data-position="${position}" aria-label="Pick ${name} to win" aria-pressed="${selected ? 'true' : 'false'}">${selected ? '✓' : 'Pick'}</button>` : '';
    return `<div class="bracket-team${selected ? ' selected' : ''}">${seed}<span class="bracket-name">${name}</span>${edit}${pick}</div>`;
  }

  function renderMatch(matchId, slotA = null, slotB = null) {
    const [a, b] = participants(matchId);
    const compare = a && b
      ? `<button type="button" class="bracket-compare" data-compare="${matchId}">Compare stats</button>`
      : '';
    return `<div class="bracket-matchup" data-matchup="${matchId}">
      ${renderTeam(a, matchId, 0, slotA, Boolean(a && b))}
      ${renderTeam(b, matchId, 1, slotB, Boolean(a && b))}
      ${compare}
    </div>`;
  }

  function renderRegion(region) {
    const rounds = ROUND_NAMES.map((title, round) => {
      const matches = Array.from({ length: 8 / (2 ** round) }, (_, match) => {
        const slot = region * 16 + match * 2;
        return renderMatch(id(region, round, match), round === 0 ? slot : null, round === 0 ? slot + 1 : null);
      }).join('');
      return `<div class="bracket-round"><h4>${title}</h4>${matches}</div>`;
    }).join('');
    return `<section class="bracket-region" data-region="${region}" ${region === activeRegion ? '' : 'hidden'}>
      <h3>${REGIONS[region]} Region</h3><div class="bracket-rounds">${rounds}</div>
    </section>`;
  }

  function render() {
    if (!root) return;
    normalizePicks();
    const champion = winner('final');
    root.innerHTML = `<div class="bracket-head">
      <div><h2>March Madness Bracket</h2><p class="hint">${escapeHtml(season - 1)}–${escapeHtml(String(season).slice(-2))} season · Assign teams as the field is announced, then pick each winner.</p></div>
      <div class="bracket-actions"><button type="button" class="secondary" data-bracket-reset>Reset bracket</button></div>
    </div>
    <p id="bracket-notice" role="status" aria-live="polite"></p>
    <div class="bracket-region-tabs" role="tablist" aria-label="Bracket regions">${REGIONS.map((name, index) =>
      `<button type="button" class="bracket-region-tab${index === activeRegion ? ' active' : ''}" role="tab" aria-selected="${index === activeRegion}" data-show-region="${index}">${name}</button>`).join('')}</div>
    ${REGIONS.map((_, region) => renderRegion(region)).join('')}
    <section class="bracket-final-four"><h3>Final Four &amp; Championship</h3><div class="bracket-rounds">
      <div class="bracket-round"><h4>Final Four</h4>${renderMatch('semi-0')}${renderMatch('semi-1')}</div>
      <div class="bracket-round"><h4>Championship</h4>${renderMatch('final')}</div>
      <div class="bracket-round"><h4>Champion</h4><div class="bracket-champion">${champion ? escapeHtml(champion.name) : 'To be decided'}</div></div>
    </div></section>
    <div id="bracket-editor" class="bracket-editor" ${editorSlot === null ? 'hidden' : ''}></div>
    <section id="bracket-compare-panel" class="bracket-compare-panel" aria-live="polite"></section>`;
    if (editorSlot !== null) renderEditor();
  }

  function renderEditor() {
    const editor = root?.querySelector('#bracket-editor');
    if (!editor || editorSlot === null) return;
    const seed = SEEDS[editorSlot % 16];
    editor.hidden = false;
    editor.innerHTML = `<div class="bracket-editor-card" role="dialog" aria-modal="true" aria-label="Choose team">
      <div class="bracket-editor-top"><h3>Choose ${REGIONS[Math.floor(editorSlot / 16)]} seed ${seed}</h3><button type="button" class="secondary" data-close-editor>Close</button></div>
      <label for="bracket-team-search">Search ${escapeHtml(season)} season teams</label>
      <input id="bracket-team-search" type="search" autocomplete="off" placeholder="Search team name" />
      <div id="bracket-team-results" class="bracket-team-results" role="listbox"></div>
      ${state.teams[editorSlot] ? '<button type="button" class="secondary" data-clear-slot>Clear this slot</button>' : ''}
    </div>`;
    renderCatalogResults('');
    editor.querySelector('#bracket-team-search').focus();
  }

  function renderCatalogResults(query) {
    const results = root?.querySelector('#bracket-team-results');
    if (!results) return;
    if (!catalog || catalogSeason !== season) {
      results.innerHTML = '<p class="hint">Loading teams…</p>';
      return;
    }
    const q = query.trim().toLowerCase();
    const used = new Set(state.teams.map(team => team?.slug).filter(Boolean));
    if (editorSlot !== null && state.teams[editorSlot]) used.delete(state.teams[editorSlot].slug);
    const matches = catalog.filter(team => team.name.toLowerCase().includes(q)).slice(0, 60);
    results.innerHTML = matches.length ? matches.map(team => {
      const disabled = used.has(team.slug);
      return `<button type="button" class="bracket-catalog-team" data-catalog-slug="${escapeHtml(team.slug)}" ${disabled ? 'disabled' : ''}>${escapeHtml(team.name)}${disabled ? ' · already selected' : ''}</button>`;
    }).join('') : '<p class="hint">No teams found for this season.</p>';
  }

  async function loadCatalog() {
    const requestedSeason = season;
    const requestId = ++catalogRequest;
    if (catalog && catalogSeason === season) return;
    try {
      const response = await fetch(`/api/teams?season=${encodeURIComponent(requestedSeason)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load teams');
      if (!Array.isArray(data)) throw new Error('Invalid team list');
      if (requestId !== catalogRequest || requestedSeason !== season) return;
      catalog = data.map(row => {
        const slug = /\/schools\/([^/]+)\//.exec(row.school_name_link || '')?.[1];
        return slug && /^[a-z0-9-]+$/.test(slug) && row.school_name
          ? { slug, name: String(row.school_name) } : null;
      }).filter(Boolean);
      catalogSeason = requestedSeason;
      renderCatalogResults(root?.querySelector('#bracket-team-search')?.value || '');
    } catch (error) {
      if (requestId !== catalogRequest || requestedSeason !== season) return;
      const results = root?.querySelector('#bracket-team-results');
      if (results) results.innerHTML = `<p class="hint">${escapeHtml(error.message)}. Try again by reopening the slot.</p>`;
    }
  }

  async function showComparison(matchId) {
    const [a, b] = participants(matchId);
    if (!a || !b) return;
    const panel = root.querySelector('#bracket-compare-panel');
    const requestedSeason = season;
    const requestId = ++comparisonRequest;
    panel.innerHTML = `<div class="bracket-editor-top"><h3>${escapeHtml(a.name)} vs ${escapeHtml(b.name)}</h3><button type="button" class="secondary" data-close-compare>Close</button></div><p class="hint">Loading comparison…</p>`;
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      const details = await Promise.all([a, b].map(async team => {
        const response = await fetch(`/api/teams/${encodeURIComponent(team.slug)}?season=${encodeURIComponent(requestedSeason)}`);
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `Could not load ${team.name}`);
        return data;
      }));
      if (requestId !== comparisonRequest || requestedSeason !== season) return;
      const livePanel = root.querySelector('#bracket-compare-panel');
      if (typeof renderTeamCompare === 'function') {
        livePanel.innerHTML = `<div class="bracket-editor-top"><h3>${escapeHtml(a.name)} vs ${escapeHtml(b.name)}</h3><button type="button" class="secondary" data-close-compare>Close</button></div>${renderTeamCompare(details[0], details[1], escapeHtml(a.name), escapeHtml(b.name))}`;
        if (typeof makeSortable === 'function') livePanel.querySelectorAll('table').forEach(makeSortable);
      } else {
        livePanel.innerHTML = '<p class="hint">Team comparison is unavailable.</p>';
      }
    } catch (error) {
      if (requestId !== comparisonRequest || requestedSeason !== season) return;
      root.querySelector('#bracket-compare-panel').innerHTML = `<div class="bracket-editor-top"><h3>Comparison unavailable</h3><button type="button" class="secondary" data-close-compare>Close</button></div><p class="hint">${escapeHtml(error.message)}</p>`;
    }
  }

  function handleClick(event) {
    const target = event.target.closest('button');
    if (!target || !root.contains(target)) return;
    if (target.hasAttribute('data-show-region')) {
      activeRegion = Number(target.dataset.showRegion);
      render();
    } else if (target.hasAttribute('data-edit-slot')) {
      editorSlot = Number(target.dataset.editSlot);
      render();
      loadCatalog();
    } else if (target.hasAttribute('data-close-editor')) {
      editorSlot = null;
      render();
    } else if (target.hasAttribute('data-clear-slot')) {
      state.teams[editorSlot] = null;
      editorSlot = null;
      normalizePicks();
      save();
      render();
    } else if (target.hasAttribute('data-catalog-slug')) {
      const team = catalog?.find(item => item.slug === target.dataset.catalogSlug);
      if (!team || editorSlot === null || state.teams.some((item, index) => index !== editorSlot && item?.slug === team.slug)) return;
      state.teams[editorSlot] = { ...team };
      editorSlot = null;
      normalizePicks();
      save();
      render();
    } else if (target.hasAttribute('data-pick')) {
      const team = participants(target.dataset.pick)[Number(target.dataset.position)];
      if (!team || !participants(target.dataset.pick).every(Boolean)) return;
      state.picks[target.dataset.pick] = team.slug;
      normalizePicks();
      save();
      render();
    } else if (target.hasAttribute('data-compare')) {
      showComparison(target.dataset.compare);
    } else if (target.hasAttribute('data-close-compare')) {
      ++comparisonRequest;
      root.querySelector('#bracket-compare-panel').innerHTML = '';
    } else if (target.hasAttribute('data-bracket-reset')) {
      if (!window.confirm(`Reset the ${season} season bracket? This clears all teams and picks.`)) return;
      state = emptyState();
      editorSlot = null;
      save();
      render();
    }
  }

  function setSeason(nextSeason) {
    const parsed = Number(nextSeason);
    if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2200) return;
    season = parsed;
    state = load();
    normalizePicks();
    editorSlot = null;
    catalog = null;
    catalogSeason = null;
    ++catalogRequest;
    ++comparisonRequest;
    render();
  }

  function init() {
    root = document.querySelector('#bracket-root');
    if (!root) return;
    root.addEventListener('click', handleClick);
    root.addEventListener('input', event => {
      if (event.target.id === 'bracket-team-search') renderCatalogResults(event.target.value);
    });
    const selected = document.querySelector('#season-select')?.value;
    setSeason(selected || (typeof currentSeason !== 'undefined' ? currentSeason : new Date().getFullYear() + 1));
  }

  function inspect(input) {
    const previous = state;
    state = {
      version: 1,
      teams: input.teams.map(team => team ? { ...team } : null),
      picks: { ...input.picks }
    };
    normalizePicks();
    const winners = {};
    for (let round = 0; round < 4; round++) {
      for (let region = 0; region < 4; region++) {
        for (let match = 0; match < 8 / (2 ** round); match++) {
          winners[id(region, round, match)] = winner(id(region, round, match))?.slug || null;
        }
      }
    }
    for (const matchId of ['semi-0', 'semi-1', 'final']) winners[matchId] = winner(matchId)?.slug || null;
    const result = { picks: { ...state.picks }, winners };
    state = previous;
    return result;
  }

  window.BracketApp = { init, setSeason, _test: { emptyState, inspect } };
  init();
})();
