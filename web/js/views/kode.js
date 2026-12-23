import { $, setBar, toast } from '../ui.js';

export function kodeView(ctx) {
  setBar('mosz map');
  return `<div class="narrow">
    <h1>Masuk dengan kode tim</h1>
    <p class="lead">Kode diberikan oleh admin geotek. Cukup sekali di perangkat ini, setelah itu titik lapangan tersinkron otomatis.</p>
    <label class="field">Kode akses<input id="code" class="mono big" autocomplete="off" autocapitalize="characters" placeholder="GAM-XXXX-XXXX"></label>
    <label class="field">Nama perangkat ini<input id="devname" placeholder="contoh HP Syaban"></label>
    <button class="btn primary" data-act="redeem">Hubungkan</button>
    <p class="msg" id="kode-msg"></p>
    <a class="link" href="#/masuk-admin">Masuk sebagai admin</a>
    <a class="link" href="#/pembaruan">Cek pembaruan aplikasi</a>
  </div>`;
}

export const kodeActions = {
  async redeem(ctx) {
    const msg = $('kode-msg'); msg.textContent = 'Menghubungkan...';
    try {
      const me = await ctx.api.redeem($('code').value, $('devname').value.trim());
      ctx.setMe(me); toast(`Terhubung sebagai ${me.name}`); ctx.go('#/');
    } catch (e) {
      // show the server's reason: the generic text hid setup problems such as anonymous sign-in being off
      const m = e.message || '';
      msg.textContent = e.code === 'offline' ? 'Tidak ada sinyal. Coba lagi saat ada internet.'
        : /signup/i.test(m) ? 'Pendaftaran baru dimatikan di Supabase. Nyalakan lagi Allow new users to sign up (Authentication, Sign In / Providers).'
        : /anonymous/i.test(m) ? 'Login anonim belum dinyalakan di Supabase (Authentication, Sign In / Providers, Allow anonymous sign-ins).'
        : /Kode tidak dikenal|nonaktif/i.test(m) ? 'Kode tidak dikenal atau sudah dinonaktifkan.'
        : `Gagal masuk: ${m}`;
    }
  },
};
