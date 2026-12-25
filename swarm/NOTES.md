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
