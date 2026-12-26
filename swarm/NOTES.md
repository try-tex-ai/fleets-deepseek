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

# Round 3 notes: worth stopping to watch

Round 3 replaced round 1's plain board with the look on `look/look-deepseek`,
driven by the real match: lasting ship bodies, a WebGL2 renderer (sky, worlds,
designed hulls, wakes, shots, deaths, planet falls, stroke-font marks and
drag), with `game/render.js` kept as the simple fallback. The match rules,
rival, balance and who wins did not change.

## What was built

- `game/draw/flight.js` (PR #16, `round-3/flight`, merged `3b215fb`): a layer
  between the rules and drawing that gives every ship a lasting body
  (number, place, heading, speed, bank, state), deterministic from the seed
  and the ship's number. Bodies build from the surface, orbit in 2-3 tilted
  lanes, peel off into a flock, curve into the destination ring, make short
  fighting runs and die as wrecks. Counts match the rules exactly up to 400
  living bodies (weighted past that), the rules are never mutated, and flight
  keeps stepping after a win so the last planet can fall. The simple renderer
  draws the bodies; `window.fleets.look(x, y, width)` gives sharp close-ups;
  drawing without bodies is byte-identical to round 1.
- `game/draw/index.js`, `worlds.js`, `ships.js`, `marks.js` (PR #17,
  `round-3/renderer`, merged `0961eb4`): the WebGL2 look brought over from
  `look/look-deepseek` — full-screen procedural sky and marbled worlds,
  instanced designed hulls and additive effects, a separate 2D marks canvas
  with the stroke font — wired to the real match. Strict WebGL2 detection
  and fallback to `render.js` + flight on missing WebGL, shader failure,
  context loss or `?look=simple`. Resolution tiers 1600x900 -> 1280x720 ->
  960x540 (live play only), `?dots=full`, marks at screen dots, warm-up
  before ready/start, reduced motion, camera and `window.fleets.look`.
  The look's ladder trails were fixed by resetting hull counts every frame.
  4-7 WebGL draw calls per frame.
- `game/draw/ships.js` (PR #18, `round-3/ships`, merged `a6beb19`): a bigger,
  lit redesign of both hulls (side 0 blue single swept-wing hull, side 1
  amber twin hulls with a gap; 20-26 picture px long, plating, canopy,
  engines), soft tapered see-through wakes, moving bolts with impact
  flashes, and deaths with a white-hot point, side-coloured burst, tumbling
  shards and smoke; the phone close-fight ring clump is cleared.
- `game/draw/worlds.js` (PR #19, `round-3/worlds`, merged `ebf9532`): nine
  surface-distinct worlds (banded gas, ocean/cloud, cracked ice, dry canyon,
  lava crust, ringed, moss/sea, storm, cratered ash) under one upper-left
  sun; owner night lights, rim and halo; attack scorches and air flares;
  ~3 s planet falls (last planet 4 s, larger with a camera lean-in) with
  lights-out, a held dark breath, a ring across the face, a shock wave and
  the new owner's lights coming on town by town; deep layered drifting sky;
  camera intro/lean-in, touch-cancel, reduced motion and `look`.
- `game/draw/marks.js` (PR #20, `round-3/marks`, merged `e5065ba`): counts
  on small dark stroke-font badges at a planet's edge, owner colour and
  shape, attacks/defense, a You/Rival stroke-font score and the drag.
  Flying fleet numbers hold one fixed offset from the rules fleet, pass
  straight over everything and vanish on landing; planet/attack/HUD badges
  are placed once and never move aside for a fleet.
- `game/draw/marks.js` drag (PR #23, `round-3/drag-line`, merged `bafbca0`):
  bold white-gold outlined/haloed beams, glowing start nodes, large notched
  arrowheads plus mid-line arrows, a target double reticle with crosshair,
  source rings and per-source send counts, drawn last.
- Tests: 130 passing (`npm test` on a fresh clone of `main` at `bafbca0`),
  including WebGL/fallback engine tests, hull reset, marks layout/phone
  scale/fixed-offset glide and collision-free drag tests.

## Decisions and why

- **The renderer merged with two art-director findings still in step-3
  files.** `art-director` scored the renderer's own bring-over work 4/5
  (Stop and look, Weight, One place, Ships) but sent PR #17 back for badge
  jumps in `marks.js` and ring-heavy close-fight deaths in `ships.js`.
  Those two files were already owned by the step-3 tasks, which ran in
  parallel from `round-3/renderer` on one file each; the findings went to
  PR #18 and PR #20, which cleared them before the whole-game pass.
- **Flight is frozen at `3b215fb`.** The player played `c82149d`, said
  "movement is good", and later asked to stop movement tuning. The player's
  word outranks the art-director's 1/5 score on `319442f`, so remaining
  flight polish is not done and no flight work was given out. Any later
  flight change waits for the player.
- **Phone count badges are smaller than the worlds.** The player reported
  the numbers were "enormous and take up the entire board on phone on
  landscape". `game/page.js`'s `MAX_LABEL_SCALE` was lowered from 2.5 to
  1.4 and phone badge proportions were trimmed. The player's words win over
  BRIEF's "at least 26 picture px" line on a phone; at a 410 px wide stage
  the board keeps the wide picture's proportions and numbers still read.
- **Flying numbers pass through; planet numbers stay put.** After the player
  reported numbers that "get stuck and wobbly", the dodge/hysteresis logic
  for flying fleet badges was removed: each has a constant offset
  `(0, -26 * labelScale)` from the rules fleet for its whole flight and
  passes over planets, ships, counts and HUD. The no-overlap rule now
  applies only to planet/attack/HUD badges, which ignore flying fleets.
- **The drag wins and is deliberately bold.** The player asked for the drag
  line "more prominent ... shows you where the ships will go"; PR #23 made
  the beam, arrowheads and target reticle unmistakable on a phone with a
  finger over the screen, drawn last over everything.
- **Rival and difficulty unchanged.** The player said the game is "quite
  hard to win, but that's okay. i enjoy it"; no rival, balance or rule
  changes were made in round 3.

## Art-director scores and what is still weakest

- Last whole-game scores on `main` `e5065ba`: **Stop and look 4, Flight 4,
  Weight 4, One place 4, Ships 4, Read at a glance 4** — nothing under 4,
  so the three-look loop stopped after the first pass.
- Drag-line PR #23 passed at `9daa8aa`: Read at a glance 4, Stop and look 4,
  One place 4.
- Still weakest: the default whole-map view (crowd and battle) is tidier
  than dramatic — worlds 60-110 px and ships 20-26 px make the great fight
  at planet 4 read as a golden swarm around a small world; the sky's
  far-off depth barely shows; the ownership rings are louder than the
  worlds; at 410 px wide the HUD drops to about 7 px tall; the last-planet
  strip ends at 102.7 s before the end screen.
- Three non-blocking findings (all on 4s) are in `BACKLOG.md`: the amber
  twin hull reads as one golden dart at phone size; the planet-fall shock
  wave is too quiet on the map/phone view; contested-world badges are
  ambiguous at phone size (planet count vs inbound attack both read as a
  pointed chip reading "17").

# Round 4 notes: press-and-hold shields

Round 4 added the player's press-and-hold defensive shields without changing
the rival, difficulty, flight or the count numbers.

## What was built

- `game/rules/world.js` (PR #21, `round-4/shields-rules`, merged `f33286c`):
  player-only shields with the agreed numbers: a 30-tick (half-second) hold
  raises a 900-tick (15 s) shield, halves orbiting defenders' incoming damage
  at that planet, starts at 2 charges with a maximum of 3, recharges one
  charge every 3600 ticks (60 s) while below 3, allows one shield per planet,
  and clears on expiry, capture or a won match. Events are `shieldRaise` and
  `shieldHit` (at most one per planet per tick). Rival charges stay 0/0.
- `game/gesture.js`, `game/page.js`, `game/index.html`, `scenes.json`
  (PR #22, `round-4/shields-input`, merged `1b8d378`): press-and-hold on an
  owned planet exposes `view.hold = { planetId, progress, canRaise }`,
  consumes the gesture when a shield rises, lets early release do nothing,
  turns movement past the slop into the usual drag, cancels on second
  finger/cancel/lost capture/blur/visibility/end, works with mouse and one
  touch finger, adds the start-screen line "Press and hold one of your
  planets to raise a shield.", and adds the fixed `shield` scene (seed 1,
  planet 2 raised at tick 2370, scene tick 2490).
- `game/draw/marks.js`, `game/render.js` (PR #25, `round-4/shield-look`,
  merged `30df67c`): a layered cyan-white raised bubble outside the orbit
  lane with a shrinking duration arc and seconds left; paced `shieldHit`
  impacts; a touch-thicker hold ring that becomes a broken red-amber refusal
  with a cross at a full refused hold; a three-slot SHIELD bank showing
  charges and the next recharge filling; and mirrored shield drawing in the
  simple fallback. Existing no-shield drawing is unchanged.
- Polish for the two shield findings from the first whole-game watch
  (PR #26, `round-4/shield-polish`, merged `f6f2d5f`): the time readout is a
  ring-attached shield clock capsule rather than a fleet-style pill, attack
  badges clear the shield bubble, a hit throbs the whole bubble with a
  stronger halo and spark clear of badges, and the zoomed-camera spark
  coordinate-space bug was fixed.
- Tests: 166 passing (`npm test` on a fresh clone of `main` at `f6f2d5f`),
  including shield rules, hold input, scene replay, marks layout/phone
  scale/clearance, fallback drawing and deterministic replay.

## Decisions and why

- **Shield numbers stay as the player asked.** Half a second to raise,
  half damage to orbiting defenders, 15 seconds, 2 charges to start, max 3,
  one back every 60 seconds. No rival shields and no difficulty change.
  The player likes the rival and the numbers and asked that they stay this
  way.
- **A hold is a gesture, not an order.** Releasing before 30 ticks does
  nothing; moving past the slop cancels the hold and continues the normal
  drag; a successful raise consumes the gesture so it cannot also send
  ships. Refusals keep the gesture alive at progress 1 with `canRaise:
  false`, so the board can show that the hold was refused without spending
  a charge.
- **Shield visuals live in the marks overlay and simple fallback.** The
  WebGL worlds and ships are untouched, the player's count numbers keep
  their size and movement, and flying numbers still pass straight over
  everything. The raised bubble sits outside the orbit lane; the clock
  capsule attaches to the bubble so it is not read as another fleet count;
  the drag still draws last.
- **Hits are paced as well as felt.** `shieldHit` repeats every combat tick,
  so a hit is one whole-bubble throb/ripple per about 10-tick beat rather
  than 60 stacked rings a second. Reduced motion holds one steady flare.
- **Flight and count numbers are frozen.** No flight code, `MAX_LABEL_SCALE`
  or number layout rules were changed. The shield work only added marks and
  tests.

## Art-director scores and what is still weakest

- Final whole-game watch on `main` `f6f2d5f`: **Stop and look 4, Flight 4,
  Weight 4, One place 4, Ships 4, Read at a glance 4** — nothing under 4.
  The first whole-game watch at `30df67c` also scored all six 4; its two
  shield-specific findings (hit too thin, timer looked like a fleet badge)
  were fixed in PR #26.
- Full match with shields used at `f6f2d5f` (seed 1, via a `/tmp` script):
  3 shields raised (planets 1, 5 and 2 at ticks 210, 1230 and 3630), a
  no-charge hold refused at tick 3661, a recharge at tick 3600, expiries at
  ticks 1110, 2130 and 4530, 404 shield-hit ticks between 1268 and 4470,
  and a rival win at tick 6560. This verifies the feature runs through a
  match; it is not a balance retune.
- Still weakest (non-blocking, all on 4s, in `BACKLOG.md`): the amber twin
  hull collapses toward one golden sliver at hand size; dense
  contested-world attack-chip clusters take a beat to pair with their
  worlds; the planet-fall shock wave is faint on phone; the default
  whole-map view is tidier than dramatic.
