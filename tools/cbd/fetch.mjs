// Download the raw data for the CBD tile into data-raw/cbd/ (gitignored). Run once: node tools/cbd/fetch.mjs
//   ground   Queensland LiDAR, Brisbane 2019 project, 1 m bare-earth DEM, from the State's public elevation
//            image service (raster 70 of DEM_TimeSeries_AllUsers), as raw float32 in two halves; plus the
//            SE Queensland 2014 project (raster 69), used only to fill construction pits dug by 2019
//   osm      OpenStreetMap map data for the box (buildings, roads, parks, water, bridges, trees)
//   floods   Brisbane City Council historic flood extents (2022, 2011, 1974), clipped to the box
//   drains   Brisbane City Council stormwater network: pipes, gullies, manholes, junctions and outlets
//            (end structures), in the tile's own grid (EPSG:7856), with 50 m to spare around it
//   parking  Brisbane City Council kerbside pavement markings (Parking_Line_locations: no-stopping lines, loading
//            zones, bus bays, parking bay corners), in EPSG:7856 with 50 m to spare; drawn only (streets.mjs); and
//            the parking signs (Parking_Sign_locations: restriction type, direction), drawn only (footpath.mjs)
//   bikeracks Brisbane City Council bicycle racks (Bicycle_Rack_locations), in EPSG:7856; drawn only (kit.mjs)
//   streetscape Brisbane City Council City Plan 2014 streetscape hierarchy overlay (Streetscape_hierarchy: each
//            street's class, which sets its footpath treatment), polylines in EPSG:7856; drawn only (landcover.mjs)
//   shops    what the shop signs come from beside OSM (shops.mjs), into shops/: Brisbane City Council's Food Safety Permits
//            (food businesses by address; their phone numbers and ratings are left out), and the State's address points
//            for the box (with 50 m to spare), which place a street address on the ground
//   heritage Brisbane City Council City Plan heritage and character overlays (State and local heritage places,
//            commercial character and pre-1911 buildings): lot polygons, for building facades only
//   wikidata the year each building OSM links to Wikidata was built (inception or opening), for facades only
//   wikifacts what Wikidata says of those buildings (floors, material, style, architect, height, image), facades only
//   gauge    river level records at the City for the three floods: Feb 2022 and Jan 2011 from Seqwater's
//            gauge 143838A "Brisbane R at Brisbane City" (Bureau of Meteorology Water Data Online, m AHD); Jan 1974
//            from the Port Office tide gauge 046006B (Maritime Safety Queensland, hourly, m above LAT)
//   weather  the weather over each flood, drawn only (weather.mjs): Brisbane Airport's observations (METARs every
//            half hour, and 3-hourly synops for 1974) from NOAA NCEI's Integrated Surface Database (global hourly),
//            and daily rainfall to 9 am at Brisbane (040913) and Brisbane Regional Office (040214) from NCEI's
//            GHCN-Daily, both from the Bureau of Meteorology's own records. The Bureau's Climate Data Online
//            refuses automated requests, so it isn't used here.
//   backdrop the land round the tile, out 12 km each way from its middle, drawn at eye level only (backdrop.mjs): the
//            State's QldDem (its latest LiDAR, SRTM and bathymetry) at 20 m; the State's latest aerial imagery at 8 m;
//            and BBBike's OpenStreetMap extract for Brisbane (land use, water, buildings), about 110 MB
// Name parts to fetch only those (node tools/cbd/fetch.mjs drains); with none, everything is fetched.
import fs from "fs";
import { AREA, BACK, bboxLonLat } from "./area.mjs";

const OUT = new URL("../../data-raw/cbd/", import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
const HEAD = { "User-Agent": "brisbane-floodlines-data-fetch/0.1" };

async function get(url, file) {
  const res = await fetch(url, { headers: HEAD });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(new URL(file, OUT), buf);
  console.log(`${file}: ${(buf.length / 1e6).toFixed(2)} MB`);
  return buf;
}

const ADDRESS_FIELDS = "property_name,unit_type,unit_number,unit_suffix,floor_type,floor_number,floor_suffix,street_number,street_name,street_type,street_full,locality,geocode_type,address,address_status,address_pid,lotplan,objectid";
const want = process.argv.slice(2), part = k => !want.length || want.includes(k);

// Ground: 1 m pixels, so 2000 × 2100; the service allows at most 2048 rows, so two halves (north, south).
const IMG = "https://spatial-img.information.qld.gov.au/arcgis/rest/services/Elevation/DEM_TimeSeries_AllUsers/ImageServer/exportImage";
const half = AREA.H / 2;
if (part("ground")) for (const [year, id] of [[2019, 70], [2014, 69]]) for (const [k, n0] of [["north", AREA.N0 + half], ["south", AREA.N0]]) {
  const q = new URLSearchParams({
    bbox: `${AREA.E0},${n0},${AREA.E0 + AREA.W},${n0 + half}`, bboxSR: 7856, imageSR: 7856,
    size: `${AREA.W},${half}`, format: "bsq", pixelType: "F32", interpolation: "RSP_BilinearInterpolation",
    mosaicRule: JSON.stringify({ mosaicMethod: "esriMosaicLockRaster", lockRasterIds: [id] }), f: "image",
  });
  await get(`${IMG}?${q}`, `dem${year}-${k}.bsq`);
}

// Aerial photo: the State's 2022 Brisbane CBD capture (10 cm, orthorectified), at 25 cm in 500 m squares
// (2000 × 2000 px, under the service's 4096 × 2048 cap), JPEG. Baked into the page's texture by photo.mjs.
// Licence: CC BY-NC 4.0, © State of Queensland (QSpatial "Queensland Imagery Latest State Program" service).
const PHOTO = "https://spatial-img.information.qld.gov.au/arcgis/rest/services/Basemaps/LatestStateProgram_AllUsers/ImageServer/exportImage";
const PHOTO_SQ = 500, PHOTO_PX = 2000;
if (part("photo")) {
  fs.mkdirSync(new URL("photo/", OUT), { recursive: true });
  for (let r = 0; r * PHOTO_SQ < AREA.H; r++) for (let c = 0; c * PHOTO_SQ < AREA.W; c++) {
    const e0 = AREA.E0 + c * PHOTO_SQ, n1 = AREA.N0 + AREA.H - r * PHOTO_SQ;
    const q = new URLSearchParams({
      bbox: `${e0},${n1 - PHOTO_SQ},${e0 + PHOTO_SQ},${n1}`, bboxSR: 7856, imageSR: 7856,
      size: `${PHOTO_PX},${PHOTO_PX}`, format: "jpg", compressionQuality: 92, interpolation: "RSP_BilinearInterpolation",
      mosaicRule: JSON.stringify({ mosaicMethod: "esriMosaicLockRaster", lockRasterIds: [5680, 5672] }), f: "image",
    });
    await get(`${PHOTO}?${q}`, `photo/r${r}c${c}.jpg`);
  }
}

// OpenStreetMap: one map call on the main API (the box is well under its limits).
const b = bboxLonLat(30);
if (part("osm")) await get(`https://api.openstreetmap.org/api/0.6/map?bbox=${b.west},${b.south},${b.east},${b.north}`, "osm.xml");

// Council flood extents, from the ArcGIS feature services behind data.brisbane.qld.gov.au.
const FS = "https://services2.arcgis.com/dEKgZETqwmDAh1rP/arcgis/rest/services";
const FLOODS = {
  2022: "Flood_Awareness_Historic_Brisbane_River_and_Creek_Floods_Feb2022",
  2011: "Flood_Awareness_Historic_Brisbane_River_Floods_Jan2011",
  1974: "Flood_Awareness_Historic_Brisbane_River_Floods_Jan1974",
};
if (part("floods")) for (const [year, name] of Object.entries(FLOODS)) {
  const q = new URLSearchParams({
    geometry: `${b.west},${b.south},${b.east},${b.north}`, geometryType: "esriGeometryEnvelope", inSR: 4326,
    spatialRel: "esriSpatialRelIntersects", outFields: "*", outSR: 4326, f: "geojson",
  });
  await get(`${FS}/${name}/FeatureServer/0/query?${q}`, `flood-${year}.geojson`);
}

// Council stormwater network, one layer at a time, paged (the services return at most 2000 features a call).
const DRAINS = { pipes: "Pipe", gullies: "Gully", manholes: "Manhole", junctions: "Junction", outlets: "End_Structure" };
const PAD = 50;
if (part("drains")) for (const [file, layer] of Object.entries(DRAINS)) {
  const features = [];
  for (let offset = 0; ; offset += 2000) {
    const q = new URLSearchParams({
      geometry: JSON.stringify({ xmin: AREA.E0 - PAD, ymin: AREA.N0 - PAD, xmax: AREA.E0 + AREA.W + PAD, ymax: AREA.N0 + AREA.H + PAD }),
      geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, spatialRel: "esriSpatialRelIntersects",
      outFields: "*", orderByFields: "OBJECTID", resultOffset: offset, resultRecordCount: 2000, f: "geojson",
    });
    const url = `${FS}/Stormwater_${layer}_Existing/FeatureServer/0/query?${q}`, res = await fetch(url, { headers: HEAD });
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    const page = await res.json();
    if (page.error) throw new Error(`${layer}: ${JSON.stringify(page.error)}`);
    features.push(...page.features);
    if (page.features.length < 2000) break;
  }
  fs.writeFileSync(new URL(`drains-${file}.geojson`, OUT), JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`drains-${file}.geojson: ${features.length} features`);
}

// Council's kerbside pavement markings, paged like the drains.
if (part("parking")) {
  const features = [];
  for (let offset = 0; ; offset += 2000) {
    const q = new URLSearchParams({
      geometry: JSON.stringify({ xmin: AREA.E0 - PAD, ymin: AREA.N0 - PAD, xmax: AREA.E0 + AREA.W + PAD, ymax: AREA.N0 + AREA.H + PAD }),
      geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, spatialRel: "esriSpatialRelIntersects",
      outFields: "PAVEMENTMARKINGSUBTYPE,MARKINGCOLOUR,ASSETLIFECYCLE,STREET", orderByFields: "OBJECTID", resultOffset: offset, resultRecordCount: 2000, f: "geojson",
    });
    const url = `${FS}/Parking_Line_locations/FeatureServer/0/query?${q}`, res = await fetch(url, { headers: HEAD });
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    const page = await res.json();
    if (page.error) throw new Error(`parking: ${JSON.stringify(page.error)}`);
    features.push(...page.features);
    if (page.features.length < 2000) break;
  }
  fs.writeFileSync(new URL("parking-lines.geojson", OUT), JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`parking-lines.geojson: ${features.length} features`);
}
// Council's parking signs (points), paged the same way: the restriction, which way along the kerb the sign's
// arrow points, and whether a plate carries several signs.
if (part("parking") || part("signs")) {
  const features = [];
  for (let offset = 0; ; offset += 2000) {
    const q = new URLSearchParams({
      geometry: JSON.stringify({ xmin: AREA.E0 - PAD, ymin: AREA.N0 - PAD, xmax: AREA.E0 + AREA.W + PAD, ymax: AREA.N0 + AREA.H + PAD }),
      geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, spatialRel: "esriSpatialRelIntersects",
      outFields: "ASSETID,STREET,PARKINGRESTRICTIONTYPE,SIGNCATEGORY,ASSETLIFECYCLE,SIGNDIRECTION,SIGNTEMPORARY,RELATEDSIGNS,MULTISIGNSEGMENT,PARKINGRESTRICTIONCODE",
      orderByFields: "OBJECTID", resultOffset: offset, resultRecordCount: 2000, f: "geojson",
    });
    const url = `${FS}/Parking_Sign_locations/FeatureServer/0/query?${q}`, res = await fetch(url, { headers: HEAD });
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    const page = await res.json();
    if (page.error) throw new Error(`parking signs: ${JSON.stringify(page.error)}`);
    features.push(...page.features);
    if (page.features.length < 2000) break;
  }
  fs.writeFileSync(new URL("parking-signs.geojson", OUT), JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`parking-signs.geojson: ${features.length} features`);
}

// Council's bicycle racks (points), for the footpath kit (kit.mjs).
if (part("bikeracks")) {
  const q = new URLSearchParams({
    geometry: JSON.stringify({ xmin: AREA.E0 - PAD, ymin: AREA.N0 - PAD, xmax: AREA.E0 + AREA.W + PAD, ymax: AREA.N0 + AREA.H + PAD }),
    geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, spatialRel: "esriSpatialRelIntersects",
    outFields: "*", resultRecordCount: 2000, f: "geojson",
  });
  const url = `${FS}/Bicycle_Rack_locations/FeatureServer/0/query?${q}`, res = await fetch(url, { headers: HEAD });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const page = await res.json();
  if (page.error) throw new Error(`bike racks: ${JSON.stringify(page.error)}`);
  fs.writeFileSync(new URL("bike-racks.geojson", OUT), JSON.stringify(page));
  console.log(`bike-racks.geojson: ${page.features.length} features`);
}

// Council's streetscape hierarchy (City Plan 2014 overlay): street centrelines with their class (CAT_DESC), for the
// footpath paving (landcover.mjs).
if (part("shops")) {
  fs.mkdirSync(new URL("shops/", OUT), { recursive: true });
  const save = (file, rows) => { fs.writeFileSync(new URL("shops/" + file, OUT), JSON.stringify(rows)); console.log(`shops/${file}: ${rows.length}`); };
  const cols = "business_name,business_address,business_address_line_1,business_address_line_2,business_address_suburb,permit_name";
  const res = await fetch(`https://data.brisbane.qld.gov.au/api/explore/v2.1/catalog/datasets/food-safety-permits/exports/json?select=${cols}`, { headers: HEAD });
  if (!res.ok) throw new Error(`${res.status} for the food permits`);
  save("food-permits.json", await res.json());
  const rows = [], box = [AREA.E0 - 50, AREA.N0 - 50, AREA.E0 + AREA.W + 50, AREA.N0 + AREA.H + 50].join(",");
  for (let at = 0; ; at = rows.length) {
    const q = new URLSearchParams({ where: "1=1", geometry: box, geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, outFields: ADDRESS_FIELDS, orderByFields: "objectid", resultOffset: at, resultRecordCount: 4000, f: "json" });
    const j = await (await fetch(`https://spatial-gis.information.qld.gov.au/arcgis/rest/services/PlanningCadastre/LandParcelPropertyFramework/MapServer/0/query?${q}`, { headers: HEAD })).json();
    if (j.error) throw new Error(JSON.stringify(j.error));
    for (const f of j.features) rows.push({ ...f.attributes, E: f.geometry.x, N: f.geometry.y });
    if (!j.exceededTransferLimit) break;
  }
  save("addresses.json", rows);
}

if (part("streetscape")) {
  const q = new URLSearchParams({
    geometry: JSON.stringify({ xmin: AREA.E0 - PAD, ymin: AREA.N0 - PAD, xmax: AREA.E0 + AREA.W + PAD, ymax: AREA.N0 + AREA.H + PAD }),
    geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, spatialRel: "esriSpatialRelIntersects",
    outFields: "CAT_DESC,OVL_CAT,OVL2_DESC,OVL2_CAT,DESCRIPTION", resultRecordCount: 2000, f: "geojson",
  });
  const url = `${FS}/City_Plan_2014_Streetscape_hierarchy_overlay_Streetscape_hierarchy/FeatureServer/0/query?${q}`, res = await fetch(url, { headers: HEAD });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  const page = await res.json();
  if (page.error) throw new Error(`streetscape: ${JSON.stringify(page.error)}`);
  fs.writeFileSync(new URL("streetscape.geojson", OUT), JSON.stringify(page));
  console.log(`streetscape.geojson: ${page.features.length} features`);
}

// Council's City Plan 2014 heritage and character overlays: lot polygons of State and local heritage places, commercial
// character buildings and pre-1911 buildings, in EPSG:7856. build.mjs marks the buildings that stand on them, for
// their facades only (src/world/city.js). Each feature carries `layer`.
const HERITAGE = { state: "Heritage_overlay_State_heritage_area", local: "Hertiage_overlay_Local_heritage_area",
  character: "Commercial_character_building_overlay", pre1911: "Pre1911_building_overlay" };
if (part("heritage")) {
  const features = [];
  for (const [layer, name] of Object.entries(HERITAGE)) for (let offset = 0; ; offset += 2000) {
    const q = new URLSearchParams({
      geometry: JSON.stringify({ xmin: AREA.E0 - PAD, ymin: AREA.N0 - PAD, xmax: AREA.E0 + AREA.W + PAD, ymax: AREA.N0 + AREA.H + PAD }),
      geometryType: "esriGeometryEnvelope", inSR: 7856, outSR: 7856, spatialRel: "esriSpatialRelIntersects",
      outFields: "OBJECTID,OVL2_DESC", orderByFields: "OBJECTID", resultOffset: offset, resultRecordCount: 2000, f: "geojson",
    });
    const url = `${FS}/${name}/FeatureServer/0/query?${q}`, res = await fetch(url, { headers: HEAD });
    if (!res.ok) throw new Error(`${res.status} for ${url}`);
    const page = await res.json();
    if (page.error) throw new Error(`heritage ${layer}: ${JSON.stringify(page.error)}`);
    for (const f of page.features) f.properties.layer = layer;
    features.push(...page.features);
    if (page.features.length < 2000) break;
  }
  fs.writeFileSync(new URL("heritage.geojson", OUT), JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`heritage.geojson: ${features.length} features`);
}

// When the buildings OSM links to Wikidata were built: the earliest year of inception (P571), else of official
// opening (P1619), by item, into wikidata.json. Needs osm.xml. CC0.
if (part("wikidata")) {
  const { readOsm } = await import("./osm.mjs");
  const osm = readOsm(new URL("osm.xml", OUT)), ids = new Set();
  for (const w of [...osm.ways.values(), ...osm.rels]) if ((w.tags.building || w.tags["building:part"]) && /^Q\d+$/.test(w.tags.wikidata || "")) ids.add(w.tags.wikidata);
  const years = {}, list = [...ids];
  for (let k = 0; k < list.length; k += 50) {
    const q = new URLSearchParams({ action: "wbgetentities", ids: list.slice(k, k + 50).join("|"), props: "claims", format: "json" });
    const res = await fetch(`https://www.wikidata.org/w/api.php?${q}`, { headers: HEAD });
    if (!res.ok) throw new Error(`${res.status} from Wikidata`);
    for (const [id, e] of Object.entries((await res.json()).entities || {})) for (const p of ["P571", "P1619"]) {
      const ys = (e.claims?.[p] || []).map(c => c.mainsnak?.datavalue?.value?.time).filter(Boolean).map(t => parseInt(t.slice(1, 5))).filter(y => y >= 1800);
      if (ys.length) { years[id] = Math.min(...ys); break; }
    }
  }
  fs.writeFileSync(new URL("wikidata.json", OUT), JSON.stringify(years));
  console.log(`wikidata.json: ${Object.keys(years).length} of ${list.length} items with a year`);
}

// What Wikidata says of each building OSM links to it, for its facade only (build.mjs `facts`): floors above
// ground (P1101), what it is made of (P186), architectural style (P149), architect (P84), height (P2048), and the
// Commons image (P18), with the English labels of the items they name, into wikidata-facts.json. Needs osm.xml. CC0.
if (part("wikifacts")) {
  const { readOsm } = await import("./osm.mjs");
  const osm = readOsm(new URL("osm.xml", OUT)), ids = new Set();
  for (const w of [...osm.ways.values(), ...osm.rels]) if ((w.tags.building || w.tags["building:part"]) && /^Q\d+$/.test(w.tags.wikidata || "")) ids.add(w.tags.wikidata);
  const get50 = async (list, props) => {
    const out = {};
    for (let k = 0; k < list.length; k += 50) {
      const q = new URLSearchParams({ action: "wbgetentities", ids: list.slice(k, k + 50).join("|"), props, languages: "en", format: "json" });
      const res = await fetch(`https://www.wikidata.org/w/api.php?${q}`, { headers: HEAD });
      if (!res.ok) throw new Error(`${res.status} from Wikidata`);
      Object.assign(out, (await res.json()).entities || {});
    }
    return out;
  };
  const ents = await get50([...ids], "claims|labels"), facts = {}, refs = new Set();
  const vals = (e, p) => (e.claims?.[p] || []).filter(c => c.rank !== "deprecated").map(c => c.mainsnak?.datavalue?.value).filter(v => v != null);
  for (const [id, e] of Object.entries(ents)) {
    const f = { label: e.labels?.en?.value };
    const floors = vals(e, "P1101").map(v => +v.amount).filter(v => v > 0);
    if (floors.length) f.floors = Math.max(...floors);
    const h = vals(e, "P2048").filter(v => /Q11573$/.test(v.unit)).map(v => +v.amount);   // in metres
    if (h.length) f.height = Math.max(...h);
    for (const [p, k] of [["P186", "material"], ["P149", "style"], ["P84", "architect"]]) {
      const q = vals(e, p).map(v => v.id).filter(Boolean);
      if (q.length) { f[k] = q; q.forEach(x => refs.add(x)); }
    }
    const img = vals(e, "P18");
    if (img.length) f.image = img[0];
    facts[id] = f;
  }
  const labels = await get50([...refs], "labels");
  for (const f of Object.values(facts)) for (const k of ["material", "style", "architect"]) if (f[k]) f[k] = f[k].map(q => labels[q]?.labels?.en?.value || q);
  fs.writeFileSync(new URL("wikidata-facts.json", OUT), JSON.stringify(facts, null, 1));
  const n = k => Object.values(facts).filter(f => f[k]).length;
  console.log(`wikidata-facts.json: ${Object.keys(facts).length} items; floors ${n("floors")}, material ${n("material")}, style ${n("style")}, architect ${n("architect")}, height ${n("height")}, image ${n("image")}`);
}

// River level records at the City gauge (see gauge.mjs for how they are turned into m AHD).
const KIWIS = "http://www.bom.gov.au/waterdata/services?service=kisters&type=QueryServices&format=json&request=getTimeseriesValues&returnfields=Timestamp,Value,Quality%20Code";
const LEVEL = 382020010;   // 143838A, Water Course Level, CombinedProv.Merged.AsStored.1
if (part("gauge")) {
  fs.mkdirSync(new URL("gauge/", OUT), { recursive: true });
  for (const [year, from, to] of [[2011, "2011-01-08", "2011-01-20"], [2022, "2022-02-24", "2022-03-06"]])
    await get(`${KIWIS}&ts_id=${LEVEL}&from=${from}T00:00:00%2B10:00&to=${to}T00:00:00%2B10:00`, `gauge/bc-${year}.json`);
  await get("https://www.data.qld.gov.au/dataset/5e98e38b-c45c-479b-88c2-26e51fc04b9a/resource/57d26334-8b4c-45fa-a35f-5e0aa109ad50/download/r046006b_port-office-brisbane-river_1974_60min.csv", "gauge/po-1974.csv");
}
// Council's river gauges up and down the reach, for the river's slope through each flood (gauge.mjs REACH).
// The BoM moved the service to https; the http address answers with a redirect.
if (part("gauge") || part("reach")) {
  const { REACH } = await import("./gauge.mjs");
  fs.mkdirSync(new URL("gauge/reach/", OUT), { recursive: true });
  const K = KIWIS.replace("http://", "https://");
  for (const [year, { from, to, up, down }] of Object.entries(REACH)) for (const g of [up, down])
    await get(`${K}&ts_id=${g.ts}&from=${from}T00:00:00%2B10:00&to=${to}T00:00:00%2B10:00`, `gauge/reach/${g.station}-${year}.json`);
}

// The weather over each flood (weather.mjs turns it into public/data/cbd/weather.json). The same windows as the
// gauge records, a day wider. Station 94578099999 is Brisbane Airport (YBBN); ASN00040913 Brisbane (city, from
// 1999), ASN00040214 Brisbane Regional Office (city, to 1986), ASN00040842 Brisbane Aero.
const NCEI = "https://www.ncei.noaa.gov/access/services/data/v1";
const WEATHER = { 1974: ["1974-01-23", "1974-02-01"], 2011: ["2011-01-07", "2011-01-21"], 2022: ["2022-02-23", "2022-03-07"] };
if (part("weather")) {
  fs.mkdirSync(new URL("weather/", OUT), { recursive: true });
  const ISD = "REM,GA1,GA2,GA3,GA4,GF1,AA1,AA2,MW1,MW2,MW3,AW1,VIS,WND";
  for (const [year, [from, to]] of Object.entries(WEATHER)) {
    await get(`${NCEI}?dataset=global-hourly&stations=94578099999&startDate=${from}T00:00:00&endDate=${to}T23:59:59&dataTypes=${ISD}&format=csv`, `weather/isd-ybbn-${year}.csv`);
    await get(`${NCEI}?dataset=daily-summaries&stations=ASN00040913,ASN00040214,ASN00040842&startDate=${from}&endDate=${to}&dataTypes=PRCP&format=csv`, `weather/ghcn-${year}.csv`);
  }
}

// The backdrop beyond the tile (backdrop.mjs). Ground: the State's QldDem, the latest public LiDAR DEM where there is one,
// else SRTM, with bathymetry under the river (CC BY 4.0), at 20 m (1200 × 1200, one call). Colour: the State's latest
// aerial imagery basemap at 8 m (3000 × 3000, two halves under the 2048-row cap; CC BY-NC 4.0 like the CBD photo). And
// BBBike's weekly OpenStreetMap extract for Brisbane (ODbL), since the main API's map call is limited to small boxes
// and the Overpass servers were refusing work (17 Dec 2026).
if (part("backdrop")) {
  fs.mkdirSync(new URL("backdrop/", OUT), { recursive: true });
  const S2 = 2 * BACK.HALF, E1 = BACK.E0 + S2, N1 = BACK.N0 + S2;
  const q = new URLSearchParams({
    bbox: `${BACK.E0},${BACK.N0},${E1},${N1}`, bboxSR: 7856, imageSR: 7856, size: "1200,1200",
    format: "bsq", pixelType: "F32", interpolation: "RSP_BilinearInterpolation", f: "image",
  });
  await get(`https://spatial-img.information.qld.gov.au/arcgis/rest/services/Elevation/QldDem/ImageServer/exportImage?${q}`, "backdrop/qlddem-20m.bsq");
  for (const [k, n0] of [["north", BACK.N0 + S2 / 2], ["south", BACK.N0]]) {
    const p = new URLSearchParams({
      bbox: `${BACK.E0},${n0},${E1},${n0 + S2 / 2}`, bboxSR: 7856, imageSR: 7856, size: "3000,1500",
      format: "jpg", compressionQuality: 90, interpolation: "RSP_BilinearInterpolation", f: "image",
    });
    await get(`${PHOTO}?${p}`, `backdrop/photo-8m-${k}.jpg`);
  }
  // Near the tile the 8 m colour reads as a smear from mid heights: a ring 600 m wide round it at 2 m.
  const R = 600, e0 = AREA.E0 - R, n0 = AREA.N0 - R, w = AREA.W + 2 * R, h = AREA.H + 2 * R;
  const pn = new URLSearchParams({
    bbox: `${e0},${n0},${e0 + w},${n0 + h}`, bboxSR: 7856, imageSR: 7856, size: `${w / 2},${h / 2}`,
    format: "jpg", compressionQuality: 90, interpolation: "RSP_BilinearInterpolation", f: "image",
  });
  await get(`${PHOTO}?${pn}`, "backdrop/photo-2m-near.jpg");
  await get("https://download.bbbike.org/osm/bbbike/Brisbane/Brisbane.osm.gz", "backdrop/Brisbane.osm.gz");
}
