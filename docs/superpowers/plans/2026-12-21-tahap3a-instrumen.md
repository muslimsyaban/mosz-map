# Tahap 3a: Instrumen (GWL, drainhole, crack meter) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Field readings of GWL piezometers, drainhole discharge and crack meters go from the phone to the team server; the office exports them in the owner's existing Excel layouts; crack meters warn in three levels.

**Architecture:** Server tables `instrument`, `reading` (one per instrument per day), `rainfall` (one per pit per day), guarded by the existing `perm()` on three new special types (`gwl`, `drainhole`, `crack`, kind `instrumen`). Pure module `instruments.js` computes the derived columns and warning level; `instrumentxl.js` reads the owner's three Excel files (import with history) and writes the same layouts (export). Phone: instruments on the map, a reading form opened by tapping one, offline queue like features. Data page gets three tabs.

**Tech Stack:** existing vanilla ES modules, Supabase (pglite in tests), SheetJS (vendored), MapLibre.

**Spec:** docs/superpowers/specs/2026-12-18-aplikasi-peta-geotek-design.md (Tahap 3, sections 9 and 10)

## Global Constraints
- UTM 50N; instrument IDs are the owner's (NGP_25_07, NGD_26_10, CM_P6_01).
- GWL: Elevation of Water Level = Elevation − Water Depth; Deviasi Yesterday = previous depth − current depth.
- Crack: ΔH = H − H prev; ΔV = V − V prev; rate/day = √(ΔH² + ΔV²) / days since previous; total = √(H² + V²).
- Drainhole: debit L/s as entered; rainfall per site (pit) per day, shown in GWL and drainhole exports.
- Warnings: crack meter only, three levels (waspada, siaga, awas) on rate/day and on total; GWL and drainhole none (owner, 21 Dec 2026).
- Exports match the owner's files: GWL `Query1` long table + sheet per hole + `RESUME`; drainhole `RAW` + sheet per hole (x,y,z rows 2–4, table from row 5); crack sheet per ID (title, ID, lokasi, x, y, z, table `No, Tanggal, Horizontal, Vertikal, Δ H, Δ V, laju per hari, Total Displacement (cm)`).
- No push notifications. Emulator test for every phone-facing step.

## Tasks
1. Server: types + tables + RLS + upsert functions; pglite tests (member with/without permission, pit access, one reading per day, admin manages instruments and limits).
2. `instruments.js`: series → derived columns, warning level; unit tests with the owner's numbers (CM_P6_01 rows, NGP_25_07 rows).
3. `instrumentxl.js`: import the three real files (locally) and synthetic fixtures (CI); export in the same layouts; round-trip test.
4. API (supabase + memory) + outbox for readings and rainfall.
5. Admin page "Instrumen": import Excel, list, edit E/N/Z/pit/active, crack limits.
6. Phone: instrument layer (status colour), tap → reading form (date today, inputs, computed values, warning, small trend), rainfall form; offline.
7. Data page: GWL, Drainhole, Crack meter tabs, filter, trend chart, export Excel/CSV.
8. Browser E2E + emulator steps; merge to main.

## Review Focus
- A reading typed twice for the same day replaces, not duplicates.
- First reading of an instrument (no previous): Δ = value itself for crack (as in the owner's file), deviasi empty for GWL.
- Gaps between readings: crack rate divides by the real number of days.
- Offline readings sent later keep their own date.
- Import of a file already imported does not duplicate history.
