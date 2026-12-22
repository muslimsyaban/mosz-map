import { $, esc, setBar, toast, PITS } from '../ui.js';
import { fromUtm50 } from '../utm.js';
import { lineStats } from '../export.js';
import { polygonArea } from '../maplayers.js';
import { createTrack, addFix, trackLine } from '../track.js';
import { mountMap, mapCentreEN, liveMap, freshFix, closeSheet } from './peta.js';

let draft = null; // { pts: [[e, n]], walk: track state or null }
const measuring = () => location.hash.includes('ukur'); // same screen, used as a ruler: nothing is saved
const sectioning = () => location.hash.includes('penampang'); // opened from + > Penampang: the ruler with the section button first

const ll = ([e, n]) => { const p = fromUtm50(e, n); return [p.lon, p.lat]; };
const pts = () => (draft.walk ? trackLine(draft.walk) : draft.pts);

function redraw() {
  const p = pts();
  const features = p.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: ll(c) }, properties: {} }));
  if (p.length >= 2) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: (measuring() && p.length >= 3 ? [...p, p[0]] : p).map(ll) }, properties: {} });
  liveMap()?.getSource('draft')?.setData({ type: 'FeatureCollection', features });
  const s = p.length >= 2 ? lineStats(p) : null;
  const area = measuring() && p.length >= 3 ? polygonArea(p) : 0;
  $('line-stats').textContent = `${p.length} titik${s ? ` · ${Math.round(s.length)} m · arah ${s.bearing}°` : ''}${area ? ` · luas ${Math.round(area).toLocaleString('id-ID')} m² (${(area / 10000).toFixed(2).replace('.', ',')} ha)` : ''}${draft.walk ? ' · ikut GPS' : ''}`;
  if ($('btn-finish')) $('btn-finish').disabled = p.length < 2;
  if ($('btn-section')) $('btn-section').disabled = p.length !== 2 || !!draft.walk;
  $('btn-undo').disabled = !p.length || !!draft.walk;
}

export async function garisView(ctx) {
  setBar(sectioning() ? 'Penampang' : measuring() ? 'Ukur' : 'Gambar garis', '#/peta', measuring() ? '‹ Peta' : 'Batal');
  document.body.classList.add('fullmap');
  return `<div class="mapwrap">
    <div id="map"></div>
    <div class="crosshair" aria-hidden="true"></div>
    <div id="gps-chip" class="chip mono" role="status">Mencari GPS...</div>
    <div class="drawbar">
      <p id="line-stats" class="mono" role="status">0 titik</p>
      <div class="btns">
        <button class="btn primary" data-act="vertex">Tambah titik</button>
        <button id="btn-undo" class="btn" data-act="undo">Urungkan</button>
        <button id="btn-walk" class="btn" data-act="walk">Ikut GPS</button>
        ${measuring() ? `<button id="btn-section" class="btn${sectioning() ? ' primary' : ''}" data-act="section" disabled>Penampang</button>` : '<button id="btn-finish" class="btn" data-act="finish">Selesai</button>'}
      </div>
      <p class="hint">${sectioning() ? 'Taruh titik A, geser peta, taruh titik A′, lalu tekan Penampang. ' : ''}Geser peta sampai tanda + tepat di titik, lalu Tambah titik. Atau Ikut GPS sambil berjalan.${measuring() ? ' Luas dihitung dari garis yang ditutup. Penampang: tepat 2 titik, A lalu A′.' : ''}</p>
    </div>
    <div id="sheet" class="sheet" hidden></div>
  </div>`;
}

export async function garisMounted(ctx) {
  draft = { pts: [], walk: null };
  await mountMap($('map'), ctx, { follow: false, onFix: (f) => { if (draft?.walk && addFix(draft.walk, f)) redraw(); } });
  redraw();
}

export const garisActions = {
  section(ctx) { const [a, b] = pts(); ctx.go(`#/penampang?a=${a[0].toFixed(1)},${a[1].toFixed(1)}&b=${b[0].toFixed(1)},${b[1].toFixed(1)}`); },
  vertex() {
    if (draft.walk) return toast('Matikan Ikut GPS dulu');
    const { e, n } = mapCentreEN(); draft.pts.push([e, n]); redraw();
  },
  undo() { draft.pts.pop(); redraw(); },
  walk(ctx, el) {
    if (draft.walk) { draft.pts = trackLine(draft.walk); draft.walk = null; el.classList.remove('on'); return redraw(); }
    draft.walk = createTrack(Date.now());
    for (const [e, n] of draft.pts) draft.walk.pts.push({ e, n, t: Date.now(), alt: null }); // keep what was tapped
    if (freshFix()) addFix(draft.walk, freshFix());
    el.classList.add('on'); redraw();
  },
  async finish(ctx) {
    if (pts().length < 2) return;
    const types = (await ctx.types()).filter((t) => t.kind === 'garis' && t.can_write);
    const pits = ctx.me.pits || PITS;
    const s = $('sheet'); s.hidden = false;
    s.innerHTML = `<div class="sheet-head"><b>Simpan garis</b><button class="btn small" data-act="close">Kembali</button></div>
      <div class="narrow" style="margin-top:12px">
        <label class="field">Jenis<select id="ltype">${types.map((t) => `<option value="${t.code}">${esc(t.label)}</option>`).join('')}</select></label>
        <label class="field">Pit<select id="lpit">${pits.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
        <label class="field">Catatan<textarea id="lnote" rows="2"></textarea></label>
        <button class="btn primary" data-act="save-line">Simpan garis</button>
      </div>`;
  },
  close() { closeSheet(); },
  async 'save-line'(ctx) {
    const coordinates = pts().map(([e, n]) => [Math.round(e * 10) / 10, Math.round(n * 10) / 10]); // 0.1 m: phone GPS is ±3 m, more digits only cost storage
    ctx.outbox.add({ type_code: $('ltype').value, pit: $('lpit').value, geom: { type: 'LineString', coordinates }, attrs: {}, note: $('lnote').value.trim() });
    draft = null;
    await ctx.sync();
    ctx.back('#/peta');
  },
};
