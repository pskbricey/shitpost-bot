// Pure replay calculations run without a browser or third-party dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
const core = source.slice(source.indexOf('const activity ='), source.indexOf('function metricText('));
function load(data) {
  const context = { data, roster: data.brothers, period: data.period, captured: data.captured, timezone: data.timezone,
    name: row => row.name || row.user || 'Unknown' };
  vm.createContext(context);
  vm.runInContext(core + '\nglobalThis.api = { replaySeries, replayValue, seasonDays, postsByDay, emptyTotals, replaySlopes, replayInterpolated };', context);
  return context.api;
}
const fixture = {
  period: ['2026-10-30', '2026-12-15'], captured: '2026-11-03T01:00:00Z', timezone: 'America/New_York',
  brothers: [{user:'a',name:'A'}, {user:'b',name:'B'}, {user:'c',name:'C'}],
  activity: [
    {user:'a',day:'2026-10-30',omegaluls:20,charlies:0,total_reactions:22},
    {user:'b',day:'2026-10-31',omegaluls:30,charlies:2,total_reactions:32},
    {user:'a',day:'2026-11-01',omegaluls:10,charlies:5,total_reactions:15},
    {user:'c',day:'2026-11-01',omegaluls:40,charlies:0,total_reactions:40},
  ],
};
const api = load(fixture);
assert.deepEqual(Array.from(api.seasonDays), ['2026-10-30','2026-10-31','2026-11-01','2026-11-02']);
const top = api.replaySeries('omegaluls', 1).top;
assert.deepEqual(Array.from(top, s => s.row.user), ['c','a','b']); // deterministic tie order
assert.deepEqual(Array.from(top.find(s => s.row.user === 'a').points, p => p.value), [20,20,30,30]);
assert.equal(api.replaySeries('omegaluls', 2).top.length, 1);
const ratio = api.replaySeries('ratio', 1);
assert.deepEqual(Array.from(ratio.infinite, s => s.row.user), ['c']);
assert.equal(ratio.top[0].row.user, 'b');
assert.equal(ratio.top.find(s => s.row.user === 'a').points[0].value, Infinity);
const qualified = api.replaySeries('ratio', 2).top[0];
assert.equal(qualified.points[0].value, null);
assert.equal(qualified.points[2].value, 6);
assert.equal(api.replaySeries('hit_rate', 2).top[0].points.at(-1).value, 0.5);
assert.equal(api.replaySeries('omegaluls_per_message', 2).top[0].points.at(-1).value, 15);
assert.equal(api.replayValue(api.emptyTotals(), 'ratio'), null);
assert.equal(api.replayValue(api.emptyTotals(), 'omegaluls'), 0);
assert.equal(api.replaySeries('omegaluls', 10).top.length, 0);
assert.equal(load({...fixture, activity: [], brothers: []}).replaySeries('ratio', 1).top.length, 0);
// A late entrant displaces fifth place and takes that color, not a survivor's.
const rotating = load({...fixture,
  brothers: 'abcdefg'.split('').map(user => ({ user, name: user.toUpperCase() })),
  activity: [
    ...'abcde'.split('').map((user, i) => ({user, day:'2026-10-30',omegaluls:50-i*5,charlies:1,total_reactions:51-i*5})),
    {user:'f',day:'2026-10-31',omegaluls:60,charlies:1,total_reactions:61},
    {user:'e',day:'2026-11-01',omegaluls:100,charlies:1,total_reactions:101},
  ],
}).replaySeries('omegaluls', 1);
assert.deepEqual(Array.from(rotating.frames[0].top, s => s.row.user), ['a','b','c','d','e']);
assert.deepEqual(Array.from(rotating.frames[1].top, s => s.row.user), ['f','a','b','c','d']);
assert.equal(rotating.frames[1].slots.indexOf('f'), rotating.frames[0].slots.indexOf('e'));
for (const user of ['a','b','c','d']) assert.equal(rotating.frames[1].slots.indexOf(user), rotating.frames[0].slots.indexOf(user));
assert.equal(rotating.frames[2].slots.indexOf('e'), rotating.frames[1].slots.indexOf('d'));
assert.equal(api.replaySeries('omegaluls', 2).frames[0].top.length, 0); // no future eligibility
assert.equal(api.replaySeries('omegaluls', 2).frames[2].top.length, 1);
console.log('Rotation passed: displacement, re-entry, retained colors, recycled colors, date-specific eligibility.');
// Curves hit every observed daily value and stay between their endpoints.
for (const values of [[0, 0, 30, 31, 31, 80], [8, 2, 9, 0, 14], [1, 1, 1]]) {
  const points = values.map(value => ({ value }));
  const slopes = api.replaySlopes(points);
  values.forEach((value, i) => assert.equal(api.replayInterpolated(points, slopes, i), value));
  for (let i = 0; i < values.length - 1; i++) {
    for (let step = 1; step < 20; step++) {
      const value = api.replayInterpolated(points, slopes, i + step / 20);
      assert.ok(value >= Math.min(values[i], values[i + 1]) - 1e-9);
      assert.ok(value <= Math.max(values[i], values[i + 1]) + 1e-9);
    }
  }
}
const gaps = [{value: 2}, {value: null}, {value: Infinity}, {value: 5}];
assert.equal(api.replayInterpolated(gaps, api.replaySlopes(gaps), 0.5), null);
assert.equal(api.replayInterpolated(gaps, api.replaySlopes(gaps), 1.5), null);
console.log('Smooth curves passed: exact observations, no overshoot, preserved missing-value gaps.');
console.log('Replay fixtures passed: dates, cumulative totals, ties, eligibility, averages, hits, zero denominators.');

if (process.argv[2]) {
  const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const real = load(data);
  assert.equal(data.activity.length, data.summary.messages);
  for (const key of ['omegaluls', 'charlies', 'total_reactions']) {
    assert.equal(data.activity.reduce((n,p) => n + p[key], 0), data.summary[key]);
  }
  let checks = 0;
  let dailyChecks = 0;
  for (const metric of ['omegaluls','charlies','messages','ratio','total_reactions','omegaluls_per_message','hits','hit_rate']) {
    for (const minimum of [1,3,5,8,10]) {
      const result = real.replaySeries(metric, minimum);
      result.frames.forEach((frame, dayIndex) => {
        const day = real.seasonDays[dayIndex];
        const totals = new Map(data.brothers.map(row => [row.user, {row, messages:0, omegaluls:0, charlies:0, total_reactions:0, hits:0}]));
        for (const post of data.activity.filter(post => post.day <= day)) {
          const row = totals.get(post.user); if (!row) continue;
          row.messages++; row.omegaluls += post.omegaluls; row.charlies += post.charlies;
          row.total_reactions += post.total_reactions; row.hits += Number(post.omegaluls >= 20);
        }
        const value = row => metric === 'ratio' ? row.charlies ? row.omegaluls / row.charlies : row.omegaluls ? Infinity : null
          : metric === 'omegaluls_per_message' ? row.omegaluls / row.messages
          : metric === 'hit_rate' ? row.hits / row.messages : row[metric];
        const expectedDaily = [...totals.values()].filter(row => row.messages >= minimum && Number.isFinite(value(row)))
          .sort((a,b) => value(b)-value(a) || (a.row.name || a.row.user).localeCompare(b.row.name || b.row.user)).slice(0,5);
        assert.deepEqual(Array.from(frame.top, state => state.row.user), expectedDaily.map(row => row.row.user));
        const members = Array.from(frame.top, state => state.row.user);
        assert.deepEqual(Array.from(frame.slots).filter(Boolean).sort(), [...members].sort());
        if (dayIndex) for (const user of members) {
          const previous = result.frames[dayIndex - 1].slots.indexOf(user);
          if (previous >= 0) assert.equal(frame.slots.indexOf(user), previous);
        }
        dailyChecks++;
      });
      const normalize = row => row[metric] === 'Infinity' ? Infinity : row[metric];
      const expected = data.brothers.filter(row => row.messages >= minimum && Number.isFinite(normalize(row)))
        .sort((a,b) => normalize(b)-normalize(a) || (a.name || a.user).localeCompare(b.name || b.user)).slice(0,5);
      assert.deepEqual(Array.from(result.top, s => s.row.user), expected.map(r => r.user));
      result.top.forEach(state => {
        const expected = normalize(data.brothers.find(row => row.user === state.row.user));
        assert.ok(Math.abs(state.points.at(-1).value - expected) < 1e-9);
        checks++;
      });
    }
  }
  const busiest = [...real.postsByDay].sort((a,b) => b[1].length - a[1].length)[0];
  assert.equal(busiest[0], '2026-11-30'); assert.equal(busiest[1].length, 40);
  console.log(`Archive passed: ${data.activity.length} posts, ${dailyChecks} daily standings checks, ${checks} plotted endpoint checks across 8 metrics and 5 minimums; busiest day = 40 posts.`);
}
