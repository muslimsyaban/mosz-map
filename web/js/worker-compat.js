// Loaded into MapLibre's workers on WebViews without Object.hasOwn (Chrome < 93); see compat.js.
if (!Object.hasOwn) Object.hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
