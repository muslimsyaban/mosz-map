// Compares this APK's build number with the latest main release on GitHub: once a day for the notice on the map, or when asked.
const API = 'https://api.github.com/repos/muslimsyaban/mosz-map/releases/latest';
const DAY = 86_400_000;
const num = (tag) => Number(String(tag).replace(/^v/, ''));
export const isNewer = (tag, version) => !(num(tag) <= num(version)); // a dev build has no number: any release counts as newer

export async function latestRelease(fetch, storage, now = Date.now()) {
  const r = await fetch(API);
  if (!r.ok) throw new Error(`GitHub menjawab ${r.status}`);
  const rel = await r.json(), apk = rel.assets?.find((a) => a.name === 'mosz-map.apk');
  const found = apk ? { tag: rel.tag_name, url: apk.browser_download_url, size: apk.size, at: rel.published_at, sha256: String(apk.digest || '').replace(/^sha256:/, '') } : null;
  storage.setItem('gp_update', JSON.stringify(found));
  storage.setItem('gp_update_checked', now);
  return found;
}

export async function checkUpdate({ version, fetch, storage, now = Date.now() }) {
  if (!Number.isFinite(num(version))) return null;
  let found = JSON.parse(storage.getItem('gp_update') || 'null');
  if (now - Number(storage.getItem('gp_update_checked') || 0) >= DAY) {
    try { found = await latestRelease(fetch, storage, now); } catch { return null; }
  }
  return found && isNewer(found.tag, version) ? found : null;
}
