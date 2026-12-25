import { $, setBar, toast, ask, READONLY } from '../ui.js';
import { fromUtm50 } from '../utm.js';
import { lineStats } from '../export.js';
import { polygonArea } from '../maplayers.js';
import { createTrack, addFix, trackLine } from '../track.js';
import { icon } from '../icons.js';
import { mountMap, mapHtml, mapCentreEN, liveMap, freshFix } from './mapview.js';

const DRAFT = 'gp_draft_line'; // the line being drawn stays on the phone until it is saved: a call or a flat battery does not lose it
let ruler = null; // the points of the section just looked at: still there on the way back
let draft = null; // { pts: [[e, n]], walk: track state or null }
const measuring = () => location.hash.includes('ukur'); // same screen, used as a ruler: nothing is saved
const sectioning = () => location.hash.includes('penampang'); // opened from + > Penampang: the ruler with the section button first

const outlining = () => location.hash.includes('type=batas'); // an area outline: closed, with its size
const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const pts = () => (draft.walk ? trackLine(draft.walk) : draft.pts);
const keep = () => { if (!measuring()) { try { localStorage.setItem(DRAFT, JSON.stringify(pts().map(([e, n]) => [Math.round(e * 10) / 10, Math.round(n * 10) / 10]))); } catch { /* phone full: still on screen */ } } }; // 0.1 m: phone GPS is ±3 m, more digits only cost storage

function redraw() {
  const p = pts(), closed = (measuring() && !sectioning()) || outlining(); keep(); // a section line stays open, however many points
  const name = (i) => (!i ? 'A' : i === p.length - 1 ? 'A′' : i); // as on the section's chart
  const features = p.map((c, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: ll(c) }, properties: sectioning() ? { lbl: `lbl:${name(i)}` } : {} }));
  const side = (cs, close) => features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: cs.map(ll) }, properties: { close } });
  if (p.length >= 2) side(p, false);
  if (closed && p.length >= 3) side([p[p.length - 1], p[0]], true); // only closes the area: drawn thin, a section does not follow it
  liveMap()?.getSource('draft')?.setData({ type: 'FeatureCollection', features });
  if (!$('line-stats')) return;
  const s = p.length >= 2 ? lineStats(p) : null, area = closed && p.length >= 3 ? polygonArea(p) : 0;
  const cells = [['Titik', `${p.length}${draft.walk ? ' (GPS)' : ''}`], ['Panjang', s ? `${Math.round(s.length)} m` : '–'], ['Arah', s ? `${s.bearing}°` : '–'], ...(closed ? [['Luas', area ? `${Math.round(area).toLocaleString('id-ID')} m²` : '–'], ['Hektare', area ? (area / 10000).toFixed(2).replace('.', ',') : '–']] : [])];
  $('line-stats').innerHTML = cells.map(([l, v]) => `<div><dt>${l}</dt><dd>${v}</dd></div>`).join('');
  if ($('btn-finish')) $('btn-finish').disabled = p.length < (outlining() ? 3 : 2);
  if ($('btn-section')) $('btn-section').disabled = p.length < 2 || !!draft.walk;
  $('btn-undo').disabled = !p.length || !!draft.walk;
}

export async function garisView(ctx) {
  const name = sectioning() ? 'Penampang' : measuring() ? 'Ukur' : outlining() ? 'Batas area' : 'Gambar garis';
  const no = !measuring() && READONLY.includes(ctx.me.role); setBar(name, '#/peta', !no);
  if (no) return '<div class="narrow"><p class="lead">Akun ini hanya untuk melihat data.</p></div>';
  document.body.classList.add('fullmap');
  const main = sectioning() ? ' primary' : '';
  return `<div class="mapwrap">${mapHtml('', '#/peta')}
    <div class="deck">
      <p class="hint"><b>${name}.</b> ${sectioning() ? 'Taruh titik A, geser peta, taruh titik berikutnya. Boleh belok, titiknya bebas. Lalu tekan Penampang.' : measuring() ? 'Geser peta sampai tanda + tepat, lalu Tambah titik. Luas mulai 3 titik. Penampang mengikuti urutan titiknya.' : outlining() ? 'Kelilingi areanya: geser peta, Tambah titik di tiap sudut. Titik terakhir tersambung sendiri ke titik pertama.' : 'Geser peta sampai tanda + tepat, lalu Tambah titik. Atau Ikut GPS sambil berjalan.'}</p>
      <dl class="cells" id="line-stats" role="status"></dl>
      <div class="btns">
        <button type="button" class="btn${sectioning() ? '' : ' primary'}" data-act="vertex">Tambah titik</button>
        <button type="button" id="btn-undo" class="btn" data-act="undo">Urungkan</button>
        <button type="button" id="btn-walk" class="btn" data-act="walk" aria-pressed="false">Ikut GPS</button>
        ${measuring() ? `<button type="button" id="btn-section" class="btn${main}" data-act="section" disabled>${icon('section', 20)}Penampang</button>` : '<button type="button" id="btn-finish" class="btn" data-act="finish">Selesai</button>'}
      </div>
    </div>
  </div>`;
}

export async function garisMounted(ctx) {
  if (!$('line-stats')) return;
  let old = []; if (!measuring()) try { old = JSON.parse(localStorage.getItem(DRAFT)) || []; } catch { /* nothing kept */ }
  if (measuring() && ruler) old = ruler; ruler = null;
  draft = { pts: old, walk: null };
  redraw();
  await mountMap($('map'), ctx, { follow: false, onFix: (f) => { if (draft?.walk && addFix(draft.walk, f)) redraw(); } });
  redraw();
  if (old.length > 1 && !ctx.cameBack && location.hash.includes('type=') && await ask('Lanjutkan garis yang belum disimpan?', { text: `Ada garis dengan ${old.length} titik dari sebelumnya.`, ok: 'Lanjutkan', no: 'Mulai baru' }) === null && draft) { draft.pts = []; redraw(); }
}

export const garisActions = {
  section(ctx) { ruler = pts(); ctx.go(`#/penampang?p=${ruler.map((c) => c.map((v) => v.toFixed(1)).join(',')).join('_')}`); },
  vertex() {
    if (draft.walk) return toast('Matikan Ikut GPS dulu');
    const { e, n } = mapCentreEN(); draft.pts.push([e, n]); redraw();
  },
  undo() { draft.pts.pop(); redraw(); },
  walk(ctx, el) {
    el.classList.toggle('on', !draft.walk); el.setAttribute('aria-pressed', String(!draft.walk));
    if (draft.walk) { draft.pts = trackLine(draft.walk); draft.walk = null; return redraw(); }
    draft.walk = createTrack(Date.now());
    for (const [e, n] of draft.pts) draft.walk.pts.push({ e, n, t: Date.now(), alt: null }); // keep what was tapped
    if (freshFix()) addFix(draft.walk, freshFix());
    redraw();
  },
  finish(ctx) {
    if (pts().length < 2) return;
    keep();
    const type = new URLSearchParams(location.hash.split('?')[1] || '').get('type');
    ctx.go(`#/catat?garis${type ? `&type=${type}` : ''}`); // the same form as a point: type, name, pit, what was measured
  },
};
