// Rock mass at a map point. The station lives in the rock mass app's own session (its code is served unchanged at
// rockmass/), tied to the point by station.pointId; a copy without photos rides in the point's attrs.rockmass.
import { fromUtm50 } from './utm.js';

// the point's station in this phone's rock mass session: found, brought back from the server copy, or made new
export function stationForPoint(session, f, addStation) {
  let st = session.stations.find((s) => s.pointId === f.id);
  if (st) return st;
  if (f.attrs?.rockmass) {
    st = { ...f.attrs.rockmass, photos: [], pointId: f.id }; // photos never left the phone they were taken on
    session.stations.push(st);
  } else {
    st = addStation(session, { pit: f.pit || null });
    const [e, n] = f.geom.coordinates, p = fromUtm50(e, n);
    Object.assign(st, { lat: p.lat, lon: p.lon, pointId: f.id });
  }
  if (f.name && !session.stations.some((s) => s !== st && s.id === f.name)) st.id = f.name;
  return st;
}

export const syncedCopy = ({ photos, ...rest }) => rest;
export const changed = (st, f) => JSON.stringify(syncedCopy(st)) !== JSON.stringify(f.attrs?.rockmass ?? null);
