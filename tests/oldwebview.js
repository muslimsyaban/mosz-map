// Make Chromium look like the owner's Huawei WebView (about Chrome 110: dvh works, Promise.withResolvers does not).
// Injected into pages by tests/e2e_user_tablet.py before any app code runs. Workers are not affected.
(() => {
  const drop = (o, k) => { try { delete o[k]; } catch {} };
  drop(Promise, 'withResolvers');                                  // Chrome 119
  drop(Object, 'hasOwn');                                          // 93 (the emulator's WebView is 91); compat.js puts it back
  drop(Object, 'groupBy'); drop(Map, 'groupBy');                   // 117
  drop(Array, 'fromAsync');                                        // 121
  for (const k of ['toSorted', 'toReversed', 'toSpliced', 'with']) drop(Array.prototype, k); // 110
  for (const k of ['union', 'intersection', 'difference', 'symmetricDifference', 'isSubsetOf', 'isSupersetOf', 'isDisjointFrom']) drop(Set.prototype, k); // 122
  drop(String.prototype, 'isWellFormed'); drop(String.prototype, 'toWellFormed'); // 111
  if (window.AbortSignal) drop(AbortSignal, 'any');                // 116
  window.__oldWebView = true;
})();
