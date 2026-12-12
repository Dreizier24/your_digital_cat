import test from 'node:test';
import assert from 'node:assert/strict';
import { shortVariants, chooseVariant } from '../src/variants.mjs';
import { topics } from '../src/content.mjs';
test('all five topics have distinct short variants and consecutive repeats are excluded per user', () => {
  for (const [id, , original] of topics) {
    const values = [original, ...shortVariants[id]];
    assert.equal(new Set(values).size, 4);
    const user = {}; let previous;
    for (let i = 0; i < 30; i++) {
      const current = chooseVariant(user, id, values, () => (i % 10) / 10);
      assert.notEqual(current, previous); assert.ok(values.includes(current)); previous = current;
    }
    const restored = JSON.parse(JSON.stringify(user));
    assert.notEqual(chooseVariant(restored, id, values, () => 0), previous);
    const other = {}; chooseVariant(other, id, values, () => 0);
    assert.notEqual(other.lastVariants, user.lastVariants);
  }
});
