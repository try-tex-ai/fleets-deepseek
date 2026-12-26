/**
 * Fleets world rules: deterministic, headless, fixed-step simulation.
 *
 * This file is plain ECMAScript with no browser access, so it imports and
 * runs in Node. The fixed step is 1/60 s. The same seed and the same orders
 * always produce the same state: the only source of randomness is the seeded
 * PRNG stored in `state.rng` and advanced through `nextRandom(state)`.
 *
 * Exports
 * -------
 * - createMatch({ seed }) -> fresh match state (seed defaults to 1)
 * - step(state, orders)   -> advances exactly one fixed step. Mutates and
 *                            returns state; does nothing once winner(state)
 *                            is non-null.
 * - winner(state)         -> null, or { side: 0|1, why, tick }
 * - canRaiseShield(state, planetId), raiseShield(state, planetId)
 *                         -> shield rules for side 0 (the player)
 * - nextRandom(state)     -> next float in [0, 1) from the state's PRNG
 * - planetById(state, id), planetsOf(state, side), fleetsOf(state, side),
 *   shipsOf(state, side)  -> read-only selectors
 * - TICK_RATE, DT, BOARD, LAUNCH_FRACTION, EVENT_TICKS, SHIELD_TICKS,
 *   SHIELD_RECHARGE_TICKS, SHIELD_START_CHARGES, SHIELD_MAX_CHARGES
 *                          -> rule constants
 *
 * Orders
 * ------
 * `orders` is an array of { from, to } planet ids applied on that step, one
 * entry per source planet. Orders carry no side: the source planet's owner is
 * the side. For each owned source with orbiting ships, every orbiting fleet
 * sends max(1, floor(count * LAUNCH_FRACTION)) ships (half, rounded down,
 * at least one) flying to `to`. Invalid orders (unknown planet, neutral
 * source, from === to, empty source, duplicates handled in array order) are
 * ignored gracefully.
 *
 * Step order
 * ----------
 * 1. Shield recharge: side 0 recovers one charge every SHIELD_RECHARGE_TICKS
 *    steps while below SHIELD_MAX_CHARGES.
 * 2. Production: owned planets advance buildProgress and add ships to orbit.
 * 3. Orders: launches create in-flight fleets.
 * 4. Abilities: each registered ship kind's ability.onTick(state, ctx) runs
 *    once (see game/ships/basic.js for the contract).
 * 5. Movement: in-flight fleets fly straight to their target; hostile fleets
 *    within CONTACT_RADIUS hold and fight, and the survivor flies on. Fleets
 *    reaching their target planet join its orbit there.
 * 6. Flight combat: hostile fleets within CONTACT_RADIUS trade damage.
 * 7. Planet combat: hostile fleets at the same planet fight; attackers wear
 *    down the planet's defence once no defenders orbit it; a planet whose
 *    defence reaches 0 with exactly one side's ships surviving changes hands
 *    and its surviving attackers orbit it (defence resets to maxDefense).
 *    Planet defence does not regenerate on its own.
 * 8. Shield expiry: every active shield loses one tick; a shield raised with
 *    SHIELD_TICKS protects for exactly SHIELD_TICKS steps.
 * 9. Cleanup: dead fleets are removed, fleets at the same planet with the
 *    same owner and kind merge, and planet.ships is resynced.
 * 10. Events older than EVENT_TICKS are pruned.
 *
 * Combat
 * ------
 * Each ship deals its kind's `power` damage per second and needs `power`
 * damage to die. A fleet's total output per step is capped at the sum of its
 * ships' power; that output is shared among the hostile fleets it is in
 * contact with (in flight) or among the other side's fleets at the planet,
 * in proportion to each enemy fleet's power, so every ship on a side deals
 * and takes the same rate. In one fight, ships of the same owner and `power`
 * share a damage pool and losses are spread in proportion to fleet size, so
 * splitting ships into more fleets never changes combat strength.
 *
 * State shape
 * -----------
 * {
 *   tick: 0,                  // fixed steps played so far
 *   seed: 1,                  // seed this match was created with (uint32)
 *   rng: 1,                   // current PRNG state (uint32)
 *   board: { width, height }, // abstract world units, 1000 x 600
 *   planets: [{
 *     id, x, y, radius,       // world units, never screen pixels
 *     owner,                  // 0, 1, or null when neutral
 *     ships,                  // orbiting ships owned by the planet's owner
 *     defense, maxDefense,    // planet health; breaks at 0
 *     buildKind,              // ship kind id this planet builds
 *     buildProgress,          // [0, 1) progress toward the next ship
 *     buildRate,              // ships per second: radius / (BASE_RADIUS * buildTime)
 *     shieldTicks,            // remaining shield ticks; 0 means no shield
 *   }],
 *   fleets: [{
 *     id, owner, kind, count,
 *     x, y,                   // world units
 *     planet,                 // planet id when orbiting/at a planet, else null
 *     target,                 // destination planet id while in flight, else null
 *     angle,                  // orbiter: orbital angle; in flight: heading
 *     pendingDamage,          // fractional damage carried between steps
 *   }],
 *   shieldBank: [             // one entry per side
 *     { charges, rechargeTicks }, // side 0 (player): starts 2, max 3
 *     { charges, rechargeTicks }, // side 1 (rival): always 0, 0
 *   ],
 *   events: [ ... ],          // oldest first; only the last EVENT_TICKS ticks kept
 *   nextFleetId,              // next id to give a new fleet
 * }
 *
 * A fleet orbits when `planet !== null` and flies when `target !== null`.
 * A fleet sitting at a planet owned by someone else is an attacker. An
 * orbiting fleet is owned by the planet's owner; neutral planets have none.
 *
 * Events (all carry `type` and `tick`):
 * - { type: 'launch', planet, owner, count, kind }
 * - { type: 'death', x, y, owner, count }   // ships lost from one fleet
 * - { type: 'capture', planet, previousOwner, newOwner }
 * - { type: 'shieldRaise', planet, owner }
 * - { type: 'shieldHit', planet, owner }    // at most one per planet per step
 *
 * Shields
 * -------
 * Only side 0 can raise shields, on a planet it owns, for one at a time on
 * that planet and while it has a charge (SHIELD_START_CHARGES to start,
 * SHIELD_MAX_CHARGES at most). A shield lasts SHIELD_TICKS steps, halves the
 * incoming damage of the planet owner's orbiting ships in planet combat, and
 * ends early when the planet changes hands. Planet defence and attackers are
 * not shielded, and flight combat is unaffected.
 *
 * Win condition
 * -------------
 * A side wins when the other side has no planets and no ships anywhere
 * (orbiting or in flight). winner(state) returns null until then, or
 * { side: 0|1, why: 'the rival has no planets or ships left', tick }.
 */

import {
  DEFAULT_KIND,
  getShipKind,
  hasShipKind,
  listShipKinds,
} from '../ships/index.js';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const BOARD = Object.freeze({ width: 1000, height: 600 });
export const LAUNCH_FRACTION = 0.5;
export const EVENT_TICKS = 120;
export const SHIELD_TICKS = 900;
export const SHIELD_RECHARGE_TICKS = 3600;
export const SHIELD_START_CHARGES = 2;
export const SHIELD_MAX_CHARGES = 3;

const BASE_RADIUS = 20;
const DEFENSE_PER_RADIUS = 2;
const ORBIT_GAP = 9;
const ORBIT_SPEED = 0.7;
const CONTACT_RADIUS = 9;
const COMBAT_RATE = 1;
const DAMAGE_PER_POWER_PER_STEP = COMBAT_RATE * DT;
const PLANET_DAMAGE_RATE = 1;
const GRID_CELL = 32;
const TAU = Math.PI * 2;

// The map is symmetric under a half-turn about the board centre: planet i and
// planet (8 - i) have equal radius and opposite owners, and the three neutral
// planets sit on the centre line between the two sides.
const MAP_LAYOUT = [
  { id: 0, x: 140, y: 160, radius: 26, owner: 0, ships: 12 },
  { id: 1, x: 105, y: 440, radius: 20, owner: 0, ships: 10 },
  { id: 2, x: 265, y: 300, radius: 16, owner: 0, ships: 8 },
  { id: 3, x: 500, y: 480, radius: 22, owner: null, ships: 0 },
  { id: 4, x: 500, y: 300, radius: 30, owner: null, ships: 0 },
  { id: 5, x: 500, y: 120, radius: 22, owner: null, ships: 0 },
  { id: 6, x: 735, y: 300, radius: 16, owner: 1, ships: 8 },
  { id: 7, x: 895, y: 160, radius: 20, owner: 1, ships: 10 },
  { id: 8, x: 860, y: 440, radius: 26, owner: 1, ships: 12 },
];

export function createMatch({ seed = 1 } = {}) {
  const startSeed = Number(seed) >>> 0;
  const state = {
    tick: 0,
    seed: startSeed,
    rng: startSeed,
    board: { width: BOARD.width, height: BOARD.height },
    planets: [],
    fleets: [],
    shieldBank: [
      { charges: SHIELD_START_CHARGES, rechargeTicks: 0 },
      { charges: 0, rechargeTicks: 0 },
    ],
    events: [],
    nextFleetId: 1,
  };

  for (const spec of MAP_LAYOUT) {
    const maxDefense = Math.round(spec.radius * DEFENSE_PER_RADIUS);
    state.planets.push({
      id: spec.id,
      x: spec.x,
      y: spec.y,
      radius: spec.radius,
      owner: spec.owner,
      ships: 0,
      defense: maxDefense,
      maxDefense,
      buildKind: DEFAULT_KIND,
      buildProgress: 0,
      buildRate: buildRateFor(spec.radius, DEFAULT_KIND),
      shieldTicks: 0,
    });
  }

  for (const spec of MAP_LAYOUT) {
    if (spec.owner !== null && spec.ships > 0) {
      addOrbiting(state, state.planets[spec.id], spec.owner, DEFAULT_KIND, spec.ships);
    }
  }
  syncPlanetShips(state);
  return state;
}

export function step(state, orders = []) {
  if (winner(state)) return state;

  state.tick += 1;

  advanceShieldRecharge(state);
  runProduction(state);
  if (Array.isArray(orders)) {
    for (const order of orders) applyOrder(state, order);
  }
  runAbilities(state);
  moveFleets(state);
  resolveFlightCombat(state);
  resolvePlanetCombat(state);
  advanceShieldTicks(state);
  cleanup(state);
  pruneEvents(state);

  return state;
}

export function winner(state) {
  const alive = [false, false];
  for (const planet of state.planets) {
    if (planet.owner === 0 || planet.owner === 1) alive[planet.owner] = true;
  }
  for (const fleet of state.fleets) {
    if (fleet.count > 0 && (fleet.owner === 0 || fleet.owner === 1)) alive[fleet.owner] = true;
  }
  if (alive[0] && !alive[1]) {
    return { side: 0, why: 'the rival has no planets or ships left', tick: state.tick };
  }
  if (alive[1] && !alive[0]) {
    return { side: 1, why: 'the rival has no planets or ships left', tick: state.tick };
  }
  return null;
}

export function nextRandom(state) {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function planetById(state, id) {
  for (const planet of state.planets) {
    if (planet.id === id) return planet;
  }
  return null;
}

export function planetsOf(state, side) {
  return state.planets.filter((planet) => planet.owner === side);
}

export function fleetsOf(state, side) {
  return state.fleets.filter((fleet) => fleet.owner === side && fleet.count > 0);
}

export function shipsOf(state, side) {
  let total = 0;
  for (const fleet of state.fleets) {
    if (fleet.owner === side && fleet.count > 0) total += fleet.count;
  }
  return total;
}

export function canRaiseShield(state, planetId) {
  if (!state || winner(state)) return false;
  const planet = planetById(state, planetId);
  if (!planet) return false;
  if (planet.owner !== 0) return false;
  if (planet.shieldTicks !== 0) return false;
  const bank = state.shieldBank && state.shieldBank[0];
  if (!bank || !(bank.charges > 0)) return false;
  return true;
}

export function raiseShield(state, planetId) {
  if (!canRaiseShield(state, planetId)) return false;
  const planet = planetById(state, planetId);
  planet.shieldTicks = SHIELD_TICKS;
  state.shieldBank[0].charges -= 1;
  emit(state, {
    type: 'shieldRaise',
    planet: planet.id,
    owner: planet.owner,
  });
  return true;
}

function advanceShieldRecharge(state) {
  const bank = state.shieldBank && state.shieldBank[0];
  if (!bank) return;
  if (bank.charges >= SHIELD_MAX_CHARGES) {
    bank.rechargeTicks = 0;
    return;
  }
  bank.rechargeTicks += 1;
  if (bank.rechargeTicks >= SHIELD_RECHARGE_TICKS) {
    bank.charges = Math.min(SHIELD_MAX_CHARGES, bank.charges + 1);
    bank.rechargeTicks = 0;
  }
}

function advanceShieldTicks(state) {
  for (const planet of state.planets) {
    if (planet.shieldTicks > 0) planet.shieldTicks -= 1;
  }
}

function buildRateFor(radius, kindId) {
  const kind = getShipKind(kindId);
  return radius / (BASE_RADIUS * kind.stats.buildTime);
}

function emit(state, event) {
  state.events.push({ ...event, tick: state.tick });
}

function placeInOrbit(planet, fleet) {
  const distance = planet.radius + ORBIT_GAP;
  fleet.x = planet.x + Math.cos(fleet.angle) * distance;
  fleet.y = planet.y + Math.sin(fleet.angle) * distance;
}

function addFleet(state, spec) {
  const kindId = spec.kind;
  getShipKind(kindId);
  if (spec.owner !== 0 && spec.owner !== 1) {
    throw new Error('Fleet owner must be 0 or 1.');
  }
  if (typeof spec.count !== 'number' || !Number.isFinite(spec.count) || spec.count <= 0) {
    throw new Error('Fleet count must be a positive number.');
  }
  const planetId = spec.planet === undefined ? null : spec.planet;
  const targetId = spec.target === undefined ? null : spec.target;

  if (planetId !== null) {
    const planet = planetById(state, planetId);
    if (!planet) throw new Error(`Unknown planet id ${planetId}.`);
    const fleet = {
      id: state.nextFleetId++,
      owner: spec.owner,
      kind: kindId,
      count: spec.count,
      x: 0,
      y: 0,
      planet: planetId,
      target: null,
      angle: spec.angle === undefined ? nextRandom(state) * TAU : spec.angle,
      pendingDamage: 0,
    };
    placeInOrbit(planet, fleet);
    state.fleets.push(fleet);
    if (planet.owner === fleet.owner) planet.ships += fleet.count;
    return fleet;
  }

  if (typeof spec.x !== 'number' || typeof spec.y !== 'number' || !Number.isFinite(spec.x) || !Number.isFinite(spec.y)) {
    throw new Error('An in-flight fleet needs finite x and y world coordinates.');
  }
  const fleet = {
    id: state.nextFleetId++,
    owner: spec.owner,
    kind: kindId,
    count: spec.count,
    x: spec.x,
    y: spec.y,
    planet: null,
    target: targetId,
    angle: spec.angle === undefined ? 0 : spec.angle,
    pendingDamage: 0,
  };
  state.fleets.push(fleet);
  return fleet;
}

function addOrbiting(state, planet, owner, kindId, count, angle) {
  if (count <= 0) return null;
  for (const fleet of state.fleets) {
    if (
      fleet.planet === planet.id &&
      fleet.owner === owner &&
      fleet.kind === kindId &&
      fleet.count > 0
    ) {
      fleet.count += count;
      if (planet.owner === owner) planet.ships += count;
      return fleet;
    }
  }
  return addFleet(state, { owner, kind: kindId, count, planet: planet.id, angle });
}

function runProduction(state) {
  for (const planet of state.planets) {
    const kindId = hasShipKind(planet.buildKind) ? planet.buildKind : DEFAULT_KIND;
    planet.buildKind = kindId;
    planet.buildRate = buildRateFor(planet.radius, kindId);
    if (planet.owner === null) continue;

    planet.buildProgress += planet.buildRate * DT;
    while (planet.buildProgress >= 1) {
      planet.buildProgress -= 1;
      addOrbiting(state, planet, planet.owner, kindId, 1);
    }
  }
}

function applyOrder(state, order) {
  if (!order || typeof order !== 'object') return;
  const from = planetById(state, order.from);
  const to = planetById(state, order.to);
  if (!from || !to) return;
  if (from.id === to.id) return;
  if (from.owner !== 0 && from.owner !== 1) return;

  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return;
  const dirX = dx / distance;
  const dirY = dy / distance;
  const startDistance = from.radius + ORBIT_GAP;
  const heading = Math.atan2(dirY, dirX);

  const orbiting = state.fleets.filter(
    (fleet) => fleet.planet === from.id && fleet.owner === from.owner && fleet.count > 0,
  );
  for (const fleet of orbiting) {
    const send = Math.max(1, Math.floor(fleet.count * LAUNCH_FRACTION));
    if (send <= 0) continue;
    fleet.count -= send;
    if (from.owner === fleet.owner) from.ships -= send;

    addFleet(state, {
      owner: from.owner,
      kind: fleet.kind,
      count: send,
      x: from.x + dirX * startDistance,
      y: from.y + dirY * startDistance,
      target: to.id,
      angle: heading,
    });
    emit(state, {
      type: 'launch',
      planet: from.id,
      owner: from.owner,
      count: send,
      kind: fleet.kind,
    });
  }
}

function runAbilities(state) {
  for (const kind of listShipKinds()) {
    if (!kind.ability || typeof kind.ability.onTick !== 'function') continue;
    kind.ability.onTick(state, makeAbilityContext(state, kind.id));
  }
}

function makeAbilityContext(state, kindId) {
  return {
    dt: DT,
    tick: state.tick,
    kind: kindId,
    random: () => nextRandom(state),
    planet: (id) => planetById(state, id),
    emit: (event) => emit(state, event),
    addOrbiting: (planetId, owner, count, shipKind) => {
      const planet = planetById(state, planetId);
      if (!planet || !Number.isFinite(count) || count <= 0) return null;
      return addOrbiting(state, planet, owner, shipKind || kindId, count);
    },
    spawnFleet: (spec) => {
      if (!spec || !Number.isFinite(spec.count) || spec.count <= 0) return null;
      return addFleet(state, {
        owner: spec.owner,
        kind: spec.kind || kindId,
        count: spec.count,
        x: spec.x,
        y: spec.y,
        planet: spec.planet,
        target: spec.target,
        angle: spec.angle,
      });
    },
  };
}

function fleetPower(fleet) {
  return fleet.count * getShipKind(fleet.kind).stats.power;
}

function groupFleetsByOwnerAndPower(fleets) {
  const groups = new Map();
  for (const fleet of fleets) {
    const key = fleet.owner + ':' + getShipKind(fleet.kind).stats.power;
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
    }
    group.push(fleet);
  }
  return Array.from(groups.values());
}

// Map of fleet id -> hostile fleets within CONTACT_RADIUS, found through a
// coarse grid so the work stays near O(ships) even with many fleets.
function flightContacts(flights) {
  const grid = new Map();
  for (const fleet of flights) {
    const key = Math.floor(fleet.x / GRID_CELL) + ',' + Math.floor(fleet.y / GRID_CELL);
    let cell = grid.get(key);
    if (!cell) {
      cell = [];
      grid.set(key, cell);
    }
    cell.push(fleet);
  }

  const contactSq = CONTACT_RADIUS * CONTACT_RADIUS;
  const contacts = new Map();
  const link = (a, b) => {
    let list = contacts.get(a.id);
    if (!list) {
      list = [];
      contacts.set(a.id, list);
    }
    list.push(b);
  };

  for (const a of flights) {
    const cx = Math.floor(a.x / GRID_CELL);
    const cy = Math.floor(a.y / GRID_CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const cell = grid.get(gx + ',' + gy);
        if (!cell) continue;
        for (const b of cell) {
          if (b.id <= a.id || b.owner === a.owner) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          if (dx * dx + dy * dy <= contactSq) {
            link(a, b);
            link(b, a);
          }
        }
      }
    }
  }
  return contacts;
}

function moveFleets(state) {
  const flights = state.fleets.filter(
    (fleet) => fleet.planet === null && fleet.target !== null && fleet.count > 0,
  );

  const contacts = flightContacts(flights);

  for (const fleet of flights) {
    if (contacts.has(fleet.id)) continue;
    const target = planetById(state, fleet.target);
    if (!target) continue;
    const speed = getShipKind(fleet.kind).stats.speed;
    const dx = target.x - fleet.x;
    const dy = target.y - fleet.y;
    const distance = Math.hypot(dx, dy);
    const reach = target.radius + ORBIT_GAP;
    const stepLength = speed * DT;

    if (distance <= reach + stepLength) {
      fleet.planet = target.id;
      fleet.target = null;
      fleet.angle = Math.atan2(fleet.y - target.y, fleet.x - target.x);
      placeInOrbit(target, fleet);
    } else {
      const inv = 1 / distance;
      fleet.x += dx * inv * stepLength;
      fleet.y += dy * inv * stepLength;
      fleet.angle = Math.atan2(dy, dx);
    }
  }

  for (const fleet of state.fleets) {
    if (fleet.planet === null || fleet.count <= 0) continue;
    const planet = planetById(state, fleet.planet);
    if (!planet) continue;
    fleet.angle += ORBIT_SPEED * DT;
    if (fleet.angle > TAU) fleet.angle -= TAU;
    placeInOrbit(planet, fleet);
  }
}

function resolveFlightCombat(state) {
  const flights = state.fleets.filter(
    (fleet) => fleet.planet === null && fleet.target !== null && fleet.count > 0,
  );
  const contacts = flightContacts(flights);
  const incoming = new Map();
  for (const fleet of flights) {
    const enemies = contacts.get(fleet.id);
    if (!enemies) continue;
    let enemyPower = 0;
    for (const enemy of enemies) enemyPower += fleetPower(enemy);
    if (enemyPower <= 0) continue;
    // A fleet's output is its own ships' power, shared among the hostile
    // fleets it is in contact with in proportion to each enemy fleet's power,
    // so every ship on a side deals and takes the same rate regardless of how
    // ships are grouped into fleets. Shares stay in raw power units until
    // pooled per group below, which keeps splitting fleets exact.
    const output = fleetPower(fleet);
    for (const enemy of enemies) {
      const share = output * (fleetPower(enemy) / enemyPower);
      incoming.set(enemy.id, (incoming.get(enemy.id) || 0) + share);
    }
  }
  for (const component of contactComponents(flights, contacts)) {
    applyDamageGroups(state, groupFleetsByOwnerAndPower(component), incoming);
  }
}

// One connected group of fleets linked by hostile contact is one fight.
function contactComponents(flights, contacts) {
  const seen = new Set();
  const components = [];
  for (const start of flights) {
    if (seen.has(start.id) || !contacts.has(start.id)) continue;
    const stack = [start];
    const component = [];
    seen.add(start.id);
    while (stack.length > 0) {
      const fleet = stack.pop();
      component.push(fleet);
      for (const other of contacts.get(fleet.id) || []) {
        if (!seen.has(other.id)) {
          seen.add(other.id);
          stack.push(other);
        }
      }
    }
    components.push(component);
  }
  return components;
}

function resolvePlanetCombat(state) {
  for (const planet of state.planets) {
    const present = state.fleets.filter((fleet) => fleet.planet === planet.id && fleet.count > 0);
    if (present.length === 0) continue;

    const side0 = present.filter((fleet) => fleet.owner === 0);
    const side1 = present.filter((fleet) => fleet.owner === 1);
    if (side0.length > 0 && side1.length > 0) {
      let power0 = 0;
      let power1 = 0;
      for (const fleet of side0) power0 += fleetPower(fleet);
      for (const fleet of side1) power1 += fleetPower(fleet);
      const shielded = planet.shieldTicks > 0;
      // Each side deals its total power once per step, split across the other
      // side's fleets in proportion to each fleet's power (equal damage per
      // ship), never once per opposing fleet. A shield halves the incoming
      // damage of the planet owner's orbiting ships only; attackers are
      // unaffected.
      const incoming = new Map();
      for (const fleet of side0) {
        let share = power1 * (fleetPower(fleet) / power0);
        if (shielded && planet.owner === 0) share /= 2;
        incoming.set(fleet.id, share);
      }
      for (const fleet of side1) {
        let share = power0 * (fleetPower(fleet) / power1);
        if (shielded && planet.owner === 1) share /= 2;
        incoming.set(fleet.id, share);
      }
      applyDamageGroups(
        state,
        [...groupFleetsByOwnerAndPower(side0), ...groupFleetsByOwnerAndPower(side1)],
        incoming,
      );
      if (shielded && (planet.owner === 0 || planet.owner === 1)) {
        emit(state, {
          type: 'shieldHit',
          planet: planet.id,
          owner: planet.owner,
        });
      }
    }

    const defenders = present.filter((fleet) => fleet.count > 0 && fleet.owner === planet.owner);
    if (defenders.length > 0) continue;
    const attackers = present.filter((fleet) => fleet.count > 0 && fleet.owner !== planet.owner);
    if (attackers.length === 0) continue;

    let attackPower = 0;
    for (const fleet of attackers) attackPower += fleetPower(fleet);
    if (planet.defense > 0) {
      planet.defense = Math.max(0, planet.defense - attackPower * PLANET_DAMAGE_RATE * DT);
    }
    if (planet.defense <= 0) {
      const sides = new Set(attackers.map((fleet) => fleet.owner));
      if (sides.size === 1) {
        const previousOwner = planet.owner;
        const newOwner = attackers[0].owner;
        planet.owner = newOwner;
        planet.shieldTicks = 0;
        planet.defense = planet.maxDefense;
        planet.buildProgress = 0;
        emit(state, {
          type: 'capture',
          planet: planet.id,
          previousOwner,
          newOwner,
        });
      }
    }
  }
}

// Apply pooled damage to fleets of one owner and one `power` inside a single
// fight. Pooling before flooring losses keeps attrition independent of how
// ships are split into fleets.
function applyDamageGroups(state, groups, incoming) {
  for (const group of groups) {
    let carry = 0;
    let stepPower = 0;
    let totalCount = 0;
    for (const fleet of group) {
      carry += fleet.pendingDamage;
      stepPower += incoming.get(fleet.id) || 0;
      totalCount += fleet.count;
    }
    const stepDamage = stepPower * DAMAGE_PER_POWER_PER_STEP;
    const totalDamage = carry + stepDamage;
    if (totalDamage <= 0 || totalCount <= 0) continue;

    const power = getShipKind(group[0].kind).stats.power;
    let killed = Math.floor(totalDamage / power);
    if (killed > totalCount) killed = totalCount;
    const remainder = killed >= totalCount ? 0 : totalDamage - killed * power;

    for (const fleet of group) fleet.pendingDamage = 0;

    if (killed > 0) {
      const shares = [];
      let assigned = 0;
      for (const fleet of group) {
        const exact = (killed * fleet.count) / totalCount;
        const lost = Math.min(fleet.count, Math.floor(exact));
        shares.push({ fleet, lost, fraction: exact - lost });
        assigned += lost;
      }
      let leftover = killed - assigned;
      if (leftover > 0) {
        const order = shares
          .slice()
          .sort((a, b) => b.fraction - a.fraction || a.fleet.id - b.fleet.id);
        for (const share of order) {
          if (leftover <= 0) break;
          if (share.lost < share.fleet.count) {
            share.lost += 1;
            leftover -= 1;
          }
        }
      }
      for (const share of shares) {
        if (share.lost <= 0) continue;
        const fleet = share.fleet;
        fleet.count -= share.lost;
        emit(state, {
          type: 'death',
          x: fleet.x,
          y: fleet.y,
          owner: fleet.owner,
          count: share.lost,
        });
      }
    }

    if (remainder > 0) {
      for (const fleet of group) {
        if (fleet.count > 0) {
          fleet.pendingDamage = remainder;
          break;
        }
      }
    }
  }
}

function cleanup(state) {
  if (state.fleets.some((fleet) => fleet.count <= 0)) {
    state.fleets = state.fleets.filter((fleet) => fleet.count > 0);
  }
  mergeFleetsAtPlanets(state);
  syncPlanetShips(state);
}

function mergeFleetsAtPlanets(state) {
  const kept = new Map();
  const merged = [];
  for (const fleet of state.fleets) {
    if (fleet.planet === null) {
      merged.push(fleet);
      continue;
    }
    const key = fleet.planet + ':' + fleet.owner + ':' + fleet.kind;
    const first = kept.get(key);
    if (!first) {
      kept.set(key, fleet);
      merged.push(fleet);
      continue;
    }
    first.count += fleet.count;
    first.pendingDamage += fleet.pendingDamage;
  }
  state.fleets = merged;
}

function syncPlanetShips(state) {
  for (const planet of state.planets) planet.ships = 0;
  for (const fleet of state.fleets) {
    if (fleet.planet === null || fleet.count <= 0) continue;
    const planet = planetById(state, fleet.planet);
    if (planet && planet.owner === fleet.owner) planet.ships += fleet.count;
  }
}

function pruneEvents(state) {
  const cutoff = state.tick - EVENT_TICKS;
  let drop = 0;
  while (drop < state.events.length && state.events[drop].tick < cutoff) drop += 1;
  if (drop > 0) state.events.splice(0, drop);
}
