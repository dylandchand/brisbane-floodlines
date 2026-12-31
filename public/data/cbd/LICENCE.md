# Brisbane CBD tile: data licences

The files in this folder are built by the scripts in `tools/cbd/` from open sources. Each source must be credited
wherever the data is shown or shared. Every file below is under exactly one licence. The site's code is MIT (the
repository's `LICENSE`); that grant doesn't cover these files.

## Sources

| Source | Licence |
|---|---|
| © OpenStreetMap contributors: buildings, heights, names, addresses, roads, bridges, paths, parks, trees, fences, street furniture, the river's course; for the land beyond the tile through BBBike's extract for Brisbane (download.bbbike.org) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| State of Queensland: Queensland LiDAR Data, Brisbane 2019 Project (1 m DEM and classified point cloud), with the SE Queensland 2014 Project filling construction pits | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| State of Queensland: QldDem, the Queensland Digital Elevation Model (its latest public LiDAR DEMs, with SRTM and bathymetry; © State of Queensland; © Commonwealth of Australia (Geoscience Australia, the Australian Hydrographic Office); © www.deepreef.org) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| State of Queensland: Queensland Digital Orthophoto Image Data, Brisbane CBD 2022 (10 cm, SISP), and the Queensland Imagery Latest State Program public basemap (it includes Planet Labs material) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): non-commercial use only. The State applies it to its imagery services while it reviews their licensing |
| Brisbane City Council open data: Flood Awareness, Historic, Brisbane River (and Creek) Floods, Feb 2022, Jan 2011, Jan 1974; Stormwater Pipe, Gully, Manhole, Junction and End Structure (Existing); Parking Line and Sign locations; Bicycle Rack locations; Food Safety Permits (names and addresses of food businesses); City Plan 2014 overlays: Heritage (State and Local heritage areas), Commercial character building, Pre-1911 building, Streetscape hierarchy | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| State of Queensland: address points (Queensland's Land Parcel and Property Framework) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Seqwater, through the Bureau of Meteorology's Water Data Online: Brisbane River at Brisbane City (143838A), 2022 and 2011 | [CC BY 3.0 AU](https://creativecommons.org/licenses/by/3.0/au/) |
| Maritime Safety Queensland: Brisbane Port Office tide gauge (046006B), 1974 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Commonwealth of Australia, Bureau of Meteorology: observations at Brisbane Airport and daily rainfall at Brisbane (040913) and Brisbane Regional Office (040214), through NOAA NCEI's Integrated Surface Database and GHCN-Daily | © Bureau of Meteorology; non-US data in NCEI's archives is shared under WMO Resolution 40: no commercial redistribution |
| Wikidata: years, floors and materials of buildings OpenStreetMap links to it | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

## Licence by file

**ODbL 1.0** (they contain data derived from OpenStreetMap; the scripts in `tools/cbd/` are the means of
reproducing them from the sources). The other sources in them are credited as listed:

| File | What it holds | Also from |
|---|---|---|
| `grid.bin` | Ground heights, cell kinds (road, park, building from OSM), Council's flood extents | State LiDAR; Council floods |
| `buildings.json` | Building outlines, heights, names, uses, doors, facade facts, and the shops on their fronts (`sn`) | State LiDAR (heights, glass share, storeys); Council heritage overlays and food permits; State address points; Wikidata |
| `features.json`, `places.json`, `addresses.json` | Roads, bridges, trees, crossings; place and street names; addresses | |
| `streets.webp` | The street layout: kerbs and footpaths at 1 m | |
| `kerbmarks.json` | Kerbside markings laid along the OSM kerbs | Council parking lines |
| `footpath.json` | Awnings, bus stops, benches, signals, signs, plazas, tree pits | State LiDAR (awnings); Council parking signs |
| `rails.json` | Railway tracks on the ground | |
| `edges.json`, `doors.json`, `kerbside.json`, `kit.json` | Fences, walls, steps; door canopies and street numbers; crossovers and cycle lanes; footpath kit | State LiDAR; Council bicycle racks (`kit.json`) |
| `evenground.bin` | How far the drawn roads and footpaths stand off the model's ground | State LiDAR; the model's recorded floods |
| `roadsides.json` | Retaining walls, barriers and guard rails beside roads, worked out from the ground's shape (not surveyed) | State LiDAR; the model's recorded floods |
| `pits.json` | Drain inlets and covers, moved onto the OSM kerbs | Council stormwater network |
| `decks.json`, `roofshapes.bin`, `roofplant.json`, `roofrelief.webp`, `roofrelief-2m.webp` | Bridge deck heights, and the roads and tracks that go on along a deck past the end of their bridge; roof shapes; roof plant; the roofs' relief (normals, occlusion, heights) | State LiDAR point cloud |
| `southbank.json` | South Bank's Arbour, promenade, beach, ponds, woods and paths | State LiDAR (the river wall) |
| `meta.json` | The tile, the river's centreline and distances | State LiDAR; the river study's bridge distances |
| `backdrop.bin` | Ground, river and buildings beyond the tile | QldDem |
| `replay-*.bin`, `spots.bin`, `ranges.bin`, `milestones.json` | The model's recorded floods over `grid.bin`, and what is read from them (OSM names in `milestones.json`) | Council floods; the gauge records in `gauge.json` |

**CC BY 4.0**: `drains.json` (Council's stormwater network, with levels filled from the State's LiDAR).

**CC BY 3.0 AU and CC BY 4.0**: `gauge.json` (Seqwater's City gauge record for 2022 and 2011, CC BY 3.0 AU;
Maritime Safety Queensland's Port Office record for 1974, CC BY 4.0).

**© Bureau of Meteorology, WMO Resolution 40 (no commercial redistribution)**: `weather.json`.

**CC BY-NC 4.0, non-commercial use only** (read from the State's photo or imagery; © State of Queensland):

| File | What it holds |
|---|---|
| `photo.webp`, `photo-low.webp` | The 2022 photo as a ground texture, tones lifted |
| `roofphoto.webp`, `roofphoto-low.webp`, `roofphoto-2m.webp` | Each drawn roof cut from the photo |
| `survey.json` | Tree crowns and roof colours read off the photo (crown heights from the State's LiDAR) |
| `wallcolours.json` | Wall colours read off the photo, by index in `buildings.json` |
| `lagoon.json` | Streets Beach's water and sand traced off the photo (the sand grown from OSM's beach; © OpenStreetMap contributors) |
| `backdrop.webp`, `backdrop-low.webp`, `backdrop-near.webp` | The colour of the land beyond the tile, from the Latest State Program basemap |
| `landcover.webp`, `landcover-2m.webp` | The ground's land cover map, an image made from OSM's parks and paved areas (© OpenStreetMap contributors), the photo's lawn, paving and canopy, the State's LiDAR (riverbank rock and mud) and Council's streetscape hierarchy (the paving's class); offered as a Produced Work under ODbL |

**Renders of the scene** (`../../og.jpg`, `../../still.jpg`, `../../still-phone.jpg`, `../../loader/*.mp4`, `../../front/*.webp`, `../../front/*.avif`): images and
video of the model, which show the photo-cut roofs and the imagery beyond the tile, so CC BY-NC 4.0. They contain
data © OpenStreetMap contributors, © State of Queensland and © Brisbane City Council.

## Made up, not measured

The river bed below the water line (LiDAR doesn't see through water), and the heights of buildings that have no
height or levels tag in OpenStreetMap (marked `"src": "guess"`). In `drains.json`: invert levels where Council records
none (`levelFrom` 3 interpolated, 4 cover only), pipe sizes where none is recorded (`sized` 0), the leads joining
unconnected gullies to the network (`sized` 2), and which outlets near Margaret Street carry backflow valves
(Council's map shows only a rough area). Much of the scenery (facades, street furniture, people, traffic) is drawn
by rule, not surveyed.
