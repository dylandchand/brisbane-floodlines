// Download the raw data for the CBD tile into data-raw/cbd/ (gitignored). Run once: node tools/cbd/fetch.mjs
//   ground   Queensland LiDAR, Brisbane 2019 project, 1 m bare-earth DEM, from the State's public elevation
//            image service (raster 70 of DEM_TimeSeries_AllUsers), as raw float32 in two halves; plus the
//            SE Queensland 2014 project (raster 69), used only to fill construction pits dug by 2019
//   osm      OpenStreetMap map data for the box (buildings, roads, parks, water, bridges, trees)
//   floods   Brisbane City Council historic flood extents (2022, 2011, 1974), clipped to the box
import fs from "fs";
import { AREA, bboxLonLat } from "./area.mjs";

const OUT = new URL("../../data-raw/cbd/", import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
const HEAD = { "User-Agent": "flood-a-street-data-fetch/0.1" };

async function get(url, file) {
  const res = await fetch(url, { headers: HEAD });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(new URL(file, OUT), buf);
  console.log(`${file}: ${(buf.length / 1e6).toFixed(2)} MB`);
  return buf;
}

// Ground: 1 m pixels, so 2000 × 2100; the service allows at most 2048 rows, so two halves (north, south).
const IMG = "https://spatial-img.information.qld.gov.au/arcgis/rest/services/Elevation/DEM_TimeSeries_AllUsers/ImageServer/exportImage";
const half = AREA.H / 2;
for (const [year, id] of [[2019, 70], [2014, 69]]) for (const [k, n0] of [["north", AREA.N0 + half], ["south", AREA.N0]]) {
  const q = new URLSearchParams({
    bbox: `${AREA.E0},${n0},${AREA.E0 + AREA.W},${n0 + half}`, bboxSR: 7856, imageSR: 7856,
    size: `${AREA.W},${half}`, format: "bsq", pixelType: "F32", interpolation: "RSP_BilinearInterpolation",
    mosaicRule: JSON.stringify({ mosaicMethod: "esriMosaicLockRaster", lockRasterIds: [id] }), f: "image",
  });
  await get(`${IMG}?${q}`, `dem${year}-${k}.bsq`);
}

// OpenStreetMap: one map call on the main API (the box is well under its limits).
const b = bboxLonLat(30);
await get(`https://api.openstreetmap.org/api/0.6/map?bbox=${b.west},${b.south},${b.east},${b.north}`, "osm.xml");

// Council flood extents, from the ArcGIS feature services behind data.brisbane.qld.gov.au.
const FS = "https://services2.arcgis.com/dEKgZETqwmDAh1rP/arcgis/rest/services";
const FLOODS = {
  2022: "Flood_Awareness_Historic_Brisbane_River_and_Creek_Floods_Feb2022",
  2011: "Flood_Awareness_Historic_Brisbane_River_Floods_Jan2011",
  1974: "Flood_Awareness_Historic_Brisbane_River_Floods_Jan1974",
};
for (const [year, name] of Object.entries(FLOODS)) {
  const q = new URLSearchParams({
    geometry: `${b.west},${b.south},${b.east},${b.north}`, geometryType: "esriGeometryEnvelope", inSR: 4326,
    spatialRel: "esriSpatialRelIntersects", outFields: "*", outSR: 4326, f: "geojson",
  });
  await get(`${FS}/${name}/FeatureServer/0/query?${q}`, `flood-${year}.geojson`);
}
