const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
const navigation = source.slice(source.indexOf('function goTo('));
const document = {activeElement: null, listeners: {},
  addEventListener(type, handler) { this.listeners[type] = handler; }};
function control(tag) {
  return {value: '', children: [], listeners: {},
    addEventListener(type, handler) { this.listeners[type] = handler; },
    append(child) { this.children.push(child); }, add(child) { this.append(child); },
    get childElementCount() { return this.children.length; },
    focus() { document.activeElement = this; },
    closest(selector) { return selector.split(',').includes(tag) ? this : null; },
    click() { this.listeners.click(); },
  };
}
const stage = control('main'), jump = control('select');
const renders = [];
const context = {document, stage, jump, next: control('button'), back: control('button'),
  mode: control('button'), announcement: {}, window: {scrollTo() {}},
  node: tag => control(tag), Option: function(label, value) { this.label = label; this.value = value; },
  slide: 0, revealed: 0, exploring: false, statsTab: '',
  awards: [
    {name: 'First', scope: 'brother', rows: [{rank: 1, name: 'A'}]},
    {name: 'Middle', scope: 'message', rows: [3, 2, 1].map(rank => ({rank, name: `Post ${rank}`}))},
    {name: 'Last', scope: 'brother', rows: [{rank: 1, name: 'B'}]},
  ],
  ranksFor: award => [...new Set(award.rows.map(row => row.rank))].sort((a, b) => b - a),
  name: row => row.name, syncSound() {}, fanfare() {},
  render(rank) { renders.push(rank); },
};
vm.createContext(context);
vm.runInContext(navigation, context);
assert.deepEqual(jump.children.map(option => option.value), ["0", 1, 2, 3],
  "Jump menu follows show order across award scopes");
jump.focus();
jump.value = '2';
jump.listeners.change();
assert.equal(document.activeElement, stage, 'Choosing a slide returns keyboard focus to the stage');
assert.equal(context.slide, 2);
assert.equal(context.revealed, 0);
function key(key, code = key) {
  document.listeners.keydown({key, code, target: document.activeElement, preventDefault() {}});
}
for (const rank of [3, 2, 1]) {
  key('ArrowRight');
  assert.equal(context.slide, 2, 'Each key reveals a place before moving to another slide');
  assert.equal(renders.at(-1), rank, 'Reveal animation receives the correct rank');
}
key('ArrowRight');
assert.equal(context.slide, 3);
assert.equal(context.revealed, 0);
key(' ', 'Space');
assert.equal(renders.at(-1), 1);
console.log('Show navigation passed: jump to middle, restore focus, animate 3/2/1, advance, reveal single winner.');
