// Rock mass for a map point (#/rm?id=<feature id>): the rock mass app, unchanged, full screen in a frame.
// Its station is tied to the point; on the way out a copy without photos goes to the server with the point.
import { $, setBar } from '../ui.js';
import { stationForPoint, syncedCopy, changed } from '../rockmasslink.js';

const RM = '../../rockmass/js/';
let open = null; // { ctx, f, entry }

// from this phone when it is here (weak signal would keep the page waiting), otherwise from the server
const findPoint = async (ctx, id) => ctx.feature(id) || (await ctx.featureCache.all()).find((x) => x.id === id) || null;

export function rockmassView() {
  setBar('Rock mass', '#/peta');
  return `<div class="rm-wrap"><p class="msg" id="rm-msg" role="status"></p><iframe id="rm-frame" title="Rock mass"></iframe></div>`;
}
// the top bar's back arrow leaves through closeRockmass, so the station is sent first
document.getElementById('back')?.addEventListener('click', (e) => {
  if (open && location.hash.startsWith('#/rm?')) { e.preventDefault(); closeRockmass(); }
});

export async function rockmassMounted(ctx) {
  document.body.classList.add('fullmap');
  const id = new URLSearchParams(location.hash.split('?')[1] || '').get('id');
  const f = id && await findPoint(ctx, id).catch(() => null);
  if (!f) { $('rm-msg').textContent = 'Titik tidak ditemukan di HP ini.'; return; }
  const [store, model] = await Promise.all([import(`${RM}store.js`), import(`${RM}model.js`)]);
  const session = (await store.loadSession()) || model.newSession();
  const st = stationForPoint(session, f, model.addStation);
  session.rev = Date.now();
  await store.saveSession(session);
  if (!$('rm-frame')) return; // the user left meanwhile
  open = { ctx, f, entry: `#/st/${encodeURIComponent(st.id)}` };
  setBar(`Rock mass ${f.name || st.id}`, '#/peta');
  const fr = $('rm-frame'); fr.src = `rockmass/index.html${open.entry}`;
  fr.onload = () => { const d = fr.contentDocument; d.documentElement.style.touchAction = 'pan-x pan-y'; d.addEventListener('gesturestart', (e) => e.preventDefault()); }; // as in our own pages: an enlarged page cannot be made small again on the map
}

// Back: inside the rock mass pages first (to the station), then out to the map
export function rockmassBack() {
  const w = $('rm-frame')?.contentWindow;
  if (!open || !w) return false;
  if (w.location.hash && w.location.hash !== open.entry) { w.location.hash = open.entry; return true; }
  closeRockmass();
  return true;
}

async function closeRockmass() {
  const o = open; open = null;
  if (!o) return;
  await new Promise((r) => setTimeout(r, 450)); // the rock mass app saves 300 ms after the last edit
  try {
    const store = await import(`${RM}store.js`);
    const st = (await store.loadSession())?.stations.find((s) => s.pointId === o.f.id);
    if (st && changed(st, o.f) && !['tamu', 'kantor'].includes(o.ctx.me?.role)) {
      o.ctx.outbox.add({ ...o.f, attrs: { ...o.f.attrs, rockmass: syncedCopy(st) } });
      o.ctx.sync(); // queued: sent now, or when there is signal
    }
  } finally { o.ctx.back('#/peta'); }
}

export const rockmassActions = {};
