# Round 1 notes

Round 1 built "it works" from `BRIEF.md`: one playable match on a nine-planet
map, one ship kind, one rival, start/end/play again, three fixed scenes,
`npm test`, and a guide for adding a ship.

## What was built

- `game/rules/world.js`: deterministic, headless, fixed 1/60 s rules. Nine
  planets on a 1000x600 world, half-turn symmetric (3 planets each side,
  3 neutral in the middle, sizes 16-30). Owned planets build; bigger planets
  build faster. Orders are `{ from, to }` planet ids and launch half of each
  source's orbiting ships (min 1). Hostile fleets fight on contact in flight
  and at planets; a planet falls when its defenders are gone and its defense
  reaches 0. A side wins when the other has no planets and no ships anywhere.
  State carries a seeded PRNG and a bounded list of recent `launch`, `death`
  and `capture` events for visual feedback.
- `game/ships/basic.js`, `game/ships/index.js`: the one round-1 kind
  (**Fighter**, no special ability) and the validating registry. A ship file
  holds its numbers, ability hook and canvas draw code, so adding a kind is
  one file in `game/ships/` and one line in the registry.
- `game/rules/rival.js`: deterministic, pure `chooseOrders(state, side)` and
  `autoOrders(state)`. The rival expands to neutrals, reinforces threatened
  planets, rallies spare ships on one planet and launches a single fleet when
  it can beat the defenders plus planet defense.
- `game/render.js`, `game/theme.js`: 1280x720 Canvas 2D renderer. Ownership
  reads by colour (sky blue vs amber) AND shape (round vs hexagon, neutral
  hollow/dashed). Ships are drawn generically through each kind's `draw`.
  Stars come from a hash of `state.seed`; effects come only from `state.events`
  and `state.tick - event.tick`. Count labels are placed by one deterministic
  collision-free layout pass.
- `game/index.html`, `game/style.css`, `game/main.js`: the playable page.
  Start screen with Play; drag from your planets to any other planet (sweeping
  over other owned planets adds them as sources, one gesture); the rival plays
  side 1; end screen says who won and why; Play again starts a fresh match.
  Scene mode (`?scene=...&seed=N&step=1`) skips overlays, runs both sides with
  `autoOrders`, draws once, and exposes `window.fleets = { ready, tick,
  advance(n) }`.
- `scenes.json`: `opening` (seed 1, tick 0), `battle` (seed 1, tick 4627, 62
  ships on planet 6: 33 there + 29 inbound) and `capture` (seed 1, tick 4542,
  planet 6 goes from side 0 to side 1).
- `GUIDE.md`: the ship-kind contract, the ability `ctx` API, the round-2
  balance rule, one worked example (`repair-barge`), and how to check.
- Tests: rules, seed determinism, rival (passive loses / attentive wins /
  validity and purity), renderer geometry and label collisions, scenes replay,
  20 computer-vs-computer matches. `npm test`: 35 tests, ~6 s, nothing
  installed.

## Decisions and why

- **Orders are a flat list of `{from, to}` planet ids.** It keeps the rules
  ignorant of gestures: a multi-planet drag is just several orders in one
  tick, and the same list format serves the rival, scenes and tests.
- **Combat damage is split, not multiplied.** Each fleet's output is shared
  across the hostile fleets it meets in proportion to their power, and losses
  are pooled per owner and ship power before spreading. Otherwise splitting
  the same ships into more fleets changed the outcome; PR #2 was sent back for
  this and fixed with split-fleet tests (keep them).
- **Rules know nothing of the screen.** World coordinates are 1000x600 units;
  the renderer maps them uniformly to 1280x720. The renderer never reaches
  into rules internals; the rules never touch canvas or DOM.
- **Ship contract is data + hooks.** `stats`, `ability.onTick(state, ctx)` and
  `draw(ctx, ship, view)`. The registry validates every kind when imported and
  a test fails if a file in `game/ships/` is not registered. Round 2 should
  only need new files and one line each.
- **Rival is staged, not trickled.** Launching half of each planet's ships
  every tick fed small fleets that got picked off. Instead it rallies on a
  planet and launches one fleet when it can beat the target. Decision cadence
  120 ticks, sides staggered 60, 7-ship home guard. Measured: beats a passive
  player at tick 5074, loses to an attentive test policy at tick 5558, and
  rival-vs-rival ends at tick 5890 (on seeds 1-12 as well as the test seeds).
- **Scene mode is autonomous and deterministic.** `scenes.json` carries only
  name/seed/ticks/about, so both sides are driven by `autoOrders` and the tick
  is the moment to draw. The page never fetches `scenes.json` (the site serves
  `game/` as the root, so the repo-root file is not published).
- **Scenes chosen from real play.** `battle` at tick 4627 (62 ships contesting
  planet 6, both sides present); `capture` at tick 4542 (planet 6 flips from
  the player to the rival, with a 45-tick capture flash visible).
- **Ownership is colour + shape.** Blue round for the player, amber hexagon
  for the rival, hollow dashed for neutral; ships carry the same shape marker.
  This keeps it readable for a colour-blind player.
- **Label layout is one pass over everything.** Fixed offsets per label kept
  colliding (PR #4 and the late review). All planet pills and fleet badges are
  now measured, ordered deterministically, and placed at the first candidate
  spot that hits no label, ship plate or canvas edge (least-overlap fallback).
- **End reason text.** `winner()` returns `why: 'the rival has no planets or
  ships left'` for either winner, because it describes the beaten side as
  "the rival". The page rewrites that to "You have no planets or ships left."
  when side 1 wins. A later round could make `winner.why` side-aware.
- **No player preferences yet.** The player asked only for round 1 of
  `BRIEF.md`; nothing in round 1 went against `BRIEF.md`.

## Left for later

See `BACKLOG.md`. Round 2 (eight ship kinds, choice in a match, balance check)
is next; round 3 is whatever the player asks for.

# Round 2 notes: touch controls on a phone

The player asked for the phone touch fix **by itself**, before round 2 of
`BRIEF.md`, and released as `round-2`. Their next message is about how the
game looks. `BRIEF.md` round 2 (eight ship kinds) has not started.

## What was built

- `game/gesture.js`, `game/page.js`, `game/main.js` (PR #11,
  `round-2/input`, merged as `73f33a9`): the page now uses Pointer Events
  for both mouse and touch. A primary finger on an owned planet starts the
  same drag a left mouse button does; moving over more owned planets adds
  them as sources; releasing on a target queues one order per source.
  Touch moves sample the segment between logical points at most 10 px apart
  so a fast sweep still crosses planets. Mouse moves stay one point per
  event, with the same rules as before.
- **Interruptions cancel, never send:** a second finger, `pointercancel`,
  `lostpointercapture`, window blur, `visibilitychange` to hidden, or the
  match ending all clear the gesture and the `is-dragging` class without
  queuing orders; a fresh drag works afterwards. During a player match the
  page prevents `touchmove`, `contextmenu`, `gesturestart`/`change`/`end`,
  `selectstart` and `dblclick`; Play and Play again still click.
- `game/render.js` (PR #12, `round-2/render-touch`, merged as `a639ec5`):
  `planetAt(state, x, y, { touch: true })` uses a 64 px minimum radius and
  52 px pad (at least 48 CSS px across at a 568 CSS px wide landscape
  stage, no overlaps at the start map). `view.labelScale` scales count
  pill/badge fonts, heights, padding and widths, with more placement rings
  at large scales. `view.touch` draws a thicker, outlined drag line with a
  bigger arrowhead, larger source rings, and a large double target ring
  (outer radius `radius + 18 + 20 * labelScale` logical px) that shows
  around a thumb. Default views and mouse drags emit exactly the round-1
  draw calls.
- `game/index.html`, `game/style.css` (PR #13, `round-2/phone-layout`,
  merged as `3019f2a`): fixed full-viewport body with `100dvw`/`100dvh`
  (with `vw`/`vh` fallbacks) and safe-area padding; 16:9 stage fit; meta
  viewport locks scale and uses `viewport-fit=cover`; `touch-action: none`,
  `overscroll-behavior: none`, no user selection, no iOS callout, no tap
  highlight; overlay minimums (heading 32, tagline/legend 14, reason 15,
  button 16 px) and 44 px minimum Play buttons. The stage is still exactly
  1280x720 at a 1280x720 viewport.
- Tests: `test/input.test.js` drives the real page handlers through a
  DOM/canvas stub (touch drag, fast touch sweep, cancel cases, mouse as
  before, view fields, prevented gestures, scene mode). `test/render.test.js`
  adds round-1 call fingerprints for the three scenes and mouse drag, touch
  hit sizes, phone label scale + collision scan, and touch ring geometry.
  `test/layout.test.js` checks the page shell and CSS invariants.

## Decisions and why

- **One gesture path for mouse and touch.** Pointer Events keep the mouse
  behaviour unchanged while adding `pointercancel`, capture and pointer ids
  that a second finger or a call needs. Cancelling on any interruption is
  safer than resuming: nothing is sent and nothing stays stuck; the player
  starts a fresh drag.
- **Phone legibility rides in `view.labelScale`.** The page sends
  `clamp(1280 / canvasCSSWidth, 1, 2.5)`, so at desktop 1280x720 the value
  is 1 and the fixed scenes stay byte-identical; on a phone the count text
  stays about 13 CSS px (planets) and 11 CSS px (fleets).
- **Bigger hit circles only for touch.** Mouse hit radii are unchanged.
  Touch radii stay non-overlapping at the starting map, so nearest-planet
  picking is unambiguous.
- **The browser gestures are stopped in both CSS and JS.** CSS `touch-action`
  and the viewport meta stop pan/zoom; JS `preventDefault` covers `touchmove`,
  context menu, iOS gesture events, selection and double tap during a match.
- **No canvas backing-store change.** The 1280x720 backing is already wider
  than a landscape phone's CSS width; sharper high-DPI backing is noted in
  `BACKLOG.md` rather than added in this focused fix.
- **`BRIEF.md` round 2 was not started.** The player said the next message
  is about how the game looks, so the eight ship kinds remain in the backlog.

## Verification

- Fresh clone of `main` at `3019f2a`: `npm test` passes 61 tests (58
  top-level plus 3 scene subtests), no failures.
- On PRs #11, #12 and #13 both checks passed and the three scene pictures
  were identical to main (GitHub pictures at 1280x720).
