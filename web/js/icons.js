// Every symbol is one stroked path on a 24 grid, so the map (canvas) and the interface (svg) draw exactly the same thing.
export const ICON = {
  menu: 'M3 6h18M3 12h18M3 18h11', back: 'M15 4l-8 8 8 8', close: 'M5 5l14 14M19 5L5 19', plus: 'M12 3v18M3 12h18', more: 'M12 5v.01M12 12v.01M12 19v.01',
  follow: 'M12 5.5a6.5 6.5 0 1 0 .01 0M12 1.5v4M12 18.5v4M1.5 12h4M18.5 12h4M12 12v.01',
  layers: 'M12 3L2.5 8l9.5 5 9.5-5zM2.5 12.5l9.5 5 9.5-5M2.5 17l9.5 5 9.5-5',
  pin: 'M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 7v6M9 10h6',
  search: 'M10.5 4a6.5 6.5 0 1 0 .01 0M15.5 15.5L21 21', edit: 'M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4', trash: 'M4 6.5h16M9 6.5V4h6v2.5M6 6.5L7 21h10l1-14.5M10 10.5v6.5M14 10.5v6.5',
  go: 'M12 3l7 17-7-4.5L5 20z', send: 'M12 20V5M5.5 11L12 4.5 18.5 11', wait: 'M12 3.5a8.5 8.5 0 1 0 .01 0M12 7.5V12l3 2', done: 'M4 12.5l5.5 5.5L20 6.5', alert: 'M12 3L2 20.5h20zM12 9.5v5M12 17.5v.01',
  down: 'M12 3v13M6 10.5l6 6 6-6M4 21h16', up: 'M6 14.5l6-6 6 6', open: 'M6 9.5l6 6 6-6', ruler: 'M3 16L16 3l5 5L8 21zM7 12l2 2M10 9l3 3M13 6l2 2', section: 'M2.5 19.5h19M3 8h5l3 5h4l3 4h3M3 4v4',
  goto: 'M12 3v5M12 16v5M3 12h5M16 12h5M12 12v.01', track: 'M4 20.5c5 0 1-7 6.5-8.5S14 5 20 3.5M4 20.5v.01M20 3.5v.01', line: 'M4 18.5l5-10 6 5 5-9M4 18.5v.01M9 8.5v.01M15 13.5v.01M20 4.5v.01',
  table: 'M3.5 5h17v14h-17zM3.5 10h17M9.5 10v9', person: 'M12 3.5a4 4 0 1 0 .01 0M4.5 20.5c0-4 3-6.5 7.5-6.5s7.5 2.5 7.5 6.5', out: 'M13 4H5v16h8M10 12h11M17 8l4 4-4 4', copy: 'M8.5 8.5h11.5v11.5H8.5zM15.5 8.5V4H4v11.5h4.5',
  live: 'M12 12v.01M8.5 15.5a5 5 0 0 1 0-7M15.5 8.5a5 5 0 0 1 0 7M5.500 18.5a9.2 9.2 0 0 1 0-13M18.5 5.500a9.2 9.2 0 0 1 0 13', again: 'M20 5v5h-5M19.5 10A8 8 0 1 0 20 14', bigger: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7', smaller: 'M20 10h-6V4M14 10l7-7M4 14h6v6M10 14l-7 7',
  share: 'M12 15V2.5M7.5 7L12 2.5 16.5 7M8.5 10.5H5v11h14v-11h-3.5',
  gallery: 'M3.5 5h17v14h-17zM3.5 16l5-5 4 4 3-3 5 5M15.5 9v.01',
  // points and lines
  pengamatan: 'M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6zM12 9.5a2.5 2.5 0 1 0 .01 0',
  failure: 'M2.5 5H9c0 8 4 13.5 12.5 14M13 5.5l5.5 5.5M18.5 6.5V11H14', tension_crack: 'M14 2.5L8.5 9.5l6 3.5L10 21.5M4 8v8M20 8v8', rembesan: 'M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3zM9 15a3 3 0 0 0 3 3',
  culvert: 'M12 3.5a8.5 8.5 0 1 0 .01 0M4 14c2.7-2.5 5.3 2 8 0s5.3-2.5 8 0', foto: 'M3 7.5h4L8.5 5h7L17 7.5h4V19H3zM12 9.8a3.2 3.2 0 1 0 .01 0', lain: 'M6.5 21.5V3.5H18L15 8l3 4.5H6.5',
  rockmass: 'M4.5 20.5L14 11M9 5.5C13 2 18.5 3.5 21 9.5l-3.5 2.5-8.5-6.5z', material: 'M12 2.5l8.5 4.7v9.6L12 21.5l-8.5-4.7V7.2zM3.5 7.2L12 12l8.5-4.8M12 12v9.5',
  line_crack: 'M3 15l4-5 3.5 4.5L14 7l3 5 4-4', batas: 'M4 5l9-1.5L20.5 9 18 19.5 6 20.5 3.5 13zM4 5v.01M13 3.5v.01M20.5 9v.01M18 19.5v.01M6 20.5v.01', garis_lain: 'M4 18L20 6M4 18v.01M20 6v.01',
  // instruments: GWL is the water table sign of a hydrogeology drawing
  gwl: 'M5 4.5h14L12 13zM4 16.5h16M7.5 20.5h9', drainhole: 'M2.5 5.5l12 4M2.5 11l10 3.5M18.5 11.5s3 3.3 3 5.3a3 3 0 0 1-6 0c0-2 3-5.3 3-5.3z', crack: 'M4.5 3.5v17M19.5 3.5v17M8 12h8M10.5 9L7.5 12l3 3M13.5 9l3 3-3 3', rain: 'M7 14.5a4.5 4.5 0 0 1 .3-9A5.5 5.5 0 0 1 17.8 7 3.8 3.8 0 0 1 17.5 14.5zM8 18l-1 3M12.5 18l-1 3M17 18l-1 3',
};
export const icon = (name, size = 22) => `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false"><path d="${ICON[name] || ICON.lain}"/></svg>`;
// the coloured badge of a type, as on the map: round for what was observed, square for what is installed
export const badge = (type, color, square) => `<span class="mk${square ? ' sq' : ''}" style="--c:${color}">${icon(type, 16)}</span>`;
