# How to add a ship kind

A ship kind is one ES module in `game/ships/` plus one import and one line in
`game/ships/index.js`. Nothing else changes: the rules in
`game/rules/world.js` read `stats` and call `ability.onTick(state, ctx)`
generically, and the renderer calls `draw(ctx, ship, view)` generically.

The contract is also written at the top of `game/ships/basic.js`, which is the
reference implementation. `game/ships/index.js` validates every registered
kind as soon as it is imported.

## The two steps

1. Create `game/ships/<id>.js`. Everything about the kind lives in that one
   file: its numbers, its one ability, and how it is drawn.
2. In `game/ships/index.js`, import it and add it to `SHIP_LIST` (one import
   and one list entry):

   ```js
   import * as basic from './basic.js';
   import * as example from './example.js';

   export const SHIP_LIST = [basic, example];
   ```

Nothing else changes. Do not edit `world.js`, `rival.js`, the tests, scenes,
or the renderer to special-case a kind. A new kind is available by id through
`getShipKind(id)`, `hasShipKind(id)` and `listShipKinds()`; choosing what a
planet builds is separate — `createMatch` starts planets with
`buildKind: DEFAULT_KIND` (`'basic'`), and production builds whatever
`planet.buildKind` names.

## The module contract

Every file `game/ships/<id>.js` must export these five names:

### `id`

A lowercase string of letters, digits and dashes (`/^[a-z0-9-]+$/`). It must
match the filename (`game/ships/<id>.js`) and is the key in `SHIP_KINDS`.
Duplicate ids are rejected at load. For example:

```js
export const id = 'basic';
```

### `name`

A non-empty, plain-English name that says what the ship does, such as
`'Fighter'`. Never use a name from another game, film or book; name the kind
for what it does.

```js
export const name = 'Fighter';
```

### `stats`

An object with four fields, all positive finite numbers. `validateShipKind`
rejects anything else and names the bad field.

```js
export const stats = {
  buildTime: 1.5,
  speed: 55,
  power: 1,
  radius: 3.2,
};
```

- `buildTime` — seconds for a base-radius planet (radius `20`) to build one
  ship. A planet's build rate is `planet.radius / (20 * buildTime)` ships per
  second, so larger planets build faster in proportion and smaller ones
  slower. Owned planets build `planet.buildKind`; neutral planets do not
  build.
- `speed` — world units per second while flying. Orbiting fleets move at the
  fixed orbit rate (`0.7` rad/s), not this speed. The rival reads `speed` to
  estimate travel time.
- `power` — combat power and health in one number: one ship deals `power`
  damage per second and needs `power` damage to die. Combat runs at rate `1`,
  so a `power: 1` ship dies to a `power: 1` attacker in one second, and a
  fleet of `count` ships has `count * power` total power. The rival also reads
  `power` to weigh fleets.
- `radius` — drawn size in world units. Use it in `draw`; the world rules do
  not use it for combat or collision.

### `ability`

`{ id, onTick(state, ctx) }`. `id` is a short non-empty string (for no special
ability, `'none'`). `onTick(state, ctx)` is the kind's one ability. A kind
with no special ability exports a no-op:

```js
export const ability = {
  id: 'none',
  onTick(state, ctx) {},
};
```

See **Abilities** below for when it runs and what `ctx` provides.

### `draw(ctx, ship, view)`

`function draw(ctx, ship, view)` draws ONE ship, centred at the origin
`(0, 0)` with its nose along `+x`. The renderer has already applied
`translate`, `rotate` and `scale`, so draw in local coordinates and do not
move to the fleet's world `x`/`y`. Size the drawing from `stats.radius`.

- `ctx` is a Canvas 2D context (`CanvasRenderingContext2D` or anything with
  the same 2D calls). Use plain Canvas 2D calls only.
- `ship` is the fleet record from the world state (`id`, `owner`, `kind`,
  `count`, `x`, `y`, `planet`, `target`, `angle`, `pendingDamage`). Draw one
  ship for the kind; do not draw `ship.count` copies.
- `view` has `{ color, outline, tick }`: the owner's colour, the outline
  colour, and the current tick. Default missing fields defensively, as
  `game/ships/basic.js` does, since the contract comment only guarantees
  `color` and `tick`.
- Keep the canvas state balanced with `save()`/`restore()`. Give each kind a
  distinct silhouette as well as colour, so a colour-blind player can tell
  kinds apart.
- Use `view.tick` for any animation, never `Math.random()` or a clock, so the
  same scene and tick always draw the same picture.

> **Two different `ctx` objects.** In `ability.onTick(state, ctx)`, `ctx` is
> the ability context built by `world.js` (`ctx.dt`, `ctx.planet`, ...). In
> `draw(ctx, ship, view)`, `ctx` is a Canvas 2D context. Do not mix them.

## Abilities

`ability.onTick(state, ctx)` runs once per tick for **every** registered kind,
in `SHIP_LIST` order, even if no ship of that kind exists. It runs after
production and orders and before movement, flight combat and planet combat
(step 3 of `step()` in `game/rules/world.js`). A fleet added or spawned by an
ability can therefore move and fight in the same tick. By the time it runs,
this tick's production and orders have already happened, so an order may
already have launched half of a planet's orbiting ships.

Rules for `onTick`:

- It runs for both sides, not per ship. Use `ctx.kind` to know which kind's
  hook is running, and scan `state.fleets` (for `fleet.kind === ctx.kind`) and
  check `fleet.owner` / `planet.owner` to scope the effect.
- It must be self-contained. Do not rely on another kind's hook having run
  first (or not having run): kinds run in `SHIP_LIST` order.
- It must be deterministic: the same seed and orders must give the same match
  every time. Derive timing from `ctx.tick` (60 ticks = 1 second; for example,
  `ctx.tick % 180 === 0` is every 3 seconds) and randomness from
  `ctx.random()`. Never use `Math.random()`, `Date`, `performance`, timers, or
  mutable module-level state (a module stays loaded across matches).
- It must import and run in Node with no `document`, `window` or canvas.
- Prefer the `ctx` helpers when adding ships or fleets so ids, orbit positions
  and `planet.ships` stay consistent. You may read and mutate documented state
  (such as `planet.defense`); changing `planet.ships` alone does not create
  ships, because cleanup resyncs it from the orbiting fleets every tick.

### The `ctx` API

Per kind per tick, `world.js` builds `ctx` with:

- `ctx.dt` — the fixed step, `1 / 60` second.
- `ctx.tick` — the current tick (`state.tick`); 60 ticks per second.
- `ctx.kind` — id of the registered kind whose `onTick` is running.
- `ctx.random()` — next float in `[0, 1)` from the match's seeded PRNG;
  advances `state.rng`. Use this instead of `Math.random()`.
- `ctx.planet(id)` — the planet record from `state.planets`, or `null` if
  `id` is unknown.
- `ctx.addOrbiting(planetId, owner, count, kindId?)` — adds `count` ships
  orbiting `planetId` for `owner` (`0` or `1`). `kindId` defaults to
  `ctx.kind`. If a fleet of the same planet, owner and kind already orbits
  there, its `count` is increased; otherwise a new orbiting fleet is created
  at a seeded random `angle`. If the planet belongs to `owner`,
  `planet.ships` increases too; on another side's or a neutral planet those
  ships are attackers. Returns the fleet, or `null` if the planet is missing
  or `count` is not a positive finite number.
- `ctx.spawnFleet({ owner, count, x, y, planet, target, kind, angle })` —
  creates a new fleet. Required: `owner` (`0` or `1`) and `count` (positive
  finite; use whole ships). `kind` defaults to `ctx.kind` and must be a
  registered id. To place a fleet in orbit, pass `planet` (a planet id);
  `x`/`y` are then not needed and `angle` defaults to a seeded random orbital
  angle. To place a fleet in flight, omit `planet` and pass finite `x`, `y`
  and normally `target`; `angle` defaults to `0` (movement computes the
  heading). Returns the new fleet, or `null` for a non-positive count. Throws
  if `owner` is not `0`/`1`, if `kind` or `planet` is unknown, or if a flying
  fleet lacks finite `x`/`y`. A fleet with `planet === null` and `target === null`
  neither moves nor fights.
- `ctx.emit({ type, ... })` — pushes `{ ...event, tick: state.tick }` onto
  `state.events`. Core event types are `launch`, `death` and `capture`; a
  kind may emit its own type, kept small and deterministic. Events older than
  `EVENT_TICKS` (120 ticks, 2 seconds) are pruned.

### State, units and step order

State fields a ship will touch:

- **Planet:** `id`, `x`, `y`, `radius`, `owner`, `ships`, `defense`,
  `maxDefense`, `buildKind`, `buildProgress`, `buildRate`.
  - `owner` is `0`, `1`, or `null` when neutral.
  - `ships` is the number of orbiting ships owned by `planet.owner`; cleanup
    resyncs it from the orbiting fleets.
  - `defense` / `maxDefense` are planet health. Attackers wear `defense` down
    once no defenders orbit; at `0`, if exactly one side's attackers survive,
    the planet changes hands, `defense` resets to `maxDefense` and
    `buildProgress` resets to `0`. Planet defense does not regenerate on its
    own (an ability may change that).
  - `buildKind` is the ship kind id the planet builds; `buildProgress` is
    `[0, 1)`; `buildRate` is ships per second.
- **Fleet:** `id`, `owner`, `kind`, `count`, `x`, `y`, `planet`, `target`,
  `angle`, `pendingDamage`.
  - `owner` is `0` or `1`; `kind` is a registered kind id; `count` is the
    number of ships in the fleet.
  - `x`, `y` are world units. A fleet orbits when `planet !== null` (and
    `target === null`); it flies when `planet === null` and `target !== null`.
    `angle` is the orbital angle while orbiting and the heading while flying.
  - A fleet sitting at a planet owned by someone else is an attacker. Fleets
    at the same planet with the same owner and kind merge during cleanup.

Units: positions, radii and speed are world units on the `1000 x 600` board;
time is seconds at 60 ticks per second (`ctx.dt = 1 / 60`); `buildTime` is in
seconds; `power` is damage per second and health; `defense` / `maxDefense` are
raw health; `count` / `ships` are ship counts.

Step order in `step(state, orders)`:

1. Production: owned planets advance `buildProgress` and add ships to orbit.
2. Orders: each `{ from, to }` launches `max(1, floor(count * 0.5))` ships
   from every orbiting fleet at the owned source.
3. Abilities: every registered kind's `ability.onTick(state, ctx)` runs once.
4. Movement: flights fly toward their target at `stats.speed`; orbiting fleets
   circle their planet; arriving fleets join orbit.
5. Flight combat: hostile fleets within contact distance trade damage.
6. Planet combat: hostile fleets at the same planet fight; attackers wear
   down planet defense; a planet may change hands.
7. Cleanup: dead fleets are removed, fleets of the same owner and kind at one
   planet merge, and `planet.ships` is resynced.
8. Events older than `EVENT_TICKS` are pruned.

In combat, a ship deals its `power` damage per second and needs its `power` in
damage to die. Damage is pooled per owner and power and split across hostile
fleets in proportion to their power, so splitting the same ships into more
fleets does not change attrition.

## Rules for a kind

- **One ability** that changes when and where you would send the kind.
  `basic` (Fighter) has no special ability and is the baseline.
- **Balanced:** no kind beats every other, and none is useless. BRIEF.md's
  round-2 check plays every kind against the `basic` ship for 30 matches at
  equal spending and fails if its win rate is below 25% or above 75%. Tune
  `stats` and the ability; do not change the rules engine for one kind.
- **Ours alone:** no art, sound or font files, and no libraries. Draw
  everything in code with Canvas 2D. No name from another game, film or book —
  name the kind for what it does.
- **Node-safe:** the module must import in Node with no `document`, `window`
  or canvas. `draw` is only called later with a 2D context.
- **Deterministic:** no `Math.random()`, wall clock, timers, or mutable
  module-level state. Use `ctx.tick` and `ctx.random()`.
- **Self-contained:** keep everything about the kind in its one file. Do not
  import `game/rules/world.js` from a ship module; `world.js` imports
  `game/ships/index.js`, so that would be a circular import.
- **Nothing else changes** (BRIEF.md): only the new file in `game/ships/` and
  its import plus `SHIP_LIST` line in `game/ships/index.js`.

## Worked example (not in the repo)

`repair-barge` is a complete example kind: a slow support craft whose ability
mends planet defense. **It is an example and is NOT added to this
repository.** The registry test fails on any file in `game/ships/` that is
not registered, so do not copy this into `game/ships/` unless you are actually
adding that kind.

`game/ships/repair-barge.js`:

```js
/**
 * Repair Barge — example ship kind (not part of the repository).
 * Every 3 seconds, an owned planet with at least one Repair Barge orbiting it
 * restores 2 planet defense, up to maxDefense.
 */

export const id = 'repair-barge';
export const name = 'Repair Barge';

export const stats = {
  buildTime: 2.4,
  speed: 35,
  power: 1.4,
  radius: 5.5,
};

const PULSE_TICKS = 180; // 3 seconds at 60 ticks/second
const MEND_PER_PULSE = 2;

export const ability = {
  id: 'shield-mend',
  onTick(state, ctx) {
    if (ctx.tick % PULSE_TICKS !== 0) return;

    for (const planet of state.planets) {
      if (planet.owner === null) continue;
      if (planet.defense >= planet.maxDefense) continue;

      let hasBarge = false;
      for (const fleet of state.fleets) {
        if (
          fleet.kind === ctx.kind &&
          fleet.owner === planet.owner &&
          fleet.planet === planet.id &&
          fleet.count > 0
        ) {
          hasBarge = true;
          break;
        }
      }
      if (!hasBarge) continue;

      const healed = Math.min(MEND_PER_PULSE, planet.maxDefense - planet.defense);
      planet.defense += healed;
      ctx.emit({
        type: 'mend',
        planet: planet.id,
        owner: planet.owner,
        amount: healed,
      });
    }
  },
};

export function draw(ctx, ship, view) {
  const r = stats.radius;
  const color = (view && view.color) || '#e8f1ff';
  const outline = (view && view.outline) || '#0b1020';

  ctx.save();

  ctx.beginPath();
  ctx.moveTo(r * 1.1, r * 0.75);
  ctx.lineTo(-r * 1.2, r * 0.9);
  ctx.lineTo(-r * 1.2, -r * 0.9);
  ctx.lineTo(r * 1.1, -r * 0.75);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, r * 0.25);
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(r * 1.1, 0);
  ctx.lineTo(r * 1.55, 0);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, -r * 0.35);
  ctx.lineTo(0, r * 0.35);
  ctx.moveTo(-r * 0.35, 0);
  ctx.lineTo(r * 0.35, 0);
  ctx.stroke();

  ctx.restore();
}
```

Register it with this import and list entry in `game/ships/index.js`:

```js
import * as basic from './basic.js';
import * as repairBarge from './repair-barge.js';

export const SHIP_LIST = [basic, repairBarge];
```

The example shows cadence from `ctx.tick` (`180` ticks = 3 seconds), scanning
`state.fleets` for `ctx.kind`, scoping the effect to planets owned by the
fleet's side, clamping `planet.defense` to `maxDefense`, emitting a small
event with `ctx.emit`, and a blocky silhouette distinct from the Fighter's
pointed one. It uses no randomness; if your ability does, get it from
`ctx.random()`.

## Checking your work

- Run `npm test` (which runs `node --test`; Node 22+, no packages installed).
  Everything must pass, and `node --test` must pass.
- The registry test in `test/rules.test.js` fails if:
  - a `.js` file in `game/ships/` (other than `index.js`) is not registered,
    or its exported `id` does not match the filename;
  - a registered kind breaks the contract: bad or missing `id`, `name`,
    `stats` (all four positive finite numbers), `ability` / `ability.id` /
    `ability.onTick`, or `draw`.
  The error messages say what to fix.
- `basic.draw` is called in `test/rules.test.js` with a bare recording 2D
  context and no browser, so keep your `draw` to plain Canvas 2D calls and do
  not depend on browser globals or DOM.
- The determinism tests run scripted matches twice and compare state, and
  guard against `Math.random`, `Date.now` and `performance.now`; an ability
  that breaks determinism will show up there.
- Reminder from BRIEF.md: adding a ship changes nothing else — one file in
  `game/ships/` and its import plus `SHIP_LIST` line in `game/ships/index.js`.
