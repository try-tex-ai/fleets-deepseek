# Round 1 log

Pull requests in this round, in merge order. All were squashed into `main`.

## Pull requests

- **PR #2 — `round-1/core`** (merged `95e4b99`): `package.json`,
  `game/rules/world.js`, `game/ships/basic.js`, `game/ships/index.js`,
  `test/rules.test.js`, `test/determinism.test.js`. Sent back once (below).
- **PR #3 — `round-1/rival`** (merged `25d0d24`): `game/rules/rival.js`
  (`chooseOrders`, `autoOrders`), `test/rival.test.js` (passive loses,
  attentive wins, purity/validity).
- **PR #5 — `round-1/guide`** (merged `7b85139`): `GUIDE.md` rewritten with the
  ship contract, ctx API, rules and a `repair-barge` worked example.
- **PR #4 — `round-1/render`** (merged `7e44c4f`): `game/render.js`,
  `game/theme.js`, `test/render.test.js`. Sent back once (below). A late
  placeholder review after merge found further label collisions; handled as
  PR #8.
- **PR #6 — `round-1/scenes`** (merged `2437df8`): `scenes.json` (`opening`
  tick 0, `battle` tick 4627, `capture` tick 4542) and `test/scenes.test.js`.
- **PR #8 — `round-1/render-fix`** (merged `160ff79`): deterministic
  collision-free count-label layout pass in `game/render.js` and a sampled
  regression scan in `test/render.test.js`. Rescue follow-up to PR #4
  (below).
- **PR #7 — `round-1/interface`** (merged `4d90e83`): `game/index.html`,
  `game/style.css`, `game/main.js` — start, drag orders, rival, end + play
  again, scene step mode.
- **PR #9 — `round-1/selfplay`** (merged `84a48b6`): `test/selfplay.test.js`
  (20 matches on seeds 1-20 with `autoOrders`, all reach a winner within
  36,000 ticks; same-seed replay is deep-equal).
- **PR #10 — `round-1/swarm`** (this PR): round-1 `swarm/NOTES.md`,
  `swarm/BACKLOG.md`, `swarm/LOG.md`; merged by the captain.

## Send-backs

- **PR #2 (`round-1/core`):** sent back once. Combat damage was applied in
  full per opposing fleet instead of split across a side's ships, so splitting
  the same ships into more fleets increased total damage (2x5 vs 1x10 ended
  0 vs 7 after 60 ticks, while 1x10 vs 1x10 ended 4 vs 4). Fixed in commit
  bdb4786 with pooled/split damage and flight + planet split-fleet tests;
  re-reviewed and merged.
- **PR #4 (`round-1/render`):** sent back once. The capped-attacker count pill
  sat a fixed 11px outside the orbital lane and covered an outer glyph for a
  legal 32-ship attack on neutral planet 5. Fixed in commit 0a77236e with a
  transform-aware geometry regression test; re-reviewed and merged. A late
  review after the merge found more collisions; see the rescue line below.

## Rescues

- **PR #8 (`round-1/render-fix`):** rescue follow-up to merged PR #4. The
  post-merge review reproduced count-label collisions on main at seed 1 under
  `autoOrders`: tick 150 (badge/plate), tick 1994 (badge/badge, a flying
  fleet badge over planet 5's count pill), tick 2376 (11 badge/plate and 1
  badge/badge). Replaced independent fixed offsets with one deterministic
  layout pass over every count label and a regression scan of legal states;
  merged.

## Times a person stepped in

- None during round 1. The round itself was requested by the player from
  `BRIEF.md`.

# Round 2 log: touch controls

Pull requests in this round, in merge order. All were squashed into `main`.

## Pull requests

- **PR #11 — `round-2/input`** (merged `73f33a9`): `game/gesture.js`,
  `game/page.js`, `game/main.js`, `test/input.test.js`. Pointer Events for
  mouse and touch, touch sweep sampling, interruption cancels, view
  `touch`/`labelScale`, browser-gesture prevention during a match.
- **PR #12 — `round-2/render-touch`** (merged `a639ec5`): `game/render.js`,
  `game/theme.js`, `test/render.test.js`. Thumb-sized touch hit radius,
  `labelScale` for phone-readable counts, finger-visible drag line/rings,
  default scene and mouse-drag drawing unchanged.
- **PR #13 — `round-2/phone-layout`** (merged `3019f2a`): `game/index.html`,
  `game/style.css`, `test/layout.test.js`. Landscape fit with dynamic
  viewport units and safe areas, no browser scroll/zoom/select/callout,
  legible overlay text and 44 px Play buttons.
- **PR #14 — `round-2/swarm`** (this PR): round-2 `swarm/NOTES.md`,
  `swarm/BACKLOG.md`, `swarm/LOG.md`; merged by the captain and released as
  `round-2`.

## Send-backs

- None during round 2; PRs #11, #12 and #13 were each reviewed and merged
  on their first pass.

## Rescues

- None during round 2.

## Times a person stepped in

- None during the build. The player asked for the touch fix by itself,
  before round 2 of `BRIEF.md`, and said their next message is about how
  the game looks. Test count on a fresh clone of `main` at `3019f2a`:
  `npm test` passed 61 tests (58 top-level plus 3 scene subtests).
