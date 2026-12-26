import { $, esc, setBar, toast } from '../ui.js';
import { isIphone, onHomeScreen } from '../offline.js';

export function kodeView(ctx) {
  setBar('mosz map'); document.body.classList.add('bare'); const safari = isIphone() && !onHomeScreen(); // signing in here does not count for the app on the Home Screen
  return `<div class="cover"><div class="cover-map" aria-hidden="true"></div>
  <div class="cover-in">
    <h1>mosz map</h1>
    <p class="lead">Peta lapangan tim geoteknik</p>
    ${safari ? '<p><a class="link" href="#/pembaruan">Pasang di iPhone dulu</a></p>' : ''}
    ${ctx.notice ? `<p class="note bad" role="alert">${esc(ctx.notice)}</p>` : ''}
    <label class="field">Username atau kode<input id="code" class="big" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="go" data-enter="redeem"></label>
    <label class="field">Password (kalau ada)<input id="codepw" type="password" autocomplete="current-password" enterkeyhint="go" data-enter="redeem"></label>
    <label class="field">Nama perangkat ini<input id="devname" placeholder="contoh HP Syaban" enterkeyhint="go" data-enter="redeem"></label>
    <button class="btn primary big-btn" data-act="redeem">Masuk</button>
    <p class="msg bad" id="kode-msg" role="alert"></p>
    <p class="hint">Username atau kode diberikan admin geotek. Cukup sekali di perangkat ini.</p>
    <div class="links"><a class="link" href="#/masuk-admin">Masuk sebagai admin</a><a class="link" href="#/pembaruan">Pembaruan aplikasi</a></div>
  </div></div>`;
}

let busy = false;
export const kodeActions = {
  async redeem(ctx) {
    const msg = $('kode-msg'), code = $('code').value.trim(); if (busy) return;
    if (!code) { msg.textContent = 'Isi username atau kode dulu.'; return $('code').focus(); }
    busy = true; msg.textContent = 'Menghubungkan...';
    try {
      const me = await ctx.api.redeem(code, $('devname').value.trim(), $('codepw').value);
      ctx.setMe(me); await ctx.types(); // everything the form needs, now that there is signal
      toast(`Masuk sebagai ${me.name}`); ctx.go('#/'); ctx.sync();
    } catch (e) {
      // show the server's reason: the generic text hid setup problems such as anonymous sign-in being off
      const m = e.message || '';
      msg.textContent = e.code === 'offline' ? 'Tidak ada sinyal. Masuk pertama kali perlu internet; setelah itu aplikasi bisa dibuka tanpa sinyal.'
        : /signup/i.test(m) ? 'Pendaftaran baru dimatikan di Supabase. Nyalakan lagi Allow new users to sign up (Authentication, Sign In / Providers).'
        : /anonymous/i.test(m) ? 'Login anonim belum dinyalakan di Supabase (Authentication, Sign In / Providers, Allow anonymous sign-ins).'
        : /password/i.test(m) ? m
        : /Kode tidak dikenal|nonaktif|tidak aktif/i.test(m) ? 'Username atau kode tidak dikenal, atau sudah dinonaktifkan.'
        : `Gagal masuk: ${m}`;
    } finally { busy = false; }
  },
};
