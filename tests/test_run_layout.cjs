// Exercise the packing physics without a browser, including media resizing.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
const core = source.slice(source.indexOf('function packedCloud('), source.indexOf('function worstRunSlide('));

for (const [width, cardWidth] of [[1000, 310], [620, 295], [320, 308]]) {
  let resize;
  const cards = [180, 260, 210, 240, 170, 290].map(height => ({
    offsetWidth: cardWidth, offsetHeight: height, style: {},
    getBoundingClientRect() { return {width: this.offsetWidth, height: this.offsetHeight}; },
  }));
  const context = {
    node: () => ({clientWidth: width, children: [], style: {},
      setAttribute() {}, append(...items) { this.children.push(...items); }}),
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe() {} disconnect() {}
    },
    matchMedia: () => ({matches: true}), cancelAnimationFrame() {}, cloudCleanups: [],
  };
  vm.createContext(context);
  vm.runInContext(core + '\nglobalThis.pack = packedCloud;', context);
  const cloud = context.pack(cards, false, 'run-cloud', 'Run', true);
  function verify() {
    resize();
    const boxes = cards.map(card => {
      const [x, y] = card.style.transform.match(/-?[\d.]+/g).map(Number);
      assert.ok(x >= -0.1 && x + card.offsetWidth <= width + 0.1);
      assert.ok(y >= -0.1 && y + card.offsetHeight <= parseFloat(cloud.style.height) + 0.1);
      return {x, y, w: card.offsetWidth, h: card.offsetHeight};
    });
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x ||
          a.y + a.h <= b.y || b.y + b.h <= a.y, 'Posts must not overlap');
        // Later posts are either to the right in the same shelf or below it.
        assert.ok(b.x > a.x || b.y >= a.y + a.h, 'Chronological reading order');
      }
    }
  }
  verify();
  cards[1].offsetHeight += 110;
  verify();
}
console.log('Run packing passed: chronological order, no overlap, media resizing, desktop/tablet/mobile widths.');
