# Brisbane CBD tile: data licences

These files are built by `tools/cbd/build.mjs` (and the photo by `tools/cbd/photo.mjs`) from open sources. Each source must be credited
wherever the data is shown or shared.

| Source | Used for | Licence |
|---|---|---|
| State of Queensland: Queensland LiDAR Data, Brisbane 2019 Project (1 m DEM), with the SE Queensland 2014 Project filling construction pits | Ground heights in `grid.bin`; where the riverbank is rock or mud in `landcover.webp` (`tools/cbd/landcover.mjs`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| © OpenStreetMap contributors | Buildings, heights and names (`buildings.json`), bridges, trees and roads (`features.json`), place names and addresses (`places.json` and `addresses.json`, by `tools/cbd/places.mjs`, and the street and building names in `milestones.json`), the street layout (`streets.webp`), lawns, gardens, woods and paved areas in `landcover.webp` (by `tools/cbd/landcover.mjs`), road, park and building cells in `grid.bin` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| State of Queensland: Queensland Digital Orthophoto Image Data, Brisbane CBD 2022 (10 cm, SISP), through the Queensland Imagery Latest State Program public basemap service | The ground texture `photo.webp` (0.5 m) and `photo-low.webp` (1 m), tones lifted; the roofs' texture `roofphoto.webp` (0.5 m) and `roofphoto-low.webp` (1 m): each drawn roof cut from the photo, shifted to where the roof lies in it, shadows of other buildings lifted (`tools/cbd/roofphoto.mjs`); read by `tools/cbd/survey.mjs` into `survey.json` (tree crowns, roof colours) and `surface.webp` (lawn, canopy, asphalt shares at 1 m), which `tools/cbd/landcover.mjs` reads into `landcover.webp` (patches of green outside the mapped parks, soil under the grass) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): non-commercial use only |
| Brisbane City Council: Flood Awareness, Historic, Brisbane River (and Creek) Floods, Feb 2022, Jan 2011, Jan 1974 | Flood-extent bits in `grid.bin` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Brisbane City Council: Stormwater, Pipe, Gully, Manhole, Junction and End Structure, Existing | The stormwater network in `drains.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Brisbane City Council: City Plan 2014 overlays: Heritage (State heritage area, Local heritage area), Commercial character building, Pre-1911 building | Which outlines in `buildings.json` are drawn as heritage buildings (`her`); facades only, the model doesn't read it | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Wikidata | Construction or opening years (`yr`), floors above ground (`lv` where OpenStreetMap has none) and materials (`mat`) of buildings OpenStreetMap links to Wikidata; facades only | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| State of Queensland: Queensland LiDAR Data, Brisbane 2019 Project (classified point cloud) | Building heights in `buildings.json` (`h`, tiers), and its facade glass share (`gs`) and storey heights (`st`) from the returns off walls (`tools/cbd/walls.mjs`); facades only | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Brisbane City Council: Parking, Line locations | Kerbside markings in `kerbmarks.json` (by `tools/cbd/streets.mjs`), laid along the OpenStreetMap-derived kerbs | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Brisbane City Council: Parking, Sign locations | Parking sign posts in `footpath.json` (`psigns`, by `tools/cbd/footpath.mjs`), moved onto the OpenStreetMap-derived footpaths | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Commonwealth of Australia, Bureau of Meteorology: observations at Brisbane Airport (half-hourly METARs; 1974, synoptic reports) and daily rainfall at Brisbane (040913) and Brisbane Regional Office (040214), through NOAA NCEI's Integrated Surface Database and GHCN-Daily | Cloud, rain and visibility every half hour in `weather.json` (by `tools/cbd/weather.mjs`); drawing only, the model doesn't read it | © Bureau of Meteorology; non-US data in NCEI's archives is shared under WMO Resolution 40 (no commercial redistribution) |
| State of Queensland: QldDem, the Queensland Digital Elevation Model (its latest public LiDAR DEMs, with SRTM and bathymetry; © State of Queensland; © Commonwealth of Australia (Geoscience Australia, the Australian Hydrographic Office); © www.deepreef.org), through the State's public image service | Ground heights beyond the tile in `backdrop.bin` (`tools/cbd/backdrop.mjs`), at 20 m; drawing only, the model doesn't read it | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| State of Queensland: the Queensland Imagery Latest State Program public basemap (it includes Planet Labs material) | The colour of the land beyond the tile, `backdrop.webp` (1024², warped onto the backdrop's grid) and `backdrop-low.webp` (512²), from the basemap at 8 m (`tools/cbd/backdrop.mjs`) | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/): non-commercial use only |
| © OpenStreetMap contributors, through BBBike's extract for Brisbane (download.bbbike.org) | Water and buildings beyond the tile in `backdrop.bin` (`tools/cbd/backdrop.mjs`): the river's course, and buildings as boxes from their footprints, heights from their tags or by type | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |

`buildings.json`, `features.json`, `places.json`, `addresses.json`, `streets.webp`, `landcover.webp`, `kerbmarks.json`, `footpath.json`, `backdrop.bin` and `grid.bin` contain data derived from OpenStreetMap. They are made
available under the Open Database License (ODbL) 1.0; the build script in `tools/cbd/` is the means of
reproducing them from the sources.

The photo files, the backdrop's colour (`backdrop.webp`, `backdrop-low.webp`) and what is read from them (`survey.json`, `surface.webp`, `landcover.webp`, and the wall colours `wc` that `tools/cbd/walls.mjs` reads into `buildings.json`) are under CC BY-NC 4.0, not CC BY: the State applies it to its imagery services while it
reviews their licensing. They may not be used commercially.

Made up, not measured: the river bed below the water line (LiDAR doesn't see through water), and the
heights of buildings that have no height or levels tag in OpenStreetMap (marked `"src": "guess"`). In
`drains.json`: invert levels where Council records none (`levelFrom` 3 interpolated, 4 cover only), pipe
sizes where none is recorded (`sized` 0), the leads joining unconnected gullies to the network (`sized` 2),
and which outlets near Margaret Street carry backflow valves (Council's map shows only a rough area).
