const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
function node(tag, className = '', textContent = '') {
  return {tag, className, textContent, children: [], classList: {add() {}},
    append(...children) { this.children.push(...children); }, setAttribute() {}};
}
const context = {
  node, revealed: 0, score: String, name: row => row.name,
  avatar: () => node('img'), scoreContext: () => '',
  slideHeading: (title, description) => node('h1', '', `${title} ${description}`),
  ranksFor: award => [...new Set(award.rows.map(row => row.rank))].sort((a, b) => b - a),
  packedCloud: (cards, animate, className) => {
    const cloud = node('div', className); cloud.append(...cards); return cloud;
  },
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function winnersCloud('), source.indexOf('function packedCloud(')), context);
vm.runInContext(source.slice(source.indexOf('function winnerLabel('), source.indexOf('const metrics =')), context);
vm.runInContext(source.slice(source.indexOf('function nominationSlide('), source.indexOf('function worstRunSlide(')), context);
const award = {name: 'Spray and Pray', metric: 'reacted_messages', scope: 'brother', rows: [
  {name: 'Alice', rank: 1, score: 40, charlies: 100, omegaluls: 900},
  {name: 'Bob', rank: 2, score: 30, charlies: 80, omegaluls: 500},
  {name: 'Carol', rank: 3, score: 20, charlies: 15, omegaluls: 100},
  {name: 'Dave', rank: 3, score: 20, charlies: 5, omegaluls: 200},
]};
const text = element => [element.textContent, ...element.children.map(text)].join(' ');
function renderTree(rows = award.rows, metric = award.metric) {
  const wrap = node('div');
  context.awardSlide(wrap, {...award, rows, metric});
  return wrap;
}
const render = rows => text(renderTree(rows));
function descendants(element) { return [element, ...element.children.flatMap(descendants)]; }
assert.ok(!render().includes('Charlies'), 'Totals stay hidden until the place is revealed');
context.revealed = 1;
let rendered = render();
assert.ok(rendered.includes('20 shitposts · 2 tied'));
assert.ok(rendered.includes('Carol · 15 Charlies · 100 Omegaluls'));
assert.ok(rendered.includes('Dave · 5 Charlies · 200 Omegaluls'));
assert.ok(!rendered.includes('900 Omegaluls'), 'Other places remain concealed');
const pills = descendants(renderTree()).filter(element => element.className === 'tie-person');
assert.deepEqual(pills.map(pill => pill.children.find(child => child.tag === 'strong').textContent), [
  'Carol · 15 Charlies · 100 Omegaluls', 'Dave · 5 Charlies · 200 Omegaluls',
], 'Each tied winner carries their own totals inside their pill');
assert.ok(!descendants(renderTree()).some(element => element.className === 'award-reactions'), 'No separate totals below the podium');
context.revealed = 3;
rendered = render();
assert.ok(rendered.includes('40 shitposts'));
assert.ok(rendered.includes('100 Charlies · 900 Omegaluls'));
assert.ok(rendered.includes('80 Charlies · 500 Omegaluls'));
context.revealed = 1;
assert.ok(render([award.rows[0]]).includes('100 Charlies · 900 Omegaluls'), 'Single winner includes totals');
assert.ok(render(award.rows.slice(2)).includes('Dave · 5 Charlies · 200 Omegaluls'), 'All-tied winners include individual totals');
context.revealed = 3;
for (const metric of ['messages', 'emoji', 'redemption', 'perfect_play', 'omegaluls_per_message']) {
  for (const rows of [award.rows, [award.rows[0]], award.rows.slice(2)]) {
    const labels = descendants(renderTree(rows, metric)).filter(element => element.tag === 'strong').map(element => element.textContent);
    assert.deepEqual(labels.sort(), rows.map(row => row.name).sort(), `${metric} keeps its existing winner labels`);
  }
}
const nominees = node('div');
context.nominationSlide(nominees, {...award, nominees: award.rows});
assert.ok(text(nominees).includes('Alice'));
assert.ok(!text(nominees).includes('Charlies') && !text(nominees).includes('Omegaluls'), 'Nominee pills keep reaction totals concealed');
console.log('Spray and Pray pills passed: integrated totals, concealed nominees, and unchanged labels on other awards.');
