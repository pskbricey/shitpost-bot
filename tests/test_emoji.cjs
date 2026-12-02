const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  // The same browser-native module is used by Vite and the static presentation.
  const source = fs.readFileSync(path.join(__dirname, '../src/slack_archiver/emoji.js'), 'utf8');
  const { emojiText } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  assert.equal(emojiText('hamburger'), '🍔');
  assert.equal(emojiText('yum'), '😋');
  assert.equal(emojiText('drooling_face'), '🤤');
  assert.equal(emojiText('+1'), emojiText('thumbsup'));
  assert.equal(emojiText('laughing'), emojiText('satisfied'));
  assert.equal(emojiText('skin-tone-3'), '🏼');
  assert.equal(emojiText('omegalul'), ':omegalul:');
  assert.equal(emojiText('constructor'), ':constructor:');
  assert.equal(emojiText('unknown_custom_emoji'), ':unknown_custom_emoji:');
  console.log('Shared emoji mapping tests passed');
})();
