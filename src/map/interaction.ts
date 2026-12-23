/**
 * While the report tool is picking or drawing an area, map clicks belong to it:
 * the layers' own popups check `clicksTaken()` and stay closed.
 */

let active = false;
// The click that picks an area ends the mode, but the layers' click handlers
// for that same click may run after the report's own, so stay "taken" briefly
let releasedAt = 0;

/** `hold`: the mode ends with a map click, which the layers' popups should still skip */
export function takeClicks(on: boolean, hold = false): void {
  if (active && !on && hold) releasedAt = performance.now();
  active = on;
}

export function clicksTaken(): boolean {
  return active || performance.now() - releasedAt < 300;
}
