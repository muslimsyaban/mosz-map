import { $, esc, setBar, PITS } from '../ui.js';
import { featureSheets, featureRow, toCsv, toKml, download } from '../export.js';
import { KINDS, instrumentTabHtml, exportInstruments } from './instrumen.js';

const state = { tab: 'titik', pit: '', type: '', from: '', to: '', id: '' };
const isInst = () => Boolean(KINDS[state.tab]);

async function load(ctx) {
  const [types, members] = await Promise.all([ctx.types(), ctx.api.members().catch(() => [])]);
  const names = Object.fromEntries(members.map((m) => [m.id, m.name]));
  const all = await ctx.api.features({ pit: state.pit || undefined, type: state.type || undefined, from: state.from || undefined, to: state.to || undefined });
  const shown = all.filter((f) => types.find((t) => t.code === f.type_code)?.kind === state.tab);
  return { types, names, shown };
}

export async function dataView(ctx) {
  setBar('Data lapangan', ctx.me.role === 'admin' ? '#/admin' : '#/peta', ctx.me.role === 'admin' ? 'Admin' : 'Peta');
  if (isInst()) return instView(ctx);
  const { types, names, shown } = await load(ctx);
  const tab = (k, t) => `<button class="tab${state.tab === k ? ' on' : ''}" data-act="tab" data-tab="${k}" aria-pressed="${state.tab === k}">${t}</button>`;
  const opts = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
  const kindTypes = types.filter((t) => t.kind === state.tab);
  const rows = shown.map((f) => { const r = featureRow(f, types.find((t) => t.code === f.type_code), names);
    return `<tr><th scope="row">${esc(r.Nama)}</th><td>${esc(r.Jenis)}</td><td>${esc(r.Pit)}</td><td class="num">${r['Zona UTM'] ? `${r['Zona UTM']} ` : ''}${r.Easting}</td><td class="num">${r.Northing}</td><td>${esc(r.Tanggal)}</td><td>${esc(r['Dibuat oleh'])}</td><td>${esc(r.Catatan)}</td></tr>`; }).join('');
  return `<div class="wide">
    <div class="head"><div><h1>Data lapangan</h1><p class="lead">Langsung dari server, diperbarui setiap perangkat anggota sinkron.</p></div>
      <div class="btns"><button class="btn" data-act="kml">Unduh KML</button><button class="btn" data-act="csv">Unduh CSV</button><button class="btn primary" data-act="xlsx">Unduh Excel</button></div></div>
    <div class="tabs">${await tabs(ctx)}</div>
    <div class="filters">
      <label>Pit<select id="f-pit" data-change="filter" data-key="pit">${opts([['', 'Semua'], ...PITS.map((p) => [p, p])], state.pit)}</select></label>
      <label>Jenis<select id="f-type" data-change="filter" data-key="type">${opts([['', 'Semua'], ...kindTypes.map((t) => [t.code, t.label])], state.type)}</select></label>
      <label>Dari<input id="f-from" type="date" data-change="filter" data-key="from" value="${state.from}"></label>
      <label>Sampai<input id="f-to" type="date" data-change="filter" data-key="to" value="${state.to}"></label>
      <span class="hint">${shown.length} data</span></div>
    <div class="tbl"><table class="t" style="min-width: 900px"><thead><tr>
      <th scope="col" style="width:10%">Nama</th><th scope="col" style="width:14%">Jenis</th><th scope="col" style="width:8%">Pit</th><th scope="col" style="width:11%" class="num">Easting</th><th scope="col" style="width:11%" class="num">Northing</th><th scope="col" style="width:14%">Tanggal</th><th scope="col" style="width:12%">Dibuat oleh</th><th scope="col" style="width:20%">Catatan</th>
    </tr></thead><tbody id="rows">${rows}</tbody></table>${rows ? '' : '<p class="hint" style="padding:12px">Belum ada data untuk filter ini.</p>'}</div>
  </div>`;
}

const tabBtn = (k, t) => `<button class="tab${state.tab === k ? ' on' : ''}" data-act="tab" data-tab="${k}" aria-pressed="${state.tab === k}">${t}</button>`;
async function tabs(ctx) { // instrument tabs only for members who may see that instrument type
  const seen = new Set((await ctx.types()).map((t) => t.code));
  return [['titik', 'Titik'], ['garis', 'Garis'], ...Object.entries({ gwl: 'GWL', drainhole: 'Drainhole', crack: 'Crack meter' }).filter(([k]) => seen.has(k))].map(([k, t]) => tabBtn(k, t)).join('');
}
async function instView(ctx) {
  const t = await instrumentTabHtml(ctx, state.tab, state);
  const opts = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('');
  return `<div class="wide">
    <div class="head"><div><h1>Data lapangan</h1><p class="lead">${KINDS[state.tab]}: bacaan dari server dan yang belum terkirim di perangkat ini. Unduhan memakai format Excel lama.</p></div>
      <div class="btns"><button class="btn" data-act="csv">Unduh CSV</button><button class="btn primary" data-act="xlsx">Unduh Excel</button></div>
    <div class="tabs">${await tabs(ctx)}</div>
    <div class="filters">
      <label>Pit<select data-change="filter" data-key="pit">${opts([['', 'Semua'], ...PITS.map((p) => [p, p])], state.pit)}</select></label>
      <label>ID<select data-change="filter" data-key="id">${opts([['', 'Semua'], ...t.ids.map((i) => [i, i])], t.pick)}</select></label>
      <label>Dari<input type="date" data-change="filter" data-key="from" value="${state.from}"></label>
      <label>Sampai<input type="date" data-change="filter" data-key="to" value="${state.to}"></label>
      <span class="hint">${t.count} bacaan</span></div>
    ${t.html}</div>`;
}

const fname = (ext) => `Data_lapangan_${state.tab}_${new Date().toISOString().slice(0, 10)}.${ext}`;
export const dataActions = {
  tab(ctx, el) { state.tab = el.dataset.tab; state.type = ''; state.id = ''; ctx.render(); },
  async xlsx(ctx) {
    if (isInst()) return exportInstruments(ctx, state.tab, state, 'xlsx');
    const { types, names, shown } = await load(ctx);
    const wb = XLSX.utils.book_new();
    const sheets = featureSheets(shown, types, names);
    for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name);
    if (!Object.keys(sheets).length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Tidak ada data']]), 'Data');
    download(fname('xlsx'), new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  },
  async csv(ctx) { if (isInst()) return exportInstruments(ctx, state.tab, state, 'csv'); const { types, names, shown } = await load(ctx); download(fname('csv'), toCsv(shown.map((f) => featureRow(f, types.find((t) => t.code === f.type_code), names))), 'text/csv'); },
  async kml(ctx) { const { types, shown } = await load(ctx); download(fname('kml'), toKml(shown, types), 'application/vnd.google-earth.kml+xml'); },
};
export const dataChanges = { filter(ctx, el) { state[el.dataset.key] = el.value; ctx.render(); } };
