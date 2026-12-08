# Brisbane CBD tile: data licences

These files are built by `tools/cbd/build.mjs` from three open sources. Each source must be credited
wherever the data is shown or shared.

| Source | Used for | Licence |
|---|---|---|
| State of Queensland: Queensland LiDAR Data, Brisbane 2019 Project (1 m DEM), with the SE Queensland 2014 Project filling construction pits | Ground heights in `grid.bin` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| © OpenStreetMap contributors | Buildings, heights and names (`buildings.json`), bridges and trees (`features.json`), road, park and building cells in `grid.bin` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) |
| Brisbane City Council: Flood Awareness, Historic, Brisbane River (and Creek) Floods, Feb 2022, Jan 2011, Jan 1974 | Flood-extent bits in `grid.bin` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

`buildings.json`, `features.json` and `grid.bin` contain data derived from OpenStreetMap. They are made
available under the Open Database License (ODbL) 1.0; the build script in `tools/cbd/` is the means of
reproducing them from the sources.

Made up, not measured: the river bed below the water line (LiDAR doesn't see through water), and the
heights of buildings that have no height or levels tag in OpenStreetMap (marked `"src": "guess"`).
