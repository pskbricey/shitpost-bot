const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
function element(tag, className = '', text = '') {
  return {tag, className, text, children: [], listeners: {}, value: '',
    classList: {add() {}}, setAttribute() {},
    append(...items) { this.children.push(...items); },
    add(item) { this.append(item); },
    get childElementCount() { return this.children.length; },
    addEventListener(type, handler) { this.listeners[type] = handler; },
    focus() {}, click() { this.listeners.click(); }};
}
const nominee = {rank: 1, score: 999, user: 'A', name: 'Alice', message: {
  timestamp: 1, caption: 'A funny post', images: [], reactions: [{name: 'omegalul', count: 999}],
}};
const context = {node: element, name: row => row.name, avatar: () => element('img'),
  score: String, scoreContext: () => 'Secret metric context',
  timestamp: {format: () => 'Dec 1'}, captionNodes: text => element('p', '', text),
  emoji: () => element('img'), assets: {},
  slideHeading: title => element('h1', '', title),
  winnersCloud: rows => { const cloud = element('div'); rows.forEach(row => cloud.append(element('b', '', row.name))); return cloud; },
  packedCloud: cards => { const cloud = element('div'); cloud.append(...cards); return cloud; },
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function postCard('), source.indexOf('const cloudCleanups')), context);
vm.runInContext(source.slice(source.indexOf('function nominationSlide('), source.indexOf('function worstRunSlide(')), context);
function contents(el) { return [el.className, el.text, ...el.children.map(contents)].join(' '); }
for (const scope of ['brother', 'message', 'reply']) {
  const wrap = element('div');
  context.nominationSlide(wrap, {name: 'Test', scope, metric: 'emoji', nominees: [nominee]});
  const text = contents(wrap);
  assert.ok(text.includes('Alice'));
  assert.ok(!text.includes('999') && !text.includes('Secret metric') && !text.includes('post-rank'));
  if (scope !== 'brother') assert.ok(text.includes('A funny post'));
}
assert.ok(contents(context.postCard(nominee, 'emoji')).includes('999'), 'Podium retains scores and reactions');
Object.assign(context, {
  document: {addEventListener() {}}, stage: element('main'), jump: element('select'),
  next: element('button'), back: element('button'), mode: element('button'), announcement: {},
  window: {scrollTo() {}}, Option: function(label, value) { this.value = value; },
  slide: 0, revealed: 0, exploring: false, syncSound() {}, fanfare() {},
  awards: [
    {name: 'Test', scope: 'brother', nominationSlide: true, rows: [nominee]},
    {name: 'Test', scope: 'brother', rows: [nominee]},
  ], render() {},
});
vm.runInContext(source.slice(source.indexOf('function goTo(')), context);
context.advance();
assert.equal(context.slide, 1, 'Nomination is a separate slide');
assert.equal(context.revealed, 0);
context.advance();
assert.equal(context.slide, 2, 'Next replaces nominees with the podium');
assert.equal(context.revealed, 0, 'Podium initially conceals winners');
context.advance();
assert.equal(context.revealed, 1);
context.back.click();
assert.equal(context.slide, 1);
assert.equal(context.revealed, 0, 'Back returns to the blind nomination slide');
console.log('Nomination rendering and navigation passed.');
