// "Versi baru tersedia": compares this APK's build number with the latest main release on GitHub, once a day.
const API = 'https://api.github.com/repos/muslimsyaban/mosz-map/releases/latest';
const DAY = 86_400_000;
const num = (tag) => Number(String(tag).replace(/^v/, ''));

export async function checkUpdate({ version, fetch, storage, now = Date.now() }) {
  if (!Number.isFinite(num(version))) return null;
  let found = JSON.parse(storage.getItem('gp_update') || 'null');
  if (now - Number(storage.getItem('gp_update_checked') || 0) >= DAY) {
    try {
      const r = await fetch(API);
      if (!r.ok) return null;
      const rel = await r.json();
      const apk = rel.assets?.find((a) => a.name === 'mosz-map.apk');
      found = apk ? { tag: rel.tag_name, url: apk.browser_download_url } : null;
      storage.setItem('gp_update', JSON.stringify(found));
      storage.setItem('gp_update_checked', now);
    } catch { return null; }
  }
  return found && num(found.tag) > num(version) ? found : null;
}
