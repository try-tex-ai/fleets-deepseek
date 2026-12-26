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

# Round 3 log: worth stopping to watch

Pull requests in this round, in merge order. All were squashed into `main`.

## Pull requests

- **PR #16 — `round-3/flight`** (merged `3b215fb`): `game/draw/flight.js`,
  `game/theme.js` (`PLANET_DRAW_SCALE`), `game/render.js`, `game/page.js`,
  `test/flight.test.js`, `test/input.test.js`, `test/render.test.js`.
  Lasting ship bodies with bounded pursuit motion, exact counts and a
  400-body cap, post-win stepping, simple-look integration and scene
  `look`; flight at `c82149d`.
- **PR #17 — `round-3/renderer`** (merged `0961eb4`): `game/draw/index.js`,
  `worlds.js`, `ships.js`, `marks.js`, `game/page.js`, `game/index.html`,
  `game/style.css`, `game/theme.js`, `test/render-engine.test.js`,
  `test/render-webgl.test.js`. WebGL2 look from `look/look-deepseek` wired
  to the real match, resolution tiers, `?dots=full`, warm-up, reduced
  motion, `?look=simple`, context-loss fallback, camera and `look`.
- **PR #18 — `round-3/ships`** (merged `a6beb19`): `game/draw/ships.js`,
  `test/draw-ships.test.js`. Designed blue swept-wing and amber twin hulls,
  soft wakes, bolts with impact flashes, clear deaths; close-fight phone
  ring clump cleared.
- **PR #19 — `round-3/worlds`** (merged `ebf9532`): `game/draw/worlds.js`,
  `test/draw-worlds.test.js`. Nine surface-distinct worlds, owner lights,
  attack scars, ~3 s planet falls (last 4 s with camera lean-in), deep
  layered sky, camera rules.
- **PR #20 — `round-3/marks`** (merged `e5065ba`): `game/draw/marks.js`,
  `test/draw-marks.test.js`, `game/page.js`, `test/input.test.js`. Dark
  edge counts, owner colour+shape, attacks/defense, You/Rival score,
  drag; flying numbers hold one fixed offset and pass over everything,
  planet numbers stay still; phone label cap lowered to 1.4 and badge
  proportions trimmed.
- **PR #23 — `round-3/drag-line`** (merged `bafbca0`): `game/draw/marks.js`,
  `test/draw-marks.test.js`. Bold outlined/haloed drag beams, start nodes,
  notched arrowheads and mid-line arrows, target double reticle with
  crosshair, source rings and per-source send counts, drawn last.
- **PR #24 — `round-3/swarm`** (this PR): round-3 `swarm/NOTES.md`,
  `swarm/BACKLOG.md`, `swarm/LOG.md`; merged by the captain and released
  as `round-3`.

## Send-backs

- **PR #16 (`round-3/flight`):** `art-director` sent back head `319442f` at
  Flight 1/5: launch had 7 of 26 departing ships pass inside planet 6's
  drawn disc; tick 5350 had the 26-ship fleet in knots (1.4 world units
  between closest centres); opening planet 7 had a ship vanish behind and
  reappear on the face between ticks 310-312. The fix sessions ran out of
  budget; commit `c82149d` kept every orbit ring clear of its world, and
  the player then played `c82149d` and accepted movement ("movement is
  good"), so the PR merged at `c82149d` as `3b215fb`.
- **PR #17 (`round-3/renderer`):** `art-director` sent back head `3d94f1c`
  with Read at a glance 2/5: flying/planet count badges jumped sides
  (`launch` 3->4 fleet 26 ~220 px; 8->9 fleet 26 and planet 6's 27 swapped
  sides; `battle` 2->3 blue 10 hopped) and close-fight phone deaths at
  60.10/60.60 s were ring-heavy. Both findings were in files owned by the
  step-3 tasks; the renderer merged on its 4/5 bring-over scores (Stop and
  look, Weight, One place, Ships) so step 3 could land, and PR #18 and
  PR #20 cleared the two findings before the whole-game pass.

## Rescues

- **PR #16 (`round-3/flight`):** the first flight session ran out of its
  budget without pushing; a second stopped by a person left WIP commit
  `4516b19` on `round-3/flight-second-try` (no PR); a retry with a
  prescribed bounded pursuit model built PR #16;
  after the art-director send-back, a fix session ran out of budget and
  another was cancelled when the player said stop movement tuning. Commit
  `c82149d` fixed the ring clearance and the player accepted it.
- No other rescues in round 3.

## Times a person stepped in

- The player played PR #16 at `c82149d` and said "movement is good"; the
  player later said "stop the movement tuning", so the flight session was
  cancelled and movement froze at `3b215fb` (the player's word over the
  art-director's flight score).
- The player said the round-1 simple look was "very abstract and not cool"
  and wanted the look from the earlier contest; round 3 brought over
  `look/look-deepseek` and went further.
- The player reported flying numbers jumping: "the numbers are jumping
  around a lot as the fleets fly across the screen".
- The player reported phone numbers "enormous and take up the entire board
  on phone on landscape"; the label cap became 1.4x and badges were made
  smaller than their worlds.
- The player reported numbers "get stuck and wobbly. can they just pass
  through?"; flying fleet numbers became a fixed-offset pass-through, and
  the player later said "these are great now".
- The player asked for the drag line "more prominent ... shows you where
  the ships will go" (PR #23), and said the game is "quite hard to win,
  but that's okay. i enjoy it" (rival/difficulty unchanged).
- The player asked for round 4: "can we press and hold to raise defensive
  shields"; rules PR #21 and input PR #22 were started beside round 3 and
  held for merge after the round-3 release; shield drawing is next.
- Fresh clone of `main` at `bafbca0`: `npm test` passed 130 tests, no
  failures. `art-director` whole-game pass on `e5065ba`: all six scores 4,
  nothing under 4.

# Round 4 log: press-and-hold shields

Pull requests in this round, in merge order. All were squashed into `main`.

## Pull requests

- **PR #21 — `round-4/shields-rules`** (merged `f33286c`):
  `game/rules/world.js`, `test/shields.test.js`. Player-only defensive
  shields: half-second raise consumed from two starting charges (max three,
  one back every 60 s), 15 s duration, half damage to orbiting defenders,
  one per planet, `shieldRaise`/`shieldHit` events, no rival shields.
- **PR #22 — `round-4/shields-input`** (merged `1b8d378`):
  `game/gesture.js`, `game/page.js`, `game/index.html`, `scenes.json`,
  `test/input.test.js`, `test/scenes.test.js`. Press-and-hold on an owned
  planet, `view.hold` progress/refusal, early release and slop-drag rules,
  interruption cancels, mouse and touch, start-screen wording, and the
  fixed `shield` scene (seed 1, planet 2 raised at tick 2370, scene tick
  2490). Sent back once (below).
- **PR #25 — `round-4/shield-look`** (merged `30df67c`):
  `game/draw/marks.js`, `game/render.js`, `test/draw-marks.test.js`,
  `test/render.test.js`. Raised bubble, shrinking duration arc, seconds
  readout, paced shield hits, hold/refusal ring, three-slot SHIELD bank
  and recharge fill, and the simple fallback. Art-director passed the
  `shield` scene at `4956420` (4/4/4/4); the whole-game watch at `30df67c`
  scored all six 4 and found two shield-specific polish items.
- **PR #26 — `round-4/shield-polish`** (merged `f6f2d5f`): the same four
  files. Ring-attached shield clock capsule, attack badges cleared off the
  shielded rim, whole-bubble hit throb/halo/spark, reduced-motion steady
  flare, and the zoomed close-up spark-clearance fix. Sent back once
  (below).
- **PR #27 — `round-4/swarm`** (this PR): round-4 `swarm/NOTES.md`,
  `swarm/BACKLOG.md`, `swarm/LOG.md`; merged by the captain and released
  as `round-4`.

## Send-backs

- **PR #22 (`round-4/shields-input`):** sent back once at head `6cdcff3`
  because its `shield` scene at tick 4510 showed planet 6 after capture;
  fixed at `5d03651` by moving the scene to planet 2 at tick 2490 and
  stepping the whole motion window; merged as `1b8d378`.
- **PR #26 (`round-4/shield-polish`):** sent back once by
  `deepseek-reviewer` at head `a34ca95` because the new hit-spark clearance
  mixed map-space rim points with screen-space badge rects, sending the
  spark through the `-15` attack badge in a zoomed close-up; fixed at
  `50f561d` with screen-space bearing, zoom-scaled reach and a zoomed
  close-up test; merged as `f6f2d5f`.

## Rescues

- No coder task needed a rescue in round 4. The previous captain session
  spent its 20-task budget before the shield drawing could be issued; this
  session issued the drawing and polish work without reissuing a failed
  task.

## Times a person stepped in

- The player asked for round 4: "can we press and hold to raise defensive
  shields", with a half-second hold, 15-second shield, half damage, 2
  charges to start, max 3, one back every 60 s, no rival shields, unchanged
  difficulty, and mouse plus landscape-phone operation. The player also
  kept the existing count numbers and flight frozen.
- The operator asked for round 4 to finish with few whole tasks, a scene,
  art-director 4 or more, a whole match watched with shields used, and a
  live release.
- Fresh clone of `main` at `f6f2d5f`: `npm test` passed 166 tests, no
  failures. Final `art-director` whole-game watch at `f6f2d5f`: all six
  scores 4, nothing under 4; full seed-1 match with shields used reached a
  winner at tick 6560.
