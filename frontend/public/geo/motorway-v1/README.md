# Motorway bridge evidence for Korea

© [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
This directory contains a derived database distributed under the
[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Its geometry and tags are independent of the VWorld road records. The JSON
files in this directory are the machine-readable derived database.

Source: [Geofabrik South Korea](https://download.geofabrik.de/asia/south-korea.html).
Input replication timestamp 2026-12-26T21:21:21Z.
Input SHA-256 `38b5fe7f9db96fb84ec7411f082ddd72a7a9cf0c69d69f34c021d54778f443f6`.

From frontend, use Python with osmium installed and run
`python scripts/build-expressway-layers.py south-korea-latest.osm.pbf public/geo/motorway-v1`
with a fresh output directory. The script extracts mapped motorway and motorway_link
bridge ways, excludes tunnels, reverse/explicit two-way and unsupported layers,
and does not export contributor metadata. Index entries are quarter-degree cells
named by floor(longitude × 4) and floor(latitude × 4). Each row contains an OSM
way ID, layer (default 1), ramp flag and WGS84 longitude/latitude pairs in
microdegrees. A way overlapping a cell boundary is repeated in full.

The 10,970 unique way records describe bridge alignments. The renderer
estimates vertical profiles from terrain and intersecting roads. These data do
not certify the physical dimensions or clearance of any structure.