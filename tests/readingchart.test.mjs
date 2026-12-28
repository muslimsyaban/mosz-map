import test from 'node:test';
import assert from 'node:assert/strict';
import { fit } from '../web/js/readingchart.js';

test('the trend follows real days, not the number of readings; two readings are no trend', () => {
  const t = fit([{ date: '2026-12-01', v: 1 }, { date: '2026-12-02', v: 1.5 }, { date: '2026-12-11', v: 6 }]); // half a cm a day, with a gap of nine days
  assert.ok(Math.abs(t.perDay - 0.5) < 1e-9 && Math.abs(t.from - 1) < 1e-9 && Math.abs(t.to - 6) < 1e-9, JSON.stringify(t));
  assert.equal(fit([{ date: '2026-12-01', v: 1 }, { date: '2026-12-02', v: 2 }]), null);
});
