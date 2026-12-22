// Track maths: GPS fixes in, distance / moving time / climb out. Pure, so it runs in node tests and in the app.
import { toUtm50, localPts } from './utm.js';

const MAX_ACC = 30;      // m: worse fixes are ignored
const MIN_MOVE = 3;      // m: closer than this (or acc/2) to the last kept fix is jitter
const MIN_SPEED = 0.5;   // m/s: slower segments count as standing
const MAX_GAP = 30_000;  // ms: a longer gap between kept fixes is a pause
const CLIMB = 3;         // m: altitude hysteresis against GPS noise

export function createTrack(startedAt) {
  return { startedAt, lastSeen: startedAt, pts: [], distance: 0, movingMs: 0, ascent: 0, descent: 0, altRef: null, trend: 0 };
}

export function addFix(s, { t, lat, lon, acc, alt }) {
  if (!(acc <= MAX_ACC)) return false;
  s.lastSeen = Math.max(s.lastSeen, t);
  const { e, n } = toUtm50(lat, lon);
  const last = s.pts[s.pts.length - 1];
  if (last) {
    const [a, b] = localPts([[last.e, last.n], [e, n]]), d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < Math.max(MIN_MOVE, acc / 2)) return false;
    const dt = t - last.t;
    if (dt > 0 && dt <= MAX_GAP && d / (dt / 1000) >= MIN_SPEED) s.movingMs += dt;
    s.distance += d;
  }
  s.pts.push({ e, n, t, alt: Number.isFinite(alt) ? alt : null });
  if (Number.isFinite(alt)) {
    if (s.altRef === null) s.altRef = alt;
    else if (alt - s.altRef >= CLIMB) { s.ascent += alt - s.altRef; s.altRef = alt; s.trend = 1; }
    else if (s.altRef - alt >= CLIMB) { s.descent += s.altRef - alt; s.altRef = alt; s.trend = -1; }
  }
  return true;
}

export function trackStats(s) {
  const last = s.pts[s.pts.length - 1];
  const lastAlt = last?.alt ?? null;
  // count the unfinished climb only when it continues the last confirmed direction, so noise never adds
  const rest = lastAlt === null || s.altRef === null ? 0 : lastAlt - s.altRef;
  return {
    distance: s.distance,
    movingMs: s.movingMs,
    totalMs: s.lastSeen - s.startedAt,
    ascent: s.ascent + (s.trend > 0 && rest > 0 ? rest : 0),
    descent: s.descent + (s.trend < 0 && rest < 0 ? -rest : 0),
    points: s.pts.length,
    lastAlt,
  };
}

// Douglas–Peucker at 1 m, in UTM metres
export function trackLine(s, tol = 1) {
  const p = s.pts.map(({ e, n }) => [e, n]);
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = p[a], [bx, by] = p[b], len = Math.hypot(bx - ax, by - ay) || 1;
    let far = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - p[i][1]) - (ax - p[i][0]) * (by - ay)) / len;
      if (d > far) { far = d; idx = i; }
    }
    if (far > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
