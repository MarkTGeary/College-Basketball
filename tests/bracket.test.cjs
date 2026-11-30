const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'static', 'bracket.js'), 'utf8');
const context = { window: {}, document: { querySelector: () => null } };
vm.runInNewContext(source, context);
const { emptyState, inspect } = context.window.BracketApp._test;

const state = emptyState();
assert.equal(state.teams.length, 64);
state.teams = Array.from({ length: 64 }, (_, n) => ({ slug: `team-${n}`, name: `Team ${n}` }));

// Every first-round winner advances through its region and can win the title.
for (let region = 0; region < 4; region++) {
  for (let match = 0; match < 8; match++) state.picks[`r${region}-0-${match}`] = `team-${region * 16 + match * 2}`;
  for (let match = 0; match < 4; match++) state.picks[`r${region}-1-${match}`] = `team-${region * 16 + match * 4}`;
  for (let match = 0; match < 2; match++) state.picks[`r${region}-2-${match}`] = `team-${region * 16 + match * 8}`;
  state.picks[`r${region}-3-0`] = `team-${region * 16}`;
}
state.picks['semi-0'] = 'team-0';
state.picks['semi-1'] = 'team-32';
state.picks.final = 'team-0';
let result = inspect(state);
assert.equal(result.winners.final, 'team-0');

// A changed first-round result invalidates dependent picks, including the title.
state.picks['r0-0-0'] = 'team-1';
result = inspect(state);
assert.equal(result.winners['r0-0-0'], 'team-1');
assert.equal(result.winners['r0-1-0'], null);
assert.equal(result.winners['r0-3-0'], null);
assert.equal(result.winners.final, null);

// A replacement team also invalidates a pick for the old team.
state.teams[0] = { slug: 'replacement', name: 'Replacement' };
state.picks['r0-0-0'] = 'team-0';
result = inspect(state);
assert.equal(result.winners['r0-0-0'], null);
console.log('Bracket progression and invalidation passed');

// Render the blank bracket and restore separate saved state for each season.
const root = { innerHTML: '', addEventListener() {}, querySelector: () => null };
const storage = new Map();
const browser = {
  window: {},
  document: { querySelector: selector => selector === '#bracket-root' ? root : null },
  localStorage: {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value)
  }
};
storage.set('cbb-bracket-v1-2027', JSON.stringify(state));
vm.runInNewContext(source, browser);
assert.equal((root.innerHTML.match(/data-edit-slot=/g) || []).length, 64);
assert.equal((root.innerHTML.match(/data-matchup=/g) || []).length, 63);
assert.match(root.innerHTML, /Team 1/);
browser.window.BracketApp.setSeason(2028);
assert.equal((root.innerHTML.match(/data-edit-slot=/g) || []).length, 64);
assert.doesNotMatch(root.innerHTML, /Team 1/);
browser.window.BracketApp.setSeason(2027);
assert.match(root.innerHTML, /Team 1/);
console.log('Bracket render and per-season restoration passed');
