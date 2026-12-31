import test from 'node:test';
import assert from 'node:assert/strict';
import { credentials } from '../desktop/installers/common.mjs';

test('signing is skipped without credentials and refuses a partial set', () => {
  assert.equal(credentials(['A', 'B'], {}), null);
  assert.throws(() => credentials(['A', 'B'], { A: 'x' }), /Missing: B/);
  assert.deepEqual(credentials(['A', 'B'], { A: 'x', B: 'y' }), { A: 'x', B: 'y' });
});
