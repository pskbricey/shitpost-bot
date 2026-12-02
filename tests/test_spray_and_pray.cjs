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
  winnersCloud: rows => node('div', '', rows.map(row => row.name).join(' ')),
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function reactionTotals('), source.indexOf('const metrics =')), context);
const award = {name: 'Spray and Pray', metric: 'reacted_messages', scope: 'brother', rows: [
  {name: 'Alice', rank: 1, score: 40, charlies: 100, omegaluls: 900},
  {name: 'Bob', rank: 2, score: 30, charlies: 80, omegaluls: 500},
  {name: 'Carol', rank: 3, score: 20, charlies: 15, omegaluls: 100},
  {name: 'Dave', rank: 3, score: 20, charlies: 5, omegaluls: 200},
]};
const text = element => [element.textContent, ...element.children.map(text)].join(' ');
function render(rows = award.rows) {
  const wrap = node('div');
  context.awardSlide(wrap, {...award, rows});
  return text(wrap);
}
assert.ok(!render().includes('Charlies'), 'Totals stay hidden until the place is revealed');
context.revealed = 1;
let rendered = render();
assert.ok(rendered.includes('20 shitposts · 2 tied'));
assert.ok(rendered.includes('Carol · 15 Charlies · 100 Omegaluls'));
assert.ok(rendered.includes('Dave · 5 Charlies · 200 Omegaluls'));
assert.ok(!rendered.includes('900 Omegaluls'), 'Other places remain concealed');
context.revealed = 3;
rendered = render();
assert.ok(rendered.includes('40 shitposts'));
assert.ok(rendered.includes('100 Charlies · 900 Omegaluls'));
assert.ok(rendered.includes('80 Charlies · 500 Omegaluls'));
context.revealed = 1;
assert.ok(render([award.rows[0]]).includes('100 Charlies · 900 Omegaluls'), 'Single winner includes totals');
assert.ok(render(award.rows.slice(2)).includes('Dave · 5 Charlies · 200 Omegaluls'), 'All-tied winners include individual totals');
console.log('Spray and Pray podium passed: counts, reaction totals, ties, and concealed places.');
