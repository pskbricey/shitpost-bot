// Exercise the actual chart renderer and its tooltip events without dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
class Element {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.listeners = {}; this.style = {}; }
  append(...children) { this.children.push(...children); }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(event, listener) { this.listeners[event] = listener; }
  getBoundingClientRect() { return { left:0, top:0, width:320, height:400 }; }
  get offsetWidth() { return 200; }
  get offsetHeight() { return 40; }
}
const context = {
  document: { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) },
  data: { pledge_classes: [
    {pledge_class:'old balls', messages:1, omegaluls:10, charlies:0},
    {pledge_class:'Fall 2025', messages:3, omegaluls:0, charlies:2},
  ] },
  score: String,
};
vm.createContext(context);
vm.runInContext(source.slice(source.indexOf('function node('), source.indexOf('function name(')) +
  source.slice(source.indexOf('function pledgeCharts('), source.indexOf('function leaderboards(')) +
  '\nglobalThis.renderCharts = pledgeCharts;', context);
const section = context.renderCharts();
const cards = section.children[2].children;
assert.equal(cards.length, 3);
for (const card of cards) {
  const svg = card.children.find(child => child.tag === 'svg');
  const tooltip = card.children.find(child => child.attributes.role === 'tooltip');
  assert.equal(tooltip.hidden, true);
  for (const slice of svg.children) {
    const text = slice.attributes['aria-label'];
    assert.match(text, /old balls|Fall 2025/);
    assert.match(text, /%/);
    slice.listeners.pointerenter({clientX:80, clientY:100});
    assert.equal(tooltip.hidden, false);
    assert.equal(tooltip.textContent, text);
    slice.listeners.pointerleave();
    assert.equal(tooltip.hidden, true);
    slice.listeners.focus();
    assert.equal(tooltip.hidden, false);
    slice.listeners.keydown({key:'Escape'});
    assert.equal(tooltip.hidden, true);
  }
}
assert.equal(cards[1].children.find(child => child.tag === 'svg').children[0].tag, 'circle');
console.log('Pledge charts render all three metrics; hover, focus, dismissal, and 100% slices pass.');
