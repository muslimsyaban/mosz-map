import { $, esc, setBar, toast, PITS, fmtTime } from '../ui.js';
import { toUtm50, toUtm, fromUtm, fromUtm50, zoneOf, zoneName } from '../utm.js';
import { watchPosition } from '../gps.js';

const READONLY = ['tamu', 'kantor'];

function fieldInput(f) {
  const id = `f-${f.key}`;
  if (f.type === 'choice') return `<label class="field">${esc(f.label)}<select id="${id}" data-attr="${f.key}"><option value=""></option>${f.options.map((o) => `<option>${esc(o)}</option>`).join('')}</select></label>`;
  return `<label class="field">${esc(f.label)}${f.unit ? ` (${esc(f.unit)})` : ''}<input id="${id}" data-attr="${f.key}" ${f.type === 'number' ? 'inputmode="decimal"' : ''}></label>`;
}

export async function catatView(ctx) {
  setBar('Catat titik', '#/peta', '‹ Peta');
  if (READONLY.includes(ctx.me.role)) return '<div class="narrow"><p class="lead">Akun ini hanya untuk melihat data.</p><a class="btn" href="#/data">Buka data</a></div>';
  const types = (await ctx.types()).filter((t) => t.kind === 'titik' && t.can_write);
  const pits = ctx.me.pits || PITS;
  return `<div class="narrow">
    <h1>Catat titik</h1>
    <label class="field">Jenis<select id="type" data-change="type">${types.map((t) => `<option value="${t.code}">${esc(t.label)}</option>`).join('')}</select></label>
    <label class="field">Pit<select id="pit">${pits.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label>
    <div class="row2">
      <label class="field"><span>Easting <small class="zone">50N</small></span><input id="e" inputmode="decimal" class="mono"></label>
      <label class="field"><span>Northing <small class="zone">50N</small></span><input id="n" inputmode="decimal" class="mono"></label>
    </div>
    <button class="btn" data-act="gps">Ambil lokasi</button>
    <p class="msg" id="gps-msg"></p>
    <div id="fields"></div>
    <label class="field">Catatan<textarea id="note" rows="3"></textarea></label>
    <p class="hint">Foto disimpan di HP saja dan dikirim manual bila perlu.</p>
    <button class="btn primary" data-act="save">Simpan titik</button>
  </div>`;
}

// the form shows and takes the zone the position lies in; the server always gets 50N metres
let zone = { zone: 50, south: false };
function fillEN(e, n) {
  const p = fromUtm50(e, n); zone = zoneOf(p.lat, p.lon);
  const u = zoneName(zone) === '50N' ? { e, n } : toUtm(p.lat, p.lon, zone);
  $('e').value = u.e.toFixed(1); $('n').value = u.n.toFixed(1);
  document.querySelectorAll('.zone').forEach((el) => { el.textContent = zoneName(zone); });
}

export async function catatMounted(ctx) {
  zone = { zone: 50, south: false };
  const sel = $('type'); if (!sel) return;
  const q = new URLSearchParams(location.hash.split('?')[1] || ''); // from the map: GPS or map centre
  if (q.get('e') && q.get('n')) fillEN(Number(q.get('e')), Number(q.get('n')));
  const draw = async () => { const t = (await ctx.types()).find((x) => x.code === sel.value); $('fields').innerHTML = (t?.fields || []).map(fieldInput).join(''); };
  sel.addEventListener('change', draw); await draw();
}

export const catatActions = {
  gps() {
    const msg = $('gps-msg'); msg.textContent = 'Mencari GPS...';
    let done = false, stop = () => {}, timer = null; // declared first: the error callback can fire before watchPosition returns
    const finish = (text) => { if (done) return; done = true; stop(); clearTimeout(timer); msg.textContent = text; };
    stop = watchPosition((f) => {
      const u = toUtm50(f.lat, f.lon);
      fillEN(u.e, u.n);
      finish(`Akurasi GPS ±${Math.round(f.acc)} m`);
    }, (err) => { if (err?.code !== 3) finish('GPS tidak tersedia, isi E dan N manual'); });
    if (done) stop(); // failed synchronously: stop() was not assigned yet inside finish
    else timer = setTimeout(() => finish('GPS tidak tersedia, isi E dan N manual'), 30000);
  },
  async save(ctx) {
    let e = Number($('e').value.replace(',', '.')), n = Number($('n').value.replace(',', '.'));
    if (!$('e').value || !$('n').value || !Number.isFinite(e) || !Number.isFinite(n)) return toast('Isi Easting dan Northing');
    if (zoneName(zone) !== '50N') { const p = fromUtm(e, n, zone), u = toUtm50(p.lat, p.lon); e = Math.round(u.e * 100) / 100; n = Math.round(u.n * 100) / 100; }
    const attrs = {};
    document.querySelectorAll('[data-attr]').forEach((el) => { if (el.value !== '') attrs[el.dataset.attr] = el.inputMode === 'decimal' ? Number(el.value.replace(',', '.')) : el.value; });
    ctx.outbox.add({ type_code: $('type').value, pit: $('pit').value, geom: { type: 'Point', coordinates: [e, n] }, attrs, note: $('note').value.trim() });
    await ctx.sync();
    if (location.hash.includes('?')) ctx.back('#/peta'); // opened from the map or a track: return there
    else ctx.go('#/titik');
  },
};

export async function titikView(ctx) {
  setBar('Titik saya', '#/peta', '‹ Peta');
  const types = await ctx.types();
  const label = (c) => types.find((t) => t.code === c)?.label || c;
  const pending = ctx.outbox.pending();
  const denied = ctx.outbox.denied();
  let sent = [];
  try { sent = (await ctx.featureCache.all()).filter((f) => f.created_by === ctx.me.member_id && !pending.some((p) => p.id === f.id)); } catch { /* offline: show queue only */ }
  const item = (f, status) => `<li><div><b>${esc(f.name || 'Baru')}</b> ${esc(label(f.type_code))}, ${esc(f.pit || '')}<br><small>${fmtTime(f.updated_at)}${f.note ? `, ${esc(f.note)}` : ''}</small></div><span class="tag ${status === 'Terkirim' ? 'ok' : status === 'Ditolak' ? 'bad' : 'warn'}">${status}</span>${status === 'Terkirim' ? `<button class="btn small danger" data-act="del" data-id="${f.id}" aria-label="Hapus ${esc(f.name)}">Hapus</button>` : ''}</li>`;
  ctx.lastSent = sent;
  return `<div class="narrow">
    <h1>Titik saya</h1>
    <div class="btns"><a class="btn primary" href="#/catat">Catat titik baru</a><button class="btn" data-act="flush">Kirim sekarang</button></div>
    ${denied.length ? `<p class="hint">${denied.length} titik ditolak server karena tidak ada izin. Isinya tetap tersimpan di sini, salin bila perlu.</p>` : ''}<ul id="list" class="list">${denied.map((f) => item(f, 'Ditolak')).join('')}${pending.map((f) => item(f, 'Belum terkirim')).join('')}${sent.slice().reverse().map((f) => item(f, 'Terkirim')).join('') || (pending.length ? '' : '<li class="empty">Belum ada titik</li>')}</ul>
  </div>`;
}

export const titikActions = {
  async flush(ctx) { await ctx.sync(true); ctx.render(); },
  async del(ctx, el) {
    const f = ctx.lastSent?.find((x) => x.id === el.dataset.id); if (!f || !confirm(`Hapus ${f.name}? Admin masih bisa memulihkannya.`)) return;
    ctx.outbox.add({ ...f, deleted: true }); await ctx.sync(true); ctx.render();
  },
};
