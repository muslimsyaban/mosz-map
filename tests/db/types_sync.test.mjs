import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, rows } from './pg.mjs';
import { TYPES } from '../../web/js/types.js';

test('web types.js equals the database seed', async () => {
  const db = await freshDb();
  const seed = await rows(db, 'select code, label, kind, category, prefix, sort, fields from feature_type order by sort');
  assert.deepEqual(seed, TYPES);
});
