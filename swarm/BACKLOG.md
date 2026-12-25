# Backlog

## Round 2 (from BRIEF.md)

- Pick eight ship kinds and write down what each one is for before anyone
  builds one. One task per kind, one file in `game/ships/` plus one line in
  `game/ships/index.js` (see `GUIDE.md`).
- Give the match a clear way to choose ships (whatever the Captain finds
  clearest); update the page/renderer/rules only as needed for that choice.
- `npm test` must play every kind against the basic ship, 30 matches each with
  the same spending, and fail if a kind wins fewer than 25% or more than 75%.
- Keep the split-fleet combat tests (flight and planet) when kinds share a
  planet; different kinds will not merge, so any over-count bug will show.

## Round 3

- Whatever the player asks for once they have played round 1.

## Small polish noticed in round 1 (not required for round 1)

- Make `winner(state).why` say which side ran out instead of calling the
  beaten side "the rival"; the page currently rewrites it for side 1 wins.
- The `view` passed to a ship's `draw` is documented as `{ color, outline,
  tick }` in `GUIDE.md`, but `game/ships/basic.js`'s contract comment only
  guarantees `{ color, tick }`; align the comments (it works today because
  `basic.js` reads `view.outline`).
- The capture flash is present but subtle; consider making a planet changing
  hands read even more strongly at a glance.
- All seeds currently produce the same match (the rival is state-determined
  and does not draw on the seeded PRNG); consider symmetric seeded variety
  later if the player wants different openings.
- Not in round 1 by design: sound, more maps, a settings page.
- The rival's numbers (cadence 120, stagger 60, home guard 7) were tuned on
  three matches; changing any of them means re-running passive, attentive and
  self-play matches (see `/knowledge_base/fairness.md`).
