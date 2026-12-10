// Where the sun is in Brisbane's sky at a moment: altitude and azimuth from the usual low-precision solar
// formulas (mean anomaly, equation of centre, ecliptic longitude, sidereal time; good to a fraction of a
// degree, plenty for lighting a scene). No DOM, no three.js.
const RAD = Math.PI / 180, OBLIQUITY = 23.4397 * RAD;
export const BRISBANE = { lat: -27.4698, lon: 153.0251 };

// ms: UTC milliseconds. Returns { alt, az } in radians, az measured from south toward west.
export function sunPosition(ms, { lat, lon } = BRISBANE) {
  const d = ms / 86400000 - 10957.5;                       // days since 2000-01-01 12:00 UTC (J2000)
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  const dec = Math.asin(Math.sin(L) * Math.sin(OBLIQUITY));
  const ra = Math.atan2(Math.sin(L) * Math.cos(OBLIQUITY), Math.cos(L));
  const H = RAD * (280.16 + 360.9856235 * d) + RAD * lon - ra;
  const phi = RAD * lat;
  return {
    alt: Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H)),
    az: Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)),
  };
}

// The direction toward the sun in the scene's frame (x east, y up, z south), as [x, y, z].
export function sunDirection(ms) {
  const { alt, az } = sunPosition(ms);
  return [-Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt)];
}
