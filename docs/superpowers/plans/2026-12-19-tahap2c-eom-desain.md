# Tahap 2c: EOM dan desain

**Goal:** In the field the map shows the design (crest green, toe red, others by the admin's colour mapping) and, under the crosshair or GPS: Z from the EOM, Z of the design surface, their difference, and the distance and bearing to the nearest crest and toe. The admin uploads EOM and design once; every phone gets them.

**Spec:** docs/superpowers/specs/2026-12-18-aplikasi-peta-geotek-design.md (Tahap 2: panel info, cek desain vs aktual, Lapisan; "Tahap 2 dipecah"; findings on the sample files). **Branch:** tahap2a.

## Working rule (owner, 19 Dec)
Every feature is also run in the Android emulator the way a user does it (real file picker, real Back key, screenshots checked), not only browser tests. Real sample files are checked locally; CI uses synthetic files because the repo is public and the owner's data must not be committed.

## Decisions
- **Processing on the admin's laptop browser** (Supabase Free has no compute). Phones only download the light result.
- **Design (DXF)**: own DXF reader (LWPOLYLINE, POLYLINE/VERTEX, LINE, POINT; colour by entity or BYLAYER). Colours mapped to roles at upload: crest, toe, floor batubara, boundary, garis lain, abaikan; last mapping is the default (green = crest, red = toe). Stored as UTM lines with Z. Design surface Z = TIN of the design vertices (delaunator), only within 30 m of a design vertex.
- **EOM (MineScape XYZ `xyzfree`)**: TIN of the points, sampled to a **2 m grid** (spec said 1 m; 1 m over the 10 x 18.5 km sample is ~185 M cells; contours every 1 m vertical make 2 m enough for field reading). Stored as 256 x 256-cell tiles (512 m), Z in decimetres (Int16), deflate-compressed; only tiles with data.
- **Server**: Supabase Storage bucket `surfaces` (private, per workspace folder) + table `surface` (kind, name, version date, files, active). Admin writes; members read. Phones download the active ones once and keep them offline.
- **Local**: a member may also import a DXF on the device (not sent to the server), as for PDFs.
- **Real server in CI**: a local Supabase stack (`supabase start`) runs schema.sql so upload/download is tested against real Storage and RLS.

## Steps (each ends with browser E2E + emulator run)
1. Emulator test covers the native PDF import through Android's file picker (v17's native engine had never run on Android).
2. Design DXF: reader, colour→role mapping, overlay, nearest crest/toe and design Z in the readout; local import on the device.
3. EOM: XYZ reader, TIN→2 m grid tiles, Z readout (bilinear), EOM − design.
4. Server: `surface` table + Storage, admin upload page, phones download active surfaces; local Supabase in CI.
5. Relief (hillshade from the EOM grid) and pit boundary from the design boundary lines.
