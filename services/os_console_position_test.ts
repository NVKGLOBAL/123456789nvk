/**
 * OS console-position clamp test (fix round, 2026-11-27; fix round 2,
 * 2026-11-28).
 *
 * Desktop check 2026-11-27 17:12–17:22 PT: after a Desk → Universe /
 * Split switch the console header rendered clipped above the viewport,
 * "Reset to Top-Left" unreachable. Fix round 1 blamed a stale persisted
 * `nvk_command_layer_pos` value and clamped it — but the clamp's floor
 * was y=10 and the default position was y=24, and BOTH sit under the
 * ~65px header bar, which paints ABOVE the console (Header.tsx z-[1200]
 * vs console z-[1095]) and is opaque. So a FRESH load in Universe/Split
 * clipped too: desktop re-check 2026-11-28 14:14–14:20 PT — header row
 * hidden under the top bar, only "LOGIC CORE" visible, Focus button
 * unclickable ("covered"). The stored value was never the whole cause.
 *
 * Fix round 2: the clamp's floor is the header clearance
 * (HEADER_CLEARANCE_PX = 65px header + 7px gap = 72), not the viewport
 * top — on load, on drag, on reset, and on returning to a floating
 * mode. The cases below fail on the old clamp (y=24 / y=10 pass
 * through) and pass on the fixed code.
 *
 * Pure-module test — no DOM, no React. Run:
 * npx tsx services/os_console_position_test.ts (also wired into `npm test`).
 */
import { clampConsolePosition, HEADER_CLEARANCE_PX, HEADER_HEIGHT_PX } from '../lib/mobileWorkspace';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (ok) {
    console.log(`  PASS ${name}`);
  } else {
    failures++;
    console.error(`  FAIL ${name} ${detail}`);
  }
};

console.log('Console position clamp — the clipped-header repro (round 2):');
check('header clearance is the 65px header + 7px gap',
  HEADER_HEIGHT_PX === 65 && HEADER_CLEARANCE_PX === 72);
check('the old default top (y=24) is raised below the header',
  clampConsolePosition({ x: 24, y: 24 }, { width: 1920, height: 1000 }).y === HEADER_CLEARANCE_PX);
check('the old clamp floor (y=10) is raised below the header',
  clampConsolePosition({ x: 24, y: 10 }, { width: 1920, height: 1000 }).y === HEADER_CLEARANCE_PX);
check('negative top is clamped to the header clearance, not 10',
  clampConsolePosition({ x: 24, y: -20 }, { width: 1920, height: 1000 }).y === HEADER_CLEARANCE_PX);
check('a top just under the header (y=64) is raised below it',
  clampConsolePosition({ x: 24, y: 64 }, { width: 1920, height: 1000 }).y === HEADER_CLEARANCE_PX);
check('a top exactly at the clearance passes through unchanged',
  clampConsolePosition({ x: 24, y: 72 }, { width: 1920, height: 1000 }).y === 72);
check('a valid in-bounds top below the header passes through unchanged',
  (() => {
    const p = clampConsolePosition({ x: 24, y: 200 }, { width: 1920, height: 1000 });
    return p.x === 24 && p.y === 200;
  })());
check('negative left is clamped to 10',
  clampConsolePosition({ x: -50, y: 200 }, { width: 1920, height: 1000 }).x === 10);
check('top beyond the viewport is clamped to height-100',
  clampConsolePosition({ x: 24, y: 5000 }, { width: 1920, height: 1000 }).y === 900);
check('left beyond the viewport is clamped to width-320',
  clampConsolePosition({ x: 5000, y: 200 }, { width: 1920, height: 1000 }).x === 1600);
check('non-finite values fall back to the top-left default, below the header',
  (() => {
    const p = clampConsolePosition({ x: NaN, y: Infinity }, { width: 1920, height: 1000 });
    return p.x === 24 && p.y === HEADER_CLEARANCE_PX;
  })());
check('a tiny viewport never produces a negative bound',
  (() => {
    const p = clampConsolePosition({ x: 24, y: 24 }, { width: 300, height: 200 });
    return p.x === 10 && p.y === HEADER_CLEARANCE_PX;
  })());

if (failures > 0) {
  console.error(`os_console_position_test: ${failures} failure(s)`);
  process.exit(1);
}
console.log('os_console_position_test: all checks passed');
