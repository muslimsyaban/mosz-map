# Tahap 2b: PDF peta sebagai basemap

**Goal:** Import a GeoPDF (e.g. the QGIS monthly plan) from the phone, cut it once into map tiles stored on the device, and show it under the team's points with a layers panel (show/hide, transparency, zoom to, delete).

**Spec:** docs/superpowers/specs/2026-12-18-aplikasi-peta-geotek-design.md (Tahap 2, "Tahap 2 dipecah", findings). **Branch:** tahap2a (2a not merged yet; 2b continues on it).

**Spike (18 Dec):** pdf.js 4.10 renders the 45 MB A1 sample correctly; open 0.15 s, one 2048 px chunk 1.2 s on desktop (phone est. 3–5x). Pre-render at import, not on demand.

## Decisions
- pdf.js 4.10 (pdf.min.mjs + worker) vendored, loaded only when importing.
- Georeference read from the PDF's `/Measure /GEO` (`/GPTS` lat-lon, `/LPTS`) inside the viewport `/BBox`; affine page-point -> UTM 50N by least squares over the 4 corners. No georeference -> clear message (control points later).
- Tiles: web-mercator XYZ 256 px, z12..z17 (about 1.2 m/px), rendered in 8x8-tile blocks (one pdf.js render per block), clipped to the map frame, WebP (PNG fallback), stored in IndexedDB; MapLibre reads them through a `mosz://` protocol. Overzoom past z17.
- Layers panel: per map visible + opacity + zoom to + delete; team features and UTM grid toggles; state in localStorage.
- Not in this step: GeoTIFF drone ortho (format to confirm with owner), KML/SHP/DXF overlays, PDFs without georeference.

## Tasks
1. `web/js/pdfgeo.js` pure: `parseGeoPdf(bytes)`, `makeGeoref(meta)`, `tileBlocks(bounds, zMin, zMax)`, `blockTransform(...)`; node tests with a small committed GeoPDF fixture.
2. `web/js/tilestore.js` (IndexedDB) + `web/js/pdfimport.js` (render blocks, slice, store, progress, cancel).
3. Map: `mosz://` protocol, raster layers per map, layers panel; E2E with the fixture (import, visible, opacity, hide, delete).
4. Check with the real 45 MB sample in Chromium (time, look), APK build.
