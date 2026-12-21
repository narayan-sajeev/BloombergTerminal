// ⌘-click (Ctrl-click on Windows and Linux) opens what you clicked in a new browser tab instead of
// here. A capture-phase listener notes the modifier for the click being handled; the app's navigation
// functions (run, pick, the screen and tab switches) check it and open the target's link instead.
export const NEWTAB = { on: false };

if (typeof window !== 'undefined') {
  window.addEventListener('click', (e) => {
    NEWTAB.on = !!(e.metaKey || e.ctrlKey) && e.button === 0;
    if (NEWTAB.on) setTimeout(() => { NEWTAB.on = false; }, 0); // only for this click
  }, true);
}

/** Open a terminal command in a new tab (through the #run/ link the page understands). */
export function openInNewTab(cmd) {
  NEWTAB.on = false;
  window.open(location.pathname + location.search + '#run/' + encodeURIComponent(cmd), '_blank', 'noopener');
}

/** Open an outside address (a news story) in a new tab. */
export function openUrlInNewTab(url) {
  NEWTAB.on = false;
  window.open(url, '_blank', 'noopener');
}
