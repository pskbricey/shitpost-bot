const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
const data = JSON.parse(fs.readFileSync('archives/merged-2026-11-30/awards-site/awards.json', 'utf8'));
function node(tag, className = '', text = '') {
  return {tag, className, text: String(text), children: [], listeners: {}, attributes: {},
    classList: {add() {}},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    add(child) { this.append(child); },
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(event, handler) { this.listeners[event] = handler; },
  };
}
function find(root, predicate) {
  if (predicate(root)) return root;
  for (const child of root.children || []) { const result = find(child, predicate); if (result) return result; }
}
const context = {data, node, Intl,
  Option: function(text, value) { this.text = text; this.value = value; },
  numbers: new Intl.NumberFormat('en-US', {maximumFractionDigits: 2}),
  percent: new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 1}),
  name: row => row.name,
  avatar: () => node('span'), statsTabs() {},
  slideHeading: () => node('h1'), pledgeCharts: () => node('section'), scatterplot: () => node('section'),
  leaderboardMetric: 'elo', showPcShare: false, window: {scrollTo() {}}, render() {},
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('const { brothers,'), source.indexOf('const awards =')), context);
context.roster = data.brothers;
vm.runInContext(source.slice(source.indexOf('function score('), source.indexOf('function picture(')), context);
vm.runInContext(source.slice(source.indexOf('const metrics ='), source.indexOf('const activity =')), context);
vm.runInContext(source.slice(source.indexOf('function leaderboards('), source.indexOf('function intro(')), context);
const wrap = node('div');
context.leaderboards(wrap);
const select = find(wrap, el => el.tag === 'select');
assert.equal(select.value, 'elo');
assert.deepEqual(select.children.map(option => option.value), [
  'elo', 'messages', 'omegaluls', 'charlies', 'total_reactions', 'ratio',
  'omegaluls_per_message', 'hits', 'hit_rate', 'best_message', 'charlie_dominated',
], 'Every comparison metric is available');
const rows = () => find(wrap, el => el.tag === 'tbody').children;
assert.equal(rows()[0].children[1].children[0].children[1].text, 'Trey');
assert.equal(rows()[0].children[2].text, '1,672.4');
assert.equal(rows()[1].children[1].children[0].children[1].text, 'Jackson Griffith');
assert(find(wrap, el => el.text.includes('(P + 15)')), 'Leaderboard explains formula');
for (const option of select.children) {
  select.value = option.value;
  select.listeners.change();
  const sorted = [...data.brothers].filter(row => row[option.value] != null)
    .sort((a, b) => Number(b[option.value]) - Number(a[option.value]));
  assert.equal(rows()[0].children[2].text, context.score(sorted[0][option.value], option.value));
}
context.roster = [
  {name: 'Missing', ratio: null}, {name: 'Zero', ratio: 0},
  {name: 'Infinite B', ratio: 'Infinity'}, {name: 'Infinite A', ratio: 'Infinity'},
];
select.value = 'ratio'; select.listeners.change();
assert.deepEqual(rows().map(row => row.children[0].text), ['1', '1', '3', '—']);
assert.deepEqual(rows().map(row => row.children[2].text), ['∞', '∞', '0', '—']);
rows()[0].children[1].children[0].listeners.click();
assert.equal(context.statsTab, 'comparison', 'Profile link opens comparison');
const trey = data.brothers.find(row => row.name === 'Trey');
const jackson = data.brothers.find(row => row.name === 'Jackson Griffith');
const sheet = context.statsTable([trey, jackson]);
const elo = find(sheet, el => el.tag === 'tr' && el.children[0]?.text === 'Shitpost Elo*');
assert.equal(elo.children[1].text, '1,672.4');
assert.equal(elo.children[2].text, '1,671.4');
const negative = context.statsTable([{name: 'Negative', elo: -100}, {name: 'Neutral', elo: 1000}]);
assert.equal(find(negative, el => el.tag === 'meter').min, -100);
console.log('Stats rankings passed: +15 Elo, all dropdown metrics, ties, missing/infinite ratios, comparison values and profile navigation.');
