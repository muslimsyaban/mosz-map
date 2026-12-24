import { test } from 'node:test';
import assert from 'node:assert/strict';
import { num, numEN } from '../web/js/ui.js';

test('numbers as people type them here', () => {
  assert.deepEqual(['8,25', '8.25', ' 12 ', '577.123,4', '577 123,4', '1.234.567', '−3,5', '', null].map(num), [8.25, 8.25, 12, 577123.4, 577123.4, 1234567, -3.5, null, null]);
  assert.ok(Number.isNaN(num('8 m')) && Number.isNaN(num('1,2,3')));
});

test('coordinates: grouped or not, and a slip of the finger is refused instead of saved', () => {
  assert.deepEqual(numEN('577.123', '129.304'), { e: 577123, n: 129304 });
  assert.deepEqual(numEN('577123,45', '129304.1'), { e: 577123.45, n: 129304.1 });
  for (const [e, n] of [['57712', '129304'], ['5771234', '129304'], ['577123', ''], ['', '129304'], ['577123', 'abc'], ['577123', '-5']]) assert.equal(numEN(e, n), null, `${e} ${n}`);
});
