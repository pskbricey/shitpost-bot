const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/slack_archiver/presentation.js', 'utf8');
const core = source.slice(source.indexOf('function captionNodes('), source.indexOf('function scoreContext('));
const context = {
  people: new Map([['U1', 'Known Name']]),
  data: {slack_usernames: {U1: 'lower.priority', U2: 'Akash Bhatt'}},
  node: () => ({parts: [], append(text) { this.parts.push(text); }}),
};
vm.createContext(context);
vm.runInContext(core, context);
const text = input => context.captionNodes(input).parts.join('');
assert.equal(text("for those of yall that don't know <@U2>"), "for those of yall that don't know @Akash Bhatt");
assert.equal(text('<@U1> <@U2|Inline Name> <@U3>'), '@Known Name @Inline Name @U3');
context.data = {};
assert.equal(text('<@U2>'), '@U2');
console.log('Mention rendering passed: roster name, inline label, cached Slack username, unknown ID, old exports.');
