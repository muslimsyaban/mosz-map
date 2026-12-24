import { $, esc, setBar, fmtTime } from '../ui.js';
import { VERSION } from '../version.js';
import { latestRelease, isNewer } from '../update.js';
import { recorder } from '../gps.js';

const updater = () => (window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.Updater : null);
const APK = 'https://github.com/muslimsyaban/mosz-map/releases/latest/download/mosz-map.apk';
let found = null, busy = false;

export function pembaruanView(ctx) {
  setBar('Pembaruan', ctx.me ? '' : '#/kode');
  if (!updater()) return `<div class="narrow"><h1>Pembaruan</h1>
    <p class="lead">Versi web selalu yang terbaru setiap kali halaman dimuat ulang.</p>
    <button class="btn primary" data-act="up-reload">Muat ulang</button>
    <p class="hint">Untuk HP atau tablet Android: <a class="link" href="${APK}">unduh aplikasi</a>.</p></div>`;
  return `<div class="narrow"><h1>Pembaruan</h1>
    <p class="lead">Versi terpasang: <b>${esc(VERSION)}</b></p>
    <p id="up-state" role="status">Mengecek versi terbaru...</p>
    <button class="btn primary" id="up-go" data-act="up-go" hidden>Perbarui sekarang</button>
    <div id="up-bar" class="progress" hidden><span></span></div>
    <p class="msg" id="up-msg" role="status"></p>
    <button class="btn" data-act="up-check">Cek lagi</button>
    <p class="hint">Titik, track, peta, dan bacaan di HP ini tetap ada setelah diperbarui.</p></div>`;
}

export async function pembaruanMounted() {
  if (!updater() || !$('up-state')) return;
  $('up-state').textContent = 'Mengecek versi terbaru...';
  try { found = await latestRelease(window.fetch.bind(window), localStorage); } catch { found = null; }
  const s = $('up-state'); if (!s) return; // left the page
  if (!found) { s.textContent = 'Tidak bisa mengecek versi terbaru. Cek sinyal, lalu coba lagi.'; $('up-go').hidden = true; return; }
  const newer = isNewer(found.tag, VERSION);
  s.textContent = newer ? `Tersedia ${found.tag}, ${(found.size / 1e6).toFixed(1).replace('.', ',')} MB, dibuat ${fmtTime(found.at)}` : 'Aplikasi ini sudah versi terbaru.';
  $('up-go').hidden = !newer;
}

const WHY = {
  NET: 'Unduhan terputus. Cek sinyal, lalu coba lagi.',
  BAD_FILE: 'File unduhan rusak, jadi tidak dipasang. Coba lagi.',
  NOT_ALLOWED: 'Android belum mengizinkan mosz map memasang aplikasi. Tekan Perbarui sekarang lagi, lalu nyalakan izinnya.',
};
export const pembaruanActions = {
  'up-reload'() { location.reload(); },
  'up-check'() { if (!busy) pembaruanMounted(); },
  async 'up-go'() {
    if (busy || !found) return;
    const say = (t) => { const m = $('up-msg'); if (m) m.textContent = t; };
    if ((await recorder.status()).running) { say('Track sedang direkam. Selesaikan dan simpan dulu, karena aplikasi ditutup saat diperbarui.'); return; }
    busy = true; $('up-go').disabled = true; $('up-bar').hidden = false; say('Mengunduh...');
    const l = await updater().addListener('progress', ({ done, total }) => {
      const b = $('up-bar'); if (!b || !(total > 0)) return;
      b.firstElementChild.style.width = `${(100 * done) / total}%`; say(`Mengunduh ${Math.round((100 * done) / total)}%`);
    });
    try {
      await updater().download({ url: found.url, sha256: found.sha256 });
      say('Selesai diunduh. Tekan Instal atau Update di layar Android.');
      await updater().install();
    } catch (e) { say(WHY[e.code] || `Gagal memperbarui: ${e.message}`); }
    l?.remove?.(); busy = false;
    if ($('up-go')) { $('up-go').disabled = false; $('up-bar').hidden = true; }
  },
};
