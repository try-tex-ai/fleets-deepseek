# Backlog

## Round 3 look — non-blocking findings (all scored 4; still open at f6f2d5f)

From `art-director` on main `e5065ba` / `e5065ba`+drag line:

- `game/draw/ships.js`: the amber twin hull does not read at phone size
  (close-fight phone, ~59.5-60.1 s): at ~14 px it reads as one golden dart
  with triple trails; make two unmistakable prongs with a visible dark gap,
  readable with colour removed.
- `game/draw/worlds.js`: the planet fall's outward shock wave is too quiet
  on the map/phone view (planet-falls phone 94.7 s, strip cells 8-10);
  make a broad bright front roll across the dust and visibly rock near
  hulls while keeping one held moment.
- `game/draw/marks.js`: dense contested-world attack-chip clusters still
  read as a pile of pointed counts before the eye pairs them to their world
  (final watch at `f6f2d5f`, `crowd-phone` 66.00-67.20 s, ticks 3960-4032,
  and tick-4200 `battle-phone`); keep world counts ring-anchored and push
  attackers clearly outboard with stronger grouping. The shield clock
  capsule is distinct after PR #26.
- Default whole-map view is tidier than dramatic: worlds 60-110 px and
  ships 20-26 px make the fight at planet 4 a golden swarm around a small
  world; the sky's far-off depth barely shows; ownership rings are louder
  than the worlds; at 410 px wide the HUD is ~7 px tall; the last-planet
  strip ends before the end screen.

## BRIEF.md round 2 (eight ship kinds) — waiting on the player

Round 3 (the look) took this round's place as `BRIEF.md` says; the player
has not asked for the eight ship kinds again. Scope when they do:

- Pick eight ship kinds and write down what each one is for before anyone
  builds one. One task per kind, one file in `game/ships/` plus one line in
  `game/ships/index.js` (see `GUIDE.md`).
- Give the match a clear way to choose ships (whatever the Captain finds
  clearest); update the page/renderer/rules only as needed for that choice.
- `npm test` must play every kind against the basic ship, 30 matches each with
  the same spending, and fail if a kind wins fewer than 25% or more than 75%.
- Keep the split-fleet combat tests (flight and planet) when kinds share a
  planet; different kinds will not merge, so any over-count bug will show.

## Phone polish noticed in round 2 (not required this round)

- Portrait orientation is not designed: the 16:9 stage letterboxes in
  portrait. The player asked for landscape, so only landscape is fitted.
- The WebGL look now draws the battle at up to 1600x900 (and `?dots=full`
  at screen dots) and marks at screen dots; the simple fallback backing is
  still 1280x720 and may look soft on very high-DPI phones.
- Touch is tested in Node with a DOM/canvas stub and at 1280x720 pictures;
  a real-phone smoke test (call or second finger, browser chrome, notch)
  is still worth doing by a person.
- Pointer type `pen` is ignored (only mouse and touch start a drag); it
  could share the touch path if someone uses a stylus.

## Small polish noticed in round 1 (not required for round 1)

- Make `winner(state).why` say which side ran out instead of calling the
  beaten side "the rival"; the page currently rewrites it for side 1 wins.
- The `view` passed to a ship's `draw` is documented as `{ color, outline,
  tick }` in `GUIDE.md`, but `game/ships/basic.js`'s contract comment only
  guarantees `{ color, tick }`; align the comments (it works today because
  `basic.js` reads `view.outline`).
- All seeds currently produce the same match (the rival is state-determined
  and does not draw on the seeded PRNG); consider symmetric seeded variety
  later if the player wants different openings.
- Not in round 1 by design: sound, more maps, a settings page.
- The rival's numbers (cadence 120, stagger 60, home guard 7) were tuned on
  three matches; changing any of them means re-running passive, attentive and
  self-play matches (see `/knowledge_base/fairness.md`).
