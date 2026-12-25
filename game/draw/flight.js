/**
 * Flight bodies for Fleets.
 *
 * This layer sits between the rules and the drawing. It only reads a match
 * state; the rules remain the authority for ownership, counts, combat and
 * victory. Each living body has a lasting number, a position, speed, heading,
 * bank and a small state machine. Bodies are deterministic from the match seed
 * and their own number, and stepping is fixed at the rules' 1/60 s tick.
 *
 * Public API
 * ----------
 * - createFlight(state) -> flight
 *     Build the initial bodies from a match state. `flight.tick` starts at
 *     state.tick and the flight has no browser side effects.
 * - stepFlight(flight, state) -> flight
 *     Advance every body by one 1/60 s tick. If state.tick has advanced, the
 *     flight first reconciles bodies with the rules (launches, landings,
 *     production, deaths, captures). If the rules have stopped after a win,
 *     inbound fleets keep flying and land visually. `state` is never mutated.
 * - flight.bodies
 *     Every body, including airborne wrecks for their short life. Living
 *     bodies have `state !== 'wreck'`, `alive: true` and a positive `weight`.
 *     Wrecks have `alive: false`, `weight: 0` and `state: 'wreck'`; they do not
 *     count toward rules totals. At most MAX_LIVING_BODIES are alive at once.
 *     Past that, one body's `weight` stands for several ships.
 * - flight.shots
 *     Short-lived visual duels. Every shot has `shooterId` and `targetId`,
 *     both ids of living bodies. The rules make no shot entities.
 * - planetRings(state, planetOrId) -> [{ radius, tilt, flatten, angular }]
 *     The three tilted orbital rings around a planet, in world units. Flight
 *     and the renderer share these so body paths and ring marks agree.
 * - getLivingBodies(flight), getWrecks(flight), groupCounts(flight)
 *
 * Body shape
 * ----------
 * {
 *   id, number, owner, kind, weight, alive,
 *   x, y,                     // world units
 *   speed, heading, bank,     // speed in world units/s, angles in radians
 *   state,                    // build | orbit | leave | fly | arrive | fight | wreck
 *   groupKey, fleetId, planet, target,
 *   behind, engine, scale
 * }
 *
 * Hard limits on living bodies, checked by test/flight.test.js:
 * - speed <= MAX_SPEED (140 world units/s)
 * - heading change <= MAX_HEADING_STEP (4 degrees per tick)
 * - speed change per tick <= MAX_SPEED_STEP and its change <= MAX_SPEED_JERK
 * - no position jump beyond speed * DT
 */

import { DT } from '../rules/world.js';
import { getShipKind } from '../ships/index.js';
import { PLANET_DRAW_SCALE } from '../theme.js';

export const MAX_LIVING_BODIES = 400;
export const MAX_SPEED = 140;
export const MAX_HEADING_STEP = (4 * Math.PI) / 180;
export const MAX_SPEED_STEP = 3.5;
export const MAX_SPEED_JERK = 0.16;
export const RING_COUNT = 3;

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const MIN_SPEED = 2;
const MAX_CRUISE = 132;
const MAX_TURN_JERK = 0.03;
const WRECK_LIFE_TICKS = 54;
const SHOT_LIFE_TICKS = 8;
const LEAVE_WINDOW_SECONDS = 0.45;
const SHORT_TRIP_SECONDS = 2.5;
const ORBIT_CLEARANCE = 11;
const ARRIVE_RING_TOLERANCE = 2.6;
const SHIP_CLEARANCE = 4;
const SEPARATION_RADIUS = 7;
const FIGHT_RADIUS = 24;
const FIGHT_DURATION_TICKS = 78;
const ORBIT_GAIN = 1.9;

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function hashUnit(seed, index, salt) {
  let value =
    (seed >>> 0) ^
    Math.imul((index + 1) | 0, 0x85ebca6b) ^
    Math.imul((salt + 1) | 0, 0xc2b2ae35);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 4294967296;
}

function wrapAngle(angle) {
  let value = angle % TAU;
  if (value > Math.PI) value -= TAU;
  if (value <= -Math.PI) value += TAU;
  return value;
}

function angleDelta(from, to) {
  return wrapAngle(to - from);
}

function planetFor(state, id) {
  if (id === null || id === undefined) return null;
  for (const planet of state.planets) {
    if (planet.id === id) return planet;
  }
  return null;
}

function planetRadiusForDraw(planet) {
  return planet.radius * PLANET_DRAW_SCALE;
}

export function planetRings(state, planetOrId) {
  const planet =
    typeof planetOrId === 'object' && planetOrId
      ? planetOrId
      : planetFor(state, planetOrId);
  if (!planet) return [];
  const seed = state && Number.isFinite(state.seed) ? state.seed >>> 0 : 1;
  const drawn = planetRadiusForDraw(planet);
  const rings = [];
  for (let index = 0; index < RING_COUNT; index += 1) {
    const h1 = hashUnit(seed, planet.id * 17 + index, 101);
    const h2 = hashUnit(seed, planet.id * 17 + index, 131);
    const h3 = hashUnit(seed, planet.id * 17 + index, 151);
    const h4 = hashUnit(seed, planet.id * 17 + index, 181);
    const radius = drawn + ORBIT_CLEARANCE + index * 7.4 + h1 * 2.2;
    const tilt = -0.32 + index * 0.27 + (h2 - 0.5) * 0.16;
    const flatten = 0.89 + h3 * 0.06;
    const angular = 0.62 - index * 0.095 + (h4 - 0.5) * 0.11;
    rings.push({ index, radius, tilt, flatten, angular });
  }
  return rings;
}

function ringConfig(seed, bodyNumber, planet, rings) {
  const ringIndex = Math.abs(
    Math.floor(hashUnit(seed, bodyNumber, 251) * RING_COUNT),
  ) % RING_COUNT;
  const ring = rings[ringIndex];
  const jitter = hashUnit(seed, bodyNumber, 271) - 0.5;
  const speedJitter = hashUnit(seed, bodyNumber, 293) - 0.5;
  return {
    ring: ringIndex,
    radius: ring.radius + jitter * 2.2,
    tilt: ring.tilt + jitter * 0.055,
    flatten: clamp(ring.flatten + jitter * 0.025, 0.87, 0.97),
    angular: ring.angular * (0.92 + speedJitter * 0.16),
    planetId: planet.id,
  };
}

function ringsFor(flight, planet) {
  let rings = flight.ringCache.get(planet.id);
  if (!rings) {
    rings = planetRings({ seed: flight.seed }, planet);
    flight.ringCache.set(planet.id, rings);
  }
  return rings;
}

function configureOrbit(flight, body, planet) {
  const rings = ringsFor(flight, planet);
  const config = ringConfig(flight.seed, body.number, planet, rings);
  body.orbitRing = config.ring;
  body.orbitRadius = config.radius;
  body.orbitTilt = config.tilt;
  body.orbitFlatten = config.flatten;
  body.orbitAngular = config.angular;
  body.orbitPlanet = planet.id;
  body.orbitConfig = config;
  return config;
}

function ellipsePoint(config, angle, centerX, centerY) {
  const ex = Math.cos(angle) * config.radius;
  const ey = Math.sin(angle) * config.radius * config.flatten;
  const c = Math.cos(config.tilt);
  const s = Math.sin(config.tilt);
  return {
    x: centerX + ex * c - ey * s,
    y: centerY + ex * s + ey * c,
  };
}

function ellipseTangent(config, angle) {
  const dx = -Math.sin(angle) * config.radius;
  const dy = Math.cos(angle) * config.radius * config.flatten;
  const c = Math.cos(config.tilt);
  const s = Math.sin(config.tilt);
  const tx = dx * c - dy * s;
  const ty = dx * s + dy * c;
  const length = Math.hypot(tx, ty) || 1;
  return { x: tx / length, y: ty / length };
}

function ellipseAngle(config, x, y, centerX, centerY) {
  const dx = x - centerX;
  const dy = y - centerY;
  const c = Math.cos(config.tilt);
  const s = Math.sin(config.tilt);
  const lx = dx * c + dy * s;
  const ly = -dx * s + dy * c;
  return Math.atan2(ly / config.flatten, lx);
}

function ellipseDepth(config, x, y, centerX, centerY) {
  const dx = x - centerX;
  const dy = y - centerY;
  const c = Math.cos(config.tilt);
  const s = Math.sin(config.tilt);
  return -dx * s + dy * c;
}

function ringsList(flight, state, planet) {
  let rings = flight.ringCache.get(planet.id);
  if (!rings) {
    rings = planetRings(state, planet);
    flight.ringCache.set(planet.id, rings);
  }
  return rings;
}

function makeBody(flight, spec) {
  const number = flight.nextBodyNumber;
  flight.nextBodyNumber += 1;
  const body = {
    id: number,
    number,
    owner: spec.owner,
    kind: spec.kind,
    weight: spec.weight,
    alive: true,
    x: spec.x,
    y: spec.y,
    speed: spec.speed,
    heading: spec.heading,
    bank: 0,
    state: spec.state,
    groupKey: spec.groupKey,
    fleetId: spec.fleetId,
    planet: spec.planet === undefined ? null : spec.planet,
    target: spec.target === undefined ? null : spec.target,
    orbitPlanet: spec.planet === undefined ? null : spec.planet,
    orbitRing: 0,
    orbitRadius: 0,
    orbitTilt: 0,
    orbitFlatten: 1,
    orbitAngular: 0,
    orbitAngle: 0,
    orbitConfig: null,
    prevSpeedStep: 0,
    fresh: true,
    turnStep: 0,
    engine: 0.15,
    scale: 0.9 + hashUnit(flight.seed, number, 307) * 0.2,
    behind: false,
    phase: hashUnit(flight.seed, number, 331) * TAU,
    slotX: (hashUnit(flight.seed, number, 347) - 0.5) * 13,
    slotY: 3 + hashUnit(flight.seed, number, 359) * 8,
    leaveAge: 0,
    leaveDelay: 0,
    leaveOrigin: null,
    departSide: 1,
    departAngle: 0,
    shortTrip: false,
    buildAge: 0,
    arriveAge: 0,
    fightTargetId: null,
    fightClock: 0,
    spin: (hashUnit(flight.seed, number, 373) - 0.5) * 0.28,
    spinAngle: 0,
    wreckAge: 0,
  };
  flight.bodies.push(body);
  return body;
}

function orbitBodySpec(flight, state, body, planet, angle) {
  const config = configureOrbit(flight, body, planet);
  const point = ellipsePoint(config, angle, planet.x, planet.y);
  const tangent = ellipseTangent(config, angle);
  body.x = point.x;
  body.y = point.y;
  body.orbitAngle = angle;
  body.heading = Math.atan2(tangent.y, tangent.x);
  body.speed = Math.max(MIN_SPEED, config.angular * config.radius);
  body.state = 'orbit';
  body.planet = planet.id;
  body.orbitPlanet = planet.id;
  body.behind = ellipseDepth(config, body.x, body.y, planet.x, planet.y) < 0;
}

function makeOrbitBody(flight, state, planet, groupKey, fleetId, owner, kind, weight, angle) {
  const body = makeBody(flight, {
    owner,
    kind,
    weight,
    x: planet.x,
    y: planet.y,
    speed: MIN_SPEED,
    heading: 0,
    state: 'orbit',
    groupKey,
    fleetId,
    planet: planet.id,
  });
  orbitBodySpec(flight, state, body, planet, angle);
  return body;
}

function makeFlightBody(
  flight,
  state,
  fleet,
  groupKey,
  weight,
  index,
  total,
) {
  const kind = getShipKind(fleet.kind);
  const angle = Number.isFinite(fleet.angle) ? fleet.angle : 0;
  const spread = total > 1 ? Math.min(10, 3.5 + Math.sqrt(total)) : 0;
  const ringAngle = index * 2.399963 + hashUnit(flight.seed, index + fleet.id * 7, 401) * 0.7;
  const radius = spread > 0 ? 2 + hashUnit(flight.seed, index + fleet.id * 11, 419) * spread : 0;
  const target = planetFor(state, fleet.target);
  const distance = target ? Math.hypot(target.x - fleet.x, target.y - fleet.y) : 0;
  const shortTrip = target
    ? distance / kind.stats.speed <= SHORT_TRIP_SECONDS + 0.15
    : false;
  const body = makeBody(flight, {
    owner: fleet.owner,
    kind: fleet.kind,
    weight,
    x: fleet.x + Math.cos(ringAngle) * radius,
    y: fleet.y + Math.sin(ringAngle) * radius,
    speed: clamp(kind.stats.speed * (0.94 + hashUnit(flight.seed, index + 431, 439) * 0.12), MIN_SPEED, MAX_SPEED),
    heading: angle,
    state: 'fly',
    groupKey,
    fleetId: fleet.id,
    planet: null,
    target: fleet.target,
  });
  body.shortTrip = shortTrip;
  body.engine = 0.6;
  return body;
}

function allocateBodySlots(counts, cap) {
  const total = counts.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (total <= cap) return counts.map((count) => Math.max(0, count));
  if (counts.length === 0) return [];
  const nonEmpty = counts.filter((count) => count > 0).length;
  const allocations = counts.map((count) => {
    if (count <= 0) return 0;
    return Math.max(1, Math.floor((cap * count) / total));
  });
  let assigned = allocations.reduce((sum, value) => sum + value, 0);
  const fractions = counts.map((count, index) => ({
    index,
    remainder: (cap * count) / total - allocations[index],
  }));
  fractions.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  let cursor = 0;
  while (assigned < cap && cursor < fractions.length * 2) {
    const entry = fractions[cursor % fractions.length];
    if (allocations[entry.index] < counts[entry.index]) {
      allocations[entry.index] += 1;
      assigned += 1;
    }
    cursor += 1;
  }
  while (assigned > cap && nonEmpty > 0) {
    let best = -1;
    for (let index = 0; index < allocations.length; index += 1) {
      if (allocations[index] <= 1) continue;
      if (best < 0 || allocations[index] > allocations[best]) best = index;
    }
    if (best < 0) break;
    allocations[best] -= 1;
    assigned -= 1;
  }
  return allocations;
}

function splitWeight(total, slots) {
  if (slots <= 0) return [];
  const base = Math.floor(total / slots);
  let extra = total - base * slots;
  const weights = [];
  for (let index = 0; index < slots; index += 1) {
    weights.push(base + (extra > 0 ? 1 : 0));
    if (extra > 0) extra -= 1;
  }
  return weights;
}

function groupSnapshot(state) {
  const groups = new Map();
  for (const fleet of state.fleets || []) {
    if (!fleet || !(fleet.count > 0)) continue;
    const atPlanet = fleet.planet !== null && fleet.planet !== undefined;
    groups.set(`fleet:${fleet.id}`, {
      key: `fleet:${fleet.id}`,
      fleetId: fleet.id,
      owner: fleet.owner,
      kind: fleet.kind,
      count: fleet.count,
      type: atPlanet ? 'planet' : 'fleet',
      planet: atPlanet ? fleet.planet : null,
      target: atPlanet ? null : fleet.target,
      x: fleet.x,
      y: fleet.y,
      angle: fleet.angle,
      visualLanded: false,
      visualPlanet: null,
    });
  }
  return groups;
}

function livingBodies(flight) {
  return flight.bodies.filter((body) => body.alive);
}

function bodiesInGroup(flight, key) {
  return flight.bodies.filter((body) => body.alive && body.groupKey === key);
}

function weightInGroup(flight, key) {
  let total = 0;
  for (const body of flight.bodies) {
    if (body.alive && body.groupKey === key) total += body.weight;
  }
  return total;
}

function buildInitialBodies(flight, state) {
  const groups = Array.from(groupSnapshot(state).values()).sort(
    (a, b) => a.fleetId - b.fleetId,
  );
  const allocations = allocateBodySlots(
    groups.map((group) => group.count),
    MAX_LIVING_BODIES,
  );
  const perPlanetCounter = new Map();

  for (let groupIndex = 0; groupIndex < groups.length; groupIndex += 1) {
    const group = groups[groupIndex];
    const slots = allocations[groupIndex];
    const weights = splitWeight(group.count, slots);
    if (group.type === 'planet') {
      const planet = planetFor(state, group.planet);
      if (!planet) continue;
      const key = `${planet.id}:${group.owner}`;
      let offset = perPlanetCounter.get(key) || 0;
      for (let index = 0; index < weights.length; index += 1) {
        const angle =
          -Math.PI / 2 +
          planet.id * 0.71 +
          offset * 0.31 +
          (offset / Math.max(1, slots)) * TAU +
          (hashUnit(flight.seed, offset + group.fleetId * 13, 443) - 0.5) * 0.10;
        const body = makeOrbitBody(
          flight,
          state,
          planet,
          group.key,
          group.fleetId,
          group.owner,
          group.kind,
          weights[index],
          angle,
        );
        body.ringIndex = index % RING_COUNT;
        offset += 1;
      }
      perPlanetCounter.set(key, offset);
    } else {
      const fleet = state.fleets.find((candidate) => candidate.id === group.fleetId);
      if (!fleet) continue;
      for (let index = 0; index < weights.length; index += 1) {
        makeFlightBody(
          flight,
          state,
          fleet,
          group.key,
          weights[index],
          index,
          weights.length,
        );
      }
    }
  }

  flight.ruleGroups = new Map(
    groups.map((group) => [group.key, { ...group }]),
  );
  flight.lastRuleTick = state.tick;
  flight.lastPlanetOwners = new Map(
    state.planets.map((planet) => [planet.id, planet.owner]),
  );
  flight.bodies.sort((a, b) => a.number - b.number);
}

export function createFlight(state) {
  const seed = state && Number.isFinite(state.seed) ? state.seed >>> 0 : 1;
  const flight = {
    seed,
    tick: state && Number.isFinite(state.tick) ? state.tick : 0,
    lastRuleTick: state && Number.isFinite(state.tick) ? state.tick : 0,
    nextBodyNumber: 1,
    nextShotId: 1,
    bodies: [],
    shots: [],
    ruleGroups: new Map(),
    lastPlanetOwners: new Map(),
    ringCache: new Map(),
  };
  if (!state || !Array.isArray(state.planets)) return flight;
  buildInitialBodies(flight, state);
  return flight;
}

export function getLivingBodies(flight) {
  if (!flight || !Array.isArray(flight.bodies)) return [];
  return flight.bodies.filter((body) => body.alive && body.state !== 'wreck');
}

export function getWrecks(flight) {
  if (!flight || !Array.isArray(flight.bodies)) return [];
  return flight.bodies.filter((body) => body.state === 'wreck');
}

export function groupCounts(flight) {
  const counts = new Map();
  if (!flight || !Array.isArray(flight.bodies)) return counts;
  for (const body of flight.bodies) {
    if (!body.alive || body.state === 'wreck' || body.weight <= 0) continue;
    counts.set(body.groupKey, (counts.get(body.groupKey) || 0) + body.weight);
  }
  return counts;
}

function newEventsSince(state, lastTick) {
  if (!Array.isArray(state.events)) return [];
  return state.events.filter(
    (event) => event && event.tick > lastTick && event.tick <= state.tick,
  );
}

function takeShipsFromBodies(flight, candidates, count, destKey, transform) {
  let remaining = count;
  for (const body of candidates.slice().sort((a, b) => a.number - b.number)) {
    if (remaining <= 0) break;
    if (!body.alive || body.groupKey === destKey) continue;
    if (body.weight <= remaining) {
      const moved = body.weight;
      body.groupKey = destKey;
      transform(body, moved);
      remaining -= moved;
    } else {
      body.weight -= remaining;
      const clone = makeBody(flight, {
        owner: body.owner,
        kind: body.kind,
        weight: remaining,
        x: body.x,
        y: body.y,
        speed: body.speed,
        heading: body.heading,
        state: body.state,
        groupKey: destKey,
        fleetId: body.fleetId,
        planet: body.planet,
        target: body.target,
      });
      clone.orbitRing = body.orbitRing;
      clone.orbitRadius = body.orbitRadius;
      clone.orbitTilt = body.orbitTilt;
      clone.orbitFlatten = body.orbitFlatten;
      clone.orbitAngular = body.orbitAngular;
      clone.orbitAngle = body.orbitAngle;
      clone.orbitConfig = body.orbitConfig;
      clone.orbitPlanet = body.orbitPlanet;
      clone.behind = body.behind;
      clone.prevSpeedStep = body.prevSpeedStep;
      clone.turnStep = body.turnStep;
      clone.speed = body.speed;
      clone.heading = body.heading;
      clone.bank = body.bank;
      clone.engine = body.engine;
      clone.leaveAge = body.leaveAge;
      clone.leaveDelay = body.leaveDelay;
      clone.leaveOrigin = body.leaveOrigin;
      clone.shortTrip = body.shortTrip;
      clone.buildAge = body.buildAge;
      clone.arriveAge = body.arriveAge;
      transform(clone, remaining);
      remaining = 0;
    }
  }
  return remaining;
}

function beginArrival(flight, state, body, planet, spread) {
  const config = configureOrbit(flight, body, planet);
  const theta = ellipseAngle(config, body.x, body.y, planet.x, planet.y);
  const lead = 0.38 + (spread || 0);
  body.orbitAngle = theta + lead;
  body.planet = planet.id;
  body.orbitPlanet = planet.id;
  body.target = null;
  body.arriveAge = 0;
  body.state = 'arrive';
  body.leaveAge = 0;
  body.leaveOrigin = null;
}

function destinationAtPlanet(groups, planetId, owner, kind) {
  let best = null;
  for (const group of groups.values()) {
    if (group.type !== 'planet' || group.planet !== planetId) continue;
    if (group.owner !== owner || group.kind !== kind) continue;
    if (!best || group.fleetId < best.fleetId) best = group;
  }
  return best;
}

function launchSourceFor(newGroup, launchEvents, usedEvents, previousGroups) {
  let bestIndex = -1;
  let bestScore = Infinity;
  for (let index = 0; index < launchEvents.length; index += 1) {
    if (usedEvents.has(index)) continue;
    const event = launchEvents[index];
    if (event.owner !== newGroup.owner || event.kind !== newGroup.kind) continue;
    const score = Math.abs((event.count || 0) - newGroup.count);
    if (score < bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  }
  if (bestIndex >= 0) {
    usedEvents.add(bestIndex);
    return launchEvents[bestIndex].planet;
  }
  let nearest = null;
  let nearestDistance = Infinity;
  for (const group of previousGroups) {
    if (group.type !== 'planet' || group.owner !== newGroup.owner || group.kind !== newGroup.kind) {
      continue;
    }
    const distance = Math.hypot(group.x - newGroup.x, group.y - newGroup.y);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = group.planet;
    }
  }
  return nearest;
}

function markWreck(flight, body) {
  body.alive = false;
  body.weight = 0;
  body.state = 'wreck';
  body.groupKey = null;
  body.orbitPlanet = null;
  body.planet = null;
  body.engine = 0;
  body.wreckAge = 0;
  body.spinAngle = 0;
  body.fightTargetId = null;
  body.fightClock = 0;
}

function spareWreckCopy(flight, body, count) {
  const wreck = makeBody(flight, {
    owner: body.owner,
    kind: body.kind,
    weight: 0,
    x: body.x,
    y: body.y,
    speed: body.speed,
    heading: body.heading,
    state: 'wreck',
    groupKey: null,
    fleetId: null,
    planet: null,
    target: null,
  });
  wreck.alive = false;
  wreck.count = count;
  wreck.groupKey = null;
  wreck.wreckAge = 0;
  wreck.engine = 0;
  wreck.spin = 0.18 + hashUnit(flight.seed, wreck.number, 461) * 0.26;
  return wreck;
}

function killShips(flight, bodies, count) {
  let remaining = count;
  const candidates = bodies
    .filter((body) => body.alive && body.weight > 0)
    .sort((a, b) => {
      const aFight = a.state === 'fight' ? 0 : 1;
      const bFight = b.state === 'fight' ? 0 : 1;
      return aFight - bFight || b.number - a.number;
    });
  for (const body of candidates) {
    if (remaining <= 0) break;
    if (body.weight <= remaining) {
      remaining -= body.weight;
      markWreck(flight, body);
    } else {
      body.weight -= remaining;
      const wreck = spareWreckCopy(flight, body, remaining);
      wreck.alive = false;
      wreck.weight = 0;
      wreck.state = 'wreck';
      remaining = 0;
    }
  }
}

function addShipsToGroup(flight, state, group, count) {
  let remaining = count;
  let groupBodies = bodiesInGroup(flight, group.key);
  let living = livingBodies(flight).length;
  const slots = Math.max(0, Math.min(remaining, MAX_LIVING_BODIES - living));
  const weights = splitWeight(remaining, slots);
  const planet = group.type === 'planet' ? planetFor(state, group.planet) : null;
  const fleet =
    group.type === 'fleet'
      ? state.fleets.find((candidate) => candidate.id === group.fleetId)
      : null;

  if (weights.length === 0) {
    if (groupBodies.length > 0) {
      groupBodies[0].weight += remaining;
      return;
    }
    const body = makeBody(flight, {
      owner: group.owner,
      kind: group.kind,
      weight: remaining,
      x: planet ? planet.x : group.x,
      y: planet ? planet.y : group.y,
      speed: MIN_SPEED,
      heading: group.angle || 0,
      state: group.type === 'planet' ? 'orbit' : 'fly',
      groupKey: group.key,
      fleetId: group.fleetId,
      planet: planet ? planet.id : null,
      target: group.type === 'fleet' ? group.target : null,
    });
    if (planet) {
      configureOrbit(flight, body, planet);
      body.orbitAngle = hashUnit(flight.seed, body.number, 479) * TAU;
      orbitBodySpec(flight, state, body, planet, body.orbitAngle);
    }
    groupBodies = [body];
    return;
  }

  for (let index = 0; index < weights.length; index += 1) {
    if (group.type === 'planet' && planet) {
      const body = makeBody(flight, {
        owner: group.owner,
        kind: group.kind,
        weight: weights[index],
        x: planet.x,
        y: planet.y,
        speed: MIN_SPEED,
        heading: 0,
        state: 'build',
        groupKey: group.key,
        fleetId: group.fleetId,
        planet: planet.id,
        target: null,
      });
      const config = configureOrbit(flight, body, planet);
      const angle = hashUnit(flight.seed, body.number, 491) * TAU;
      const surface = planetRadiusForDraw(planet) + 2.4;
      body.x = planet.x + Math.cos(angle) * surface;
      body.y = planet.y + Math.sin(angle) * surface;
      body.orbitAngle = angle;
      body.heading = angle + Math.PI / 2;
      body.speed = Math.max(MIN_SPEED, config.angular * surface);
      body.buildAge = 0;
      body.engine = 0.45;
    } else if (fleet) {
      makeFlightBody(
        flight,
        state,
        fleet,
        group.key,
        weights[index],
        groupBodies.length + index,
        weights.length,
      );
    } else {
      makeBody(flight, {
        owner: group.owner,
        kind: group.kind,
        weight: weights[index],
        x: group.x,
        y: group.y,
        speed: getShipKind(group.kind).stats.speed,
        heading: group.angle || 0,
        state: 'fly',
        groupKey: group.key,
        fleetId: group.fleetId,
        planet: null,
        target: group.target,
      });
    }
  }
}

function enforceBodyCap(flight) {
  let living = livingBodies(flight).length;
  while (living > MAX_LIVING_BODIES) {
    const byGroup = new Map();
    for (const body of flight.bodies) {
      if (!body.alive) continue;
      let list = byGroup.get(body.groupKey);
      if (!list) {
        list = [];
        byGroup.set(body.groupKey, list);
      }
      list.push(body);
    }
    let victim = null;
    let keeper = null;
    for (const list of byGroup.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => b.number - a.number);
      victim = list[0];
      keeper = list[1];
      break;
    }
    if (!victim || !keeper) break;
    keeper.weight += victim.weight;
    victim.alive = false;
    victim.weight = 0;
    victim.state = 'removed';
    flight.bodies = flight.bodies.filter((body) => body !== victim);
    living -= 1;
  }
}

function reconcile(flight, state) {
  const newEvents = newEventsSince(state, flight.lastRuleTick);
  const previous = flight.ruleGroups || new Map();
  const current = groupSnapshot(state);
  const previousGroups = Array.from(previous.values()).sort(
    (a, b) => a.fleetId - b.fleetId,
  );

  const launchEvents = newEvents.filter((event) => event.type === 'launch');
  const usedLaunchEvents = new Set();
  const newFlightGroups = Array.from(current.values())
    .filter((group) => group.type === 'fleet' && !previous.has(group.key))
    .sort((a, b) => a.fleetId - b.fleetId);

  for (const group of newFlightGroups) {
    const sourcePlanetId = launchSourceFor(
      group,
      launchEvents,
      usedLaunchEvents,
      previousGroups,
    );
    const sourcePlanet = planetFor(state, sourcePlanetId);
    const targetPlanet = planetFor(state, group.target);
    const kind = getShipKind(group.kind);
    const tripSeconds =
      sourcePlanet && targetPlanet
        ? Math.hypot(targetPlanet.x - sourcePlanet.x, targetPlanet.y - sourcePlanet.y) /
          kind.stats.speed
        : Infinity;
    const shortTrip = tripSeconds <= SHORT_TRIP_SECONDS + 0.1;
    const candidates = flight.bodies.filter(
      (body) =>
        body.alive &&
        previous.has(body.groupKey) &&
        previous.get(body.groupKey).type === 'planet' &&
        (sourcePlanetId === null || body.planet === sourcePlanetId) &&
        body.owner === group.owner &&
        body.kind === group.kind,
    );
    const directed = candidates.slice().sort((a, b) => {
      if (!targetPlanet) return a.number - b.number;
      const targetAngle = Math.atan2(targetPlanet.y - a.y, targetPlanet.x - a.x);
      const aDist = Math.abs(angleDelta(a.heading, targetAngle));
      const bDist = Math.abs(angleDelta(b.heading, targetAngle));
      return aDist - bDist || a.number - b.number;
    });
    const moved = Math.min(
      group.count,
      directed.reduce((sum, body) => sum + body.weight, 0),
    );
    const movedCount = group.count - takeShipsFromBodies(
      flight,
      directed,
      group.count,
      group.key,
      (body, movedWeight) => {
        body.fleetId = group.fleetId;
        body.target = group.target;
        body.state = 'leave';
        body.leaveAge = 0;
        body.leaveDelay = 0.03;
        body.leaveOrigin = sourcePlanetId;
        body.planet = sourcePlanetId;
        body.orbitPlanet = sourcePlanetId;
        body.shortTrip = shortTrip;
        body.departSide = 1;
        body.departAngle = departureAngleFor(
          body,
          sourcePlanet,
          targetPlanet,
          body.departSide,
        );
      },
    );
    const groupBodies = bodiesInGroup(flight, group.key);
    const total = Math.max(1, groupBodies.length);
    groupBodies.forEach((body, index) => {
      body.leaveDelay =
        0.03 + (index / Math.max(1, total - 1)) * LEAVE_WINDOW_SECONDS;
      if (shortTrip) body.shortTrip = true;
    });
    if (movedCount > 0 || moved === 0) {
      addShipsToGroup(flight, state, group, movedCount);
      for (const body of bodiesInGroup(flight, group.key)) {
        if (body.state === 'fly') {
          body.state = 'leave';
          body.leaveOrigin = sourcePlanetId;
          body.leaveDelay = 0.03;
          body.shortTrip = shortTrip;
          body.departSide = 1;
          body.departAngle = departureAngleFor(
            body,
            sourcePlanet,
            targetPlanet,
            body.departSide,
          );
        }
      }
    }
  }

  for (const group of previousGroups) {
    if (current.has(group.key)) continue;
    const bodies = bodiesInGroup(flight, group.key);
    if (bodies.length === 0) continue;
    let destination = null;
    let landed = false;
    if (group.type === 'planet') {
      destination = destinationAtPlanet(
        current,
        group.planet,
        group.owner,
        group.kind,
      );
    } else {
      const target = planetFor(state, group.target);
      if (target) {
        const kind = getShipKind(group.kind);
        const distance = Math.hypot(target.x - group.x, target.y - group.y);
        const reach = target.radius + 9;
        let inContact = false;
        for (const other of previousGroups) {
          if (other.type !== 'fleet' || other.owner === group.owner) continue;
          if (Math.hypot(other.x - group.x, other.y - group.y) <= 9.5) {
            inContact = true;
            break;
          }
        }
        landed =
          !inContact &&
          distance <= reach + kind.stats.speed * DT + 0.2;
        if (landed) {
          destination = destinationAtPlanet(
            current,
            target.id,
            group.owner,
            group.kind,
          );
        }
      }
    }
    if (!destination) continue;
    const destinationBodies = bodiesInGroup(flight, destination.key).length;
    for (let index = 0; index < bodies.length; index += 1) {
      const body = bodies[index];
      body.groupKey = destination.key;
      body.fleetId = destination.fleetId;
      body.owner = destination.owner;
      body.kind = destination.kind;
      if (landed || group.type === 'fleet') {
        const target = planetFor(state, destination.planet);
        if (target) {
          beginArrival(
            flight,
            state,
            body,
            target,
            ((destinationBodies + index) % 9) * 0.055,
          );
        }
      } else {
        body.planet = destination.planet;
        body.target = null;
        body.orbitPlanet = destination.planet;
        if (!body.orbitConfig || body.orbitConfig.planetId !== destination.planet) {
          const destinationPlanet = planetFor(state, destination.planet);
          if (destinationPlanet) beginArrival(flight, state, body, destinationPlanet, 0);
        }
      }
    }
  }

  const captureEvents = newEvents.filter((event) => event.type === 'capture');
  for (const event of captureEvents) {
    const planet = planetFor(state, event.planet);
    if (!planet) continue;
    let index = 0;
    for (const body of flight.bodies) {
      if (
        body.alive &&
        body.planet === planet.id &&
        body.owner === event.newOwner &&
        body.state !== 'wreck'
      ) {
        beginArrival(flight, state, body, planet, (index % 10) * 0.05);
        index += 1;
      }
    }
  }

  const orderedGroups = Array.from(current.values()).sort(
    (a, b) => a.fleetId - b.fleetId,
  );
  for (const group of orderedGroups) {
    const bodies = bodiesInGroup(flight, group.key);
    let total = bodies.reduce((sum, body) => sum + body.weight, 0);
    if (total < group.count) {
      addShipsToGroup(flight, state, group, group.count - total);
    } else if (total > group.count) {
      const byFight = bodies.slice().sort((a, b) => {
        const aFight = a.state === 'fight' ? 0 : 1;
        const bFight = b.state === 'fight' ? 0 : 1;
        return aFight - bFight || b.number - a.number;
      });
      killShips(flight, byFight, total - group.count);
    }

    for (const body of bodiesInGroup(flight, group.key)) {
      body.owner = group.owner;
      body.kind = group.kind;
      body.fleetId = group.fleetId;
      if (group.type === 'planet') {
        const planet = planetFor(state, group.planet);
        if (planet && body.planet !== planet.id && body.state !== 'arrive') {
          if (body.state === 'leave' || body.state === 'fly') {
            beginArrival(flight, state, body, planet, 0);
          } else {
            body.planet = planet.id;
            body.orbitPlanet = planet.id;
          }
        }
        body.target = null;
      } else {
        body.target = group.target;
        if (body.state === 'orbit' || body.state === 'build') {
          body.state = 'fly';
          body.planet = null;
        }
      }
    }
  }

  for (const body of flight.bodies) {
    if (!body.alive) continue;
    if (!current.has(body.groupKey)) {
      markWreck(flight, body);
    }
  }

  flight.ruleGroups = new Map(
    orderedGroups.map((group) => [group.key, { ...group }]),
  );
  flight.lastRuleTick = state.tick;
  flight.lastPlanetOwners = new Map(
    state.planets.map((planet) => [planet.id, planet.owner]),
  );
  enforceBodyCap(flight);
}

function advanceVisualFleets(flight, state) {
  for (const group of flight.ruleGroups.values()) {
    if (group.type !== 'fleet' || group.visualLanded) continue;
    const target = planetFor(state, group.target);
    if (!target) continue;
    const kind = getShipKind(group.kind);
    const dx = target.x - group.x;
    const dy = target.y - group.y;
    const distance = Math.hypot(dx, dy);
    const reach = target.radius + 9;
    const travel = kind.stats.speed * DT;
    if (distance <= reach + travel) {
      const inv = distance > 0 ? 1 / distance : 0;
      group.x = target.x - dx * inv * reach;
      group.y = target.y - dy * inv * reach;
      group.visualLanded = true;
      group.visualPlanet = target.id;
      let index = 0;
      for (const body of flight.bodies) {
        if (!body.alive || body.groupKey !== group.key) continue;
        beginArrival(flight, state, body, target, (index % 10) * 0.055);
        index += 1;
      }
    } else {
      const inv = 1 / distance;
      group.x += dx * inv * travel;
      group.y += dy * inv * travel;
      group.angle = Math.atan2(dy, dx);
    }
  }
}

function separationFor(flight) {
  const cellSize = SEPARATION_RADIUS;
  const grid = new Map();
  const bodies = flight.bodies.filter((body) => body.alive);
  for (const body of bodies) {
    const key = `${Math.floor(body.x / cellSize)},${Math.floor(body.y / cellSize)}`;
    let list = grid.get(key);
    if (!list) {
      list = [];
      grid.set(key, list);
    }
    list.push(body);
  }

  const separation = new Map();
  for (const body of bodies) {
    separation.set(body.number, { x: 0, y: 0 });
  }

  for (const body of bodies) {
    const cx = Math.floor(body.x / cellSize);
    const cy = Math.floor(body.y / cellSize);
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = grid.get(`${gx},${gy}`);
        if (!list) continue;
        for (const other of list) {
          if (other.number <= body.number || other.owner !== body.owner) continue;
          const dx = body.x - other.x;
          const dy = body.y - other.y;
          const distance = Math.hypot(dx, dy);
          if (distance <= 0 || distance >= SEPARATION_RADIUS) continue;
          const push = (SEPARATION_RADIUS - distance) / SEPARATION_RADIUS;
          const nx = dx / distance;
          const ny = dy / distance;
          const a = separation.get(body.number);
          const b = separation.get(other.number);
          a.x += nx * push;
          a.y += ny * push;
          b.x -= nx * push;
          b.y -= ny * push;
        }
      }
    }
  }
  return separation;
}

function addSeparation(body, vector, desired) {
  if (!vector) return;
  desired.x += vector.x * 42;
  desired.y += vector.y * 42;
}

function steerBody(body, desiredX, desiredY) {
  body.steered = true;
  const length = Math.hypot(desiredX, desiredY);
  if (length < 1e-9) return;
  const desiredHeading = Math.atan2(desiredY, desiredX);
  const desiredSpeed = clamp(length, MIN_SPEED, MAX_CRUISE);
  const difference = angleDelta(body.heading, desiredHeading);
  const wantedTurn = clamp(difference * 0.18, -MAX_HEADING_STEP, MAX_HEADING_STEP);
  body.turnStep = clamp(
    wantedTurn,
    body.turnStep - MAX_TURN_JERK,
    body.turnStep + MAX_TURN_JERK,
  );
  body.turnStep = clamp(body.turnStep, -MAX_HEADING_STEP, MAX_HEADING_STEP);
  body.heading = wrapAngle(body.heading + body.turnStep);

  const wantedStep = clamp(
    (desiredSpeed - body.speed) * 0.18 - body.prevSpeedStep * 1.3,
    -MAX_SPEED_STEP,
    MAX_SPEED_STEP,
  );
  const step = clamp(
    wantedStep,
    body.prevSpeedStep - MAX_SPEED_JERK,
    body.prevSpeedStep + MAX_SPEED_JERK,
  );
  const before = body.speed;
  body.speed = clamp(body.speed + step, MIN_SPEED, MAX_SPEED);
  body.prevSpeedStep = body.speed - before;
  body.x += Math.cos(body.heading) * body.speed * DT;
  body.y += Math.sin(body.heading) * body.speed * DT;
  const bankTarget = clamp(
    (body.turnStep / MAX_HEADING_STEP) * 0.58,
    -0.58,
    0.58,
  );
  body.bank += (bankTarget - body.bank) * 0.16;
}

function updateDepth(flight, state, body, planet) {
  if (!body.orbitConfig || body.orbitPlanet !== planet.id) {
    configureOrbit(flight, body, planet);
  }
  body.behind = ellipseDepth(body.orbitConfig, body.x, body.y, planet.x, planet.y) < 0;
}

function orbitDesired(flight, body, planet, lead, gain, speedMultiplier, separation) {
  if (!body.orbitConfig || body.orbitConfig.planetId !== planet.id) {
    configureOrbit(flight, body, planet);
  }
  const currentAngle = ellipseAngle(
    body.orbitConfig,
    body.x,
    body.y,
    planet.x,
    planet.y,
  );
  body.orbitAngle = currentAngle;
  const ringPoint = ellipsePoint(
    body.orbitConfig,
    currentAngle,
    planet.x,
    planet.y,
  );
  const tangent = ellipseTangent(body.orbitConfig, currentAngle + (lead || 0));
  const dx = ringPoint.x - body.x;
  const dy = ringPoint.y - body.y;
  const distance = Math.hypot(dx, dy);
  const orbitSpeed = body.orbitAngular * body.orbitRadius * (speedMultiplier || 1);
  const radial = clamp(distance * (gain || ORBIT_GAIN), 0, lead ? 58 : 40);
  const rawX = tangent.x * orbitSpeed + (distance > 1e-9 ? (dx / distance) * radial : 0);
  const rawY = tangent.y * orbitSpeed + (distance > 1e-9 ? (dy / distance) * radial : 0);
  const rawLength = Math.hypot(rawX, rawY);
  const directionX = rawLength > 1e-9 ? rawX / rawLength : tangent.x;
  const directionY = rawLength > 1e-9 ? rawY / rawLength : tangent.y;
  const catchup =
    Math.max(0, distance - (lead ? 10 : 6)) * (lead ? 0.9 : 0.65);
  const targetSpeed = clamp(orbitSpeed + catchup, MIN_SPEED, MAX_CRUISE);
  const desired = {
    x: directionX * targetSpeed,
    y: directionY * targetSpeed,
  };
  addSeparation(body, separation, desired);
  const adjustedLength = Math.hypot(desired.x, desired.y);
  if (adjustedLength > 1e-9) {
    desired.x = (desired.x / adjustedLength) * targetSpeed;
    desired.y = (desired.y / adjustedLength) * targetSpeed;
  }
  body.behind = ellipseDepth(body.orbitConfig, body.x, body.y, planet.x, planet.y) < 0;
  return desired;
}

function avoidWorlds(
  state,
  body,
  desired,
  ignorePlanetId,
  ringDirection,
  protectedPlanetId = -1,
  protectedMargin = 6,
) {
  const baseX = desired.x;
  const baseY = desired.y;
  let best = null;
  let bestScore = Infinity;

  for (const planet of state.planets) {
    if (planet.id === ignorePlanetId) continue;
    const dx = body.x - planet.x;
    const dy = body.y - planet.y;
    const distance = Math.hypot(dx, dy);
    const drawn = planetRadiusForDraw(planet);
    const own = planet.id === protectedPlanetId;
    const speed = Math.hypot(baseX, baseY) || 55;
    const unitX = baseX / speed;
    const unitY = baseY / speed;
    const horizon = Math.min(90, Math.max(28, body.speed * 1.25));
    const toPlanetX = planet.x - body.x;
    const toPlanetY = planet.y - body.y;
    const along = clamp(
      toPlanetX * unitX + toPlanetY * unitY,
      0,
      horizon,
    );
    const aheadX = body.x + unitX * along;
    const aheadY = body.y + unitY * along;
    const aheadDistance = Math.hypot(aheadX - planet.x, aheadY - planet.y);
    const headingX = Math.cos(body.heading);
    const headingY = Math.sin(body.heading);
    const headingAlong = clamp(
      toPlanetX * headingX + toPlanetY * headingY,
      0,
      horizon,
    );
    const currentAheadX = body.x + headingX * headingAlong;
    const currentAheadY = body.y + headingY * headingAlong;
    const currentAheadDistance = Math.hypot(
      currentAheadX - planet.x,
      currentAheadY - planet.y,
    );
    const currentCrossing =
      headingAlong > 0 && currentAheadDistance < drawn + 8;
    const movingIn = headingX * dx + headingY * dy < 0;
    const planetAngle = Math.atan2(-dy, -dx);
    const planetOff = angleDelta(body.heading, planetAngle);
    const desiredAngle = Math.atan2(baseY, baseX);
    const desiredTurn = angleDelta(body.heading, desiredAngle);
    const turnCrosses = desiredTurn > 0
      ? planetOff > 0 && planetOff < desiredTurn
      : planetOff < 0 && planetOff > desiredTurn;
    const headingIn = baseX * dx + baseY * dy < 0;
    const turnDanger = distance < drawn + (own ? 10 : 42) && turnCrosses;
    let crossing;
    let near;
    if (own) {
      near = distance < drawn + protectedMargin;
      if (!near && !currentCrossing && !turnDanger) continue;
      if (
        distance >= drawn + 1 &&
        !headingIn &&
        !movingIn &&
        !currentCrossing &&
        !turnDanger
      ) {
        continue;
      }
      crossing = distance < drawn + 1 || currentCrossing;
    } else {
      crossing = along > 0 && aheadDistance < drawn + 10;
      near = distance < drawn + 16 && headingIn;
      if (!crossing && !currentCrossing && !near && !turnDanger) continue;
    }
    const score =
      distance -
      drawn -
      (crossing ? Math.max(0, 20 - aheadDistance) * 0.18 : 0) -
      (own ? 4 : 0);
    if (score >= bestScore) continue;
    const radialX = distance > 1e-9 ? dx / distance : 1;
    const radialY = distance > 1e-9 ? dy / distance : 0;
    const rayX = body.x + unitX * horizon;
    const rayY = body.y + unitY * horizon;
    const aheadAngle = Math.atan2(rayY - planet.y, rayX - planet.x);
    const bodyAngle = Math.atan2(dy, dx);
    const positiveTurn = ((aheadAngle - bodyAngle) % TAU + TAU) % TAU;
    const preferredSide =
      positiveTurn <= Math.PI + 0.18 ? ringDirection : -ringDirection;
    const emergency = own
      ? distance < drawn + protectedMargin || crossing || turnDanger
      : distance < drawn + 12 ||
        (crossing && along < 28) ||
        (currentCrossing && headingAlong < 28);
    const cappedSpeed = Math.min(speed, emergency ? 94 : 112);
    const strength = own
      ? turnDanger
        ? 1
        : clamp((drawn + protectedMargin - distance) / Math.max(6, protectedMargin), 0, 1)
      : crossing
        ? clamp((drawn + 10 - aheadDistance) / 10, 0.4, 1)
        : 1;
    const radialWeight = emergency ? 0.56 : 0.32 + strength * 0.34;
    const tangentWeight = emergency ? 0.94 : 0.45 + strength * 0.42;
    const candidateFor = (side) => {
      const tangentX = -radialY * side;
      const tangentY = radialX * side;
      const blendedX =
        baseX * (emergency ? 0 : 1 - strength * 0.82) +
        tangentX * cappedSpeed * tangentWeight +
        radialX * cappedSpeed * radialWeight;
      const blendedY =
        baseY * (emergency ? 0 : 1 - strength * 0.82) +
        tangentY * cappedSpeed * tangentWeight +
        radialY * cappedSpeed * radialWeight;
      const blendedLength = Math.hypot(blendedX, blendedY) || 1;
      return {
        x: (blendedX / blendedLength) * cappedSpeed,
        y: (blendedY / blendedLength) * cappedSpeed,
        angle: Math.atan2(blendedY, blendedX),
      };
    };
    const crossesPlanet = (angle) => {
      const turn = angleDelta(body.heading, angle);
      if (Math.abs(turn) < 1e-4) return false;
      return turn > 0
        ? planetOff > 0 && planetOff < turn
        : planetOff < 0 && planetOff > turn;
    };
    let chosen = candidateFor(preferredSide);
    if (crossesPlanet(chosen.angle)) {
      const alternative = candidateFor(-preferredSide);
      if (!crossesPlanet(alternative.angle)) {
        chosen = alternative;
      } else if (
        Math.abs(angleDelta(body.heading, alternative.angle)) <
        Math.abs(angleDelta(body.heading, chosen.angle))
      ) {
        chosen = alternative;
      }
    }
    best = chosen;
    bestScore = score;
  }

  if (best) {
    desired.x = best.x;
    desired.y = best.y;
  }
}

function ringDistance(body, planet) {
  const currentAngle = ellipseAngle(
    body.orbitConfig,
    body.x,
    body.y,
    planet.x,
    planet.y,
  );
  const point = ellipsePoint(body.orbitConfig, currentAngle, planet.x, planet.y);
  return Math.hypot(point.x - body.x, point.y - body.y);
}

function updateBuild(flight, state, body, planet, separation) {
  const desired = orbitDesired(
    flight,
    body,
    planet,
    0.36,
    2.2,
    1.06,
    separation,
  );
  avoidWorlds(state, body, desired, -1, 1, planet.id, 6);
  body.buildAge += DT;
  body.engine = 0.65;
  const targetDistance = ringDistance(body, planet);
  const distanceFromWorld = Math.hypot(body.x - planet.x, body.y - planet.y);
  const orbitSpeed = body.orbitAngular * body.orbitRadius;
  if (
    body.buildAge >= 0.48 &&
    targetDistance <= ARRIVE_RING_TOLERANCE &&
    distanceFromWorld >= planetRadiusForDraw(planet) + 5
  ) {
    body.state = 'orbit';
  }
  updateDepth(flight, state, body, planet);
  steerBody(body, desired.x, desired.y);
}

function updateOrbit(flight, state, body, planet, separation) {
  const desired = orbitDesired(flight, body, planet, 0, ORBIT_GAIN, 1, separation);
  avoidWorlds(state, body, desired, -1, 1, planet.id, 6);
  body.engine = 0.14;
  updateDepth(flight, state, body, planet);
  steerBody(body, desired.x, desired.y);
}

function updateArrival(flight, state, body, planet, separation) {
  if (!body.orbitConfig || body.orbitConfig.planetId !== planet.id) {
    configureOrbit(flight, body, planet);
  }
  body.arriveAge += DT;
  const lead = clamp(0.62 - body.arriveAge * 0.34, 0.14, 0.62);
  const desired = orbitDesired(
    flight,
    body,
    planet,
    lead,
    2.4,
    1,
    separation,
  );
  avoidWorlds(state, body, desired, -1, 1, planet.id, 6);
  const targetDistance = ringDistance(body, planet);
  const orbitSpeed = body.orbitAngular * body.orbitRadius;
  body.engine = clamp(0.25 + targetDistance / 70, 0.2, 0.8);
  updateDepth(flight, state, body, planet);
  if (
    targetDistance <= ARRIVE_RING_TOLERANCE &&
    body.arriveAge >= 0.14
  ) {
    body.state = 'orbit';
  }
  steerBody(body, desired.x, desired.y);
}

function formationPoint(body, group) {
  const heading = Number.isFinite(group.angle) ? group.angle : 0;
  const forwardX = Math.cos(heading);
  const forwardY = Math.sin(heading);
  const sideX = -forwardY;
  const sideY = forwardX;
  return {
    x: group.x + forwardX * body.slotY + sideX * body.slotX,
    y: group.y + forwardY * body.slotY + sideY * body.slotX,
  };
}

function pushPointOutsideWorlds(state, point) {
  let x = point.x;
  let y = point.y;
  for (const planet of state.planets) {
    const dx = x - planet.x;
    const dy = y - planet.y;
    const distance = Math.hypot(dx, dy);
    const keepOut = planetRadiusForDraw(planet) + 13;
    if (distance >= keepOut) continue;
    if (distance > 1e-9) {
      x = planet.x + (dx / distance) * keepOut;
      y = planet.y + (dy / distance) * keepOut;
    } else {
      x = planet.x + keepOut;
      y = planet.y;
    }
  }
  return { x, y };
}

function flightPoint(state, body, group) {
  let point = formationPoint(body, group);
  for (const planet of state.planets) {
    const dx = group.x - planet.x;
    const dy = group.y - planet.y;
    if (Math.hypot(dx, dy) >= planetRadiusForDraw(planet) + 5) continue;
    const heading = Number.isFinite(group.angle) ? group.angle : 0;
    const forwardX = Math.cos(heading);
    const forwardY = Math.sin(heading);
    const sideX = -forwardY;
    const sideY = forwardX;
    const alongBody =
      (body.x - planet.x) * forwardX + (body.y - planet.y) * forwardY;
    const exitRadius = Math.max(
      planetRadiusForDraw(planet) + 16,
      alongBody + 6,
    );
    point = {
      x:
        planet.x +
        forwardX * (exitRadius + body.slotY * 0.35) +
        sideX * body.slotX * 0.8,
      y:
        planet.y +
        forwardY * (exitRadius + body.slotY * 0.35) +
        sideY * body.slotX * 0.8,
    };
    break;
  }
  return pushPointOutsideWorlds(state, point);
}

function departureAngleFor(body, sourcePlanet, targetPlanet, side) {
  if (!sourcePlanet || !targetPlanet) return body.heading;
  const vx = targetPlanet.x - body.x;
  const vy = targetPlanet.y - body.y;
  const lengthSq = vx * vx + vy * vy;
  const t =
    lengthSq > 1e-9
      ? clamp(
          ((sourcePlanet.x - body.x) * vx + (sourcePlanet.y - body.y) * vy) /
            lengthSq,
          0,
          1,
        )
      : 0;
  const closestX = body.x + vx * t;
  const closestY = body.y + vy * t;
  const closest = Math.hypot(
    closestX - sourcePlanet.x,
    closestY - sourcePlanet.y,
  );
  if (closest > planetRadiusForDraw(sourcePlanet) + 4) {
    const direct = Math.atan2(vy, vx);
    if (Math.abs(angleDelta(body.heading, direct)) <= 2.7) return direct;
  }
  const rx = body.x - sourcePlanet.x;
  const ry = body.y - sourcePlanet.y;
  const distance = Math.hypot(rx, ry) || 1;
  const radialX = rx / distance;
  const radialY = ry / distance;
  const tangentX = -radialY * side;
  const tangentY = radialX * side;
  return Math.atan2(
    tangentY + radialY * 0.45,
    tangentX + radialX * 0.45,
  );
}

function enterFlightOrArrival(flight, state, body, group, target, separation) {
  if (!target) {
    body.state = 'fly';
    return;
  }
  const kind = getShipKind(body.kind);
  const distance = Math.hypot(target.x - group.x, target.y - group.y);
  const timeToLand = (distance - (target.radius + 9)) / kind.stats.speed;
  if (body.shortTrip || group.visualLanded || timeToLand <= 1.05) {
    const index = body.number % 11;
    beginArrival(flight, state, body, target, (index / 11) * 0.48);
    updateArrival(flight, state, body, target, separation);
    return;
  }
  const groupHeading = Number.isFinite(group.angle) ? group.angle : 0;
  const forwardX = Math.cos(groupHeading);
  const forwardY = Math.sin(groupHeading);
  const sideX = -forwardY;
  const sideY = forwardX;
  const relX = body.x - group.x;
  const relY = body.y - group.y;
  const along = relX * forwardX + relY * forwardY;
  if (along > Math.max(14, body.slotY + 3)) {
    const lateral = relX * sideX + relY * sideY;
    const desiredSpeed = clamp(
      kind.stats.speed - (along - 18) * 1.15,
      22,
      kind.stats.speed,
    );
    const lateralSteer = clamp((-lateral + body.slotX) * 0.55, -22, 22);
    const desired = {
      x: forwardX * desiredSpeed + sideX * lateralSteer,
      y: forwardY * desiredSpeed + sideY * lateralSteer,
    };
    addSeparation(body, separation, desired);
    avoidWorlds(state, body, desired, -1, 1);
    body.engine = 0.35;
    body.planet = null;
    body.behind = false;
    steerBody(body, desired.x, desired.y);
    return;
  }
  const point = flightPoint(state, body, group);
  const dx = point.x - body.x;
  const dy = point.y - body.y;
  const distanceToPoint = Math.hypot(dx, dy);
  const desiredSpeed = clamp(
    kind.stats.speed + distanceToPoint * 0.62,
    26,
    MAX_CRUISE,
  );
  const desired = {
    x: distanceToPoint > 1e-9 ? (dx / distanceToPoint) * desiredSpeed : 0,
    y: distanceToPoint > 1e-9 ? (dy / distanceToPoint) * desiredSpeed : 0,
  };
  addSeparation(body, separation, desired);
  avoidWorlds(state, body, desired, -1, 1);
  body.engine = clamp(
    0.42 + (desiredSpeed - 40) / 110 + distanceToPoint / 150,
    0.35,
    1,
  );
  body.planet = null;
  body.behind = false;
  steerBody(body, desired.x, desired.y);
}

function updateLeave(flight, state, body, group, separation) {
  const origin =
    body.leaveOrigin === null || body.leaveOrigin === undefined
      ? null
      : planetFor(state, body.leaveOrigin);
  body.leaveAge += DT;
  body.engine = 0.85;
  if (origin) {
    const dx = body.x - origin.x;
    const dy = body.y - origin.y;
    const distance = Math.hypot(dx, dy) || 1;
    const peel = clamp(body.leaveAge / Math.max(0.06, body.leaveDelay), 0, 1);
    const orbitSpeed = Math.max(
      18,
      (body.orbitAngular || 0.45) * (body.orbitRadius || distance),
    );
    const directionX = Math.cos(body.departAngle);
    const directionY = Math.sin(body.departAngle);
    const aligned =
      Math.abs(angleDelta(body.heading, body.departAngle)) <= 0.28;
    if (body.leaveAge >= body.leaveDelay && aligned) {
      // The peel is finished; fall through to formation flight or arrival.
    } else {
      const speed = aligned
        ? orbitSpeed + 50 * peel
        : orbitSpeed + 8 * peel;
      const desired = {
        x: directionX * speed,
        y: directionY * speed,
      };
      addSeparation(body, separation, desired);
      avoidWorlds(
        state,
        body,
        desired,
        -1,
        1,
        origin.id,
        6,
      );
      body.planet = origin.id;
      updateDepth(flight, state, body, origin);
      steerBody(body, desired.x, desired.y);
      return;
    }
  }
  const target = planetFor(state, body.target === null ? group && group.target : body.target);
  if (body.shortTrip && target) {
    const index = body.number % 11;
    beginArrival(flight, state, body, target, (index / 11) * 0.44);
    updateArrival(flight, state, body, target, separation);
    return;
  }
  body.state = 'fly';
  body.planet = null;
  enterFlightOrArrival(flight, state, body, group, target, separation);
}

function updateFight(flight, state, body, group, separation, livingById) {
  const target = livingById.get(body.fightTargetId);
  const groupDistance =
    group && group.type === 'fleet'
      ? Math.hypot(body.x - group.x, body.y - group.y)
      : 0;
  const targetGroup =
    target && flight.ruleGroups.get(target.groupKey);
  const groupsApart =
    group &&
    group.type === 'fleet' &&
    targetGroup &&
    targetGroup.type === 'fleet'
      ? Math.hypot(group.x - targetGroup.x, group.y - targetGroup.y)
      : 0;
  const fightPlanet =
    body.planet === null ? null : planetFor(state, body.planet);
  const planetFightDistance = fightPlanet
    ? Math.hypot(body.x - fightPlanet.x, body.y - fightPlanet.y)
    : 0;
  if (
    !target ||
    !target.alive ||
    target.owner === body.owner ||
    groupDistance > 34 ||
    groupsApart > 22 ||
    (fightPlanet &&
      planetFightDistance > planetRadiusForDraw(fightPlanet) + 32)
  ) {
    body.fightTargetId = null;
    body.fightClock = 0;
    if (body.planet !== null) {
      const planet = planetFor(state, body.planet);
      if (
        planet &&
        Math.hypot(body.x - planet.x, body.y - planet.y) >
          planetRadiusForDraw(planet) + 30
      ) {
        beginArrival(flight, state, body, planet, 0);
      } else {
        body.state = 'orbit';
      }
    }
    else body.state = 'fly';
    return;
  }
  body.fightClock += 1;
  if (body.fightClock > FIGHT_DURATION_TICKS) {
    body.fightTargetId = null;
    body.fightClock = 0;
    if (body.planet !== null) {
      const planet = planetFor(state, body.planet);
      if (
        planet &&
        Math.hypot(body.x - planet.x, body.y - planet.y) >
          planetRadiusForDraw(planet) + 30
      ) {
        beginArrival(flight, state, body, planet, 0);
      } else {
        body.state = 'orbit';
      }
    } else body.state = 'fly';
    return;
  }
  const dx = target.x - body.x;
  const dy = target.y - body.y;
  const distance = Math.hypot(dx, dy) || 1;
  const phase = (body.fightClock + body.number * 13) % 62;
  let pointX;
  let pointY;
  if (phase < 31) {
    const perp = body.number % 2 === 0 ? 1 : -1;
    const lead = Math.min(10, distance * 0.35);
    pointX = target.x + (dx / distance) * lead - (dy / distance) * 5 * perp;
    pointY = target.y + (dy / distance) * lead + (dx / distance) * 5 * perp;
  } else {
    const awayX = -dx / distance;
    const awayY = -dy / distance;
    pointX = body.x + awayX * 18 - awayY * 8;
    pointY = body.y + awayY * 18 + awayX * 8;
  }
  if (body.planet !== null) {
    const planet = planetFor(state, body.planet);
    if (planet) {
      const drawn = planetRadiusForDraw(planet);
      const px = pointX - planet.x;
      const py = pointY - planet.y;
      const length = Math.hypot(px, py) || 1;
      const radius = clamp(length, drawn + 13, drawn + 30);
      pointX = planet.x + (px / length) * radius;
      pointY = planet.y + (py / length) * radius;
    }
  }
  const toX = pointX - body.x;
  const toY = pointY - body.y;
  const toLength = Math.hypot(toX, toY) || 1;
  const desiredSpeed =
    body.planet !== null
      ? phase < 31
        ? clamp(42 + distance * 0.45, 36, 72)
        : 58
      : phase < 31
        ? clamp(56 + distance * 0.55, 48, 94)
        : 68;
  const desired = {
    x: (toX / toLength) * desiredSpeed,
    y: (toY / toLength) * desiredSpeed,
  };
  addSeparation(body, separation, desired);
  avoidWorlds(state, body, desired, -1, 1);
  body.engine = 0.72;
  steerBody(body, desired.x, desired.y);
}

function updateWreck(body) {
  body.wreckAge += 1;
  body.spinAngle += body.spin;
  body.heading = wrapAngle(body.heading + body.spin * 0.22);
  body.x += Math.cos(body.heading) * body.speed * DT;
  body.y += Math.sin(body.heading) * body.speed * DT;
  body.speed *= 0.935;
  if (body.speed < 1) body.speed = 0;
  body.bank *= 0.95;
  body.engine = 0;
}

function findFightTarget(body, state, groups, spatial) {
  const group = groups.get(body.groupKey);
  if (!group) return null;
  if (group.type === 'planet') {
    const planet = planetFor(state, group.planet);
    if (!planet) return null;
    const drawn = planetRadiusForDraw(planet);
    const defender = body.owner === planet.owner;
    let best = null;
    let bestDistance = 72;
    for (const other of spatial) {
      if (!other.alive || other.owner === body.owner) continue;
      if (other.planet !== planet.id || other.state === 'wreck') continue;
      if (defender === (other.owner === planet.owner)) continue;
      if (Math.hypot(other.x - planet.x, other.y - planet.y) > drawn + 34) {
        continue;
      }
      const distance = Math.hypot(other.x - body.x, other.y - body.y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = other;
      }
    }
    return best;
  }
  let best = null;
  let bestDistance = FIGHT_RADIUS;
  for (const other of spatial) {
    if (!other.alive || other.owner === body.owner || other.planet !== null) continue;
    const otherGroup = groups.get(other.groupKey);
    if (!otherGroup || otherGroup.type !== 'fleet') continue;
    if (Math.hypot(group.x - otherGroup.x, group.y - otherGroup.y) > 22) continue;
    const distance = Math.hypot(other.x - body.x, other.y - body.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = other;
    }
  }
  return best;
}

function spawnShot(flight, body, target) {
  const exists = flight.shots.some(
    (shot) =>
      shot.shooterId === body.id &&
      shot.targetId === target.id &&
      shot.age < 3,
  );
  if (exists) return;
  flight.shots.push({
    id: flight.nextShotId,
    shooterId: body.id,
    targetId: target.id,
    owner: body.owner,
    fromX: body.x,
    fromY: body.y,
    toX: target.x,
    toY: target.y,
    age: 0,
  });
  flight.nextShotId += 1;
}

function updateCombat(flight, state) {
  const groups = flight.ruleGroups;
  const living = flight.bodies.filter((body) => body.alive);
  const livingById = new Map();
  for (const body of living) livingById.set(body.id, body);

  for (const body of living) {
    if (body.state === 'build' || body.state === 'leave') continue;
    const group = groups.get(body.groupKey);
    if (!group) continue;
    if (group.type === 'planet') {
      const planet = planetFor(state, group.planet);
      if (
        planet &&
        Math.hypot(body.x - planet.x, body.y - planet.y) >
          planetRadiusForDraw(planet) + 30
      ) {
        continue;
      }
    }
    if (body.fightTargetId !== null) {
      const target = livingById.get(body.fightTargetId);
      if (!target || target.owner === body.owner) {
        body.fightTargetId = null;
        body.fightClock = 0;
      }
      continue;
    }
    if (body.state === 'fight') continue;
    const target = findFightTarget(body, state, groups, living);
    if (!target) continue;
    body.fightTargetId = target.id;
    body.fightClock = 0;
    body.state = 'fight';
    body.planet = group.type === 'planet' ? group.planet : null;
  }

  for (const body of living) {
    if (body.state !== 'fight' || body.fightTargetId === null) continue;
    const target = livingById.get(body.fightTargetId);
    if (!target) continue;
    if (Math.hypot(target.x - body.x, target.y - body.y) > 52) continue;
    if ((flight.tick + body.number * 5) % 24 !== 0) continue;
    spawnShot(flight, body, target);
  }

  for (const shot of flight.shots) {
    shot.age += 1;
    const shooter = livingById.get(shot.shooterId);
    const target = livingById.get(shot.targetId);
    if (shooter) {
      shot.fromX = shooter.x;
      shot.fromY = shooter.y;
    }
    if (target) {
      shot.toX = target.x;
      shot.toY = target.y;
    }
    if (!shooter || !target) shot.age = SHOT_LIFE_TICKS + 1;
  }
  flight.shots = flight.shots.filter((shot) => shot.age <= SHOT_LIFE_TICKS);
}

export function stepFlight(flight, state) {
  if (!flight || !state) return flight;
  flight.tick += 1;
  const rulesAdvanced = state.tick !== flight.lastRuleTick;
  if (rulesAdvanced) {
    reconcile(flight, state);
  } else if (flight.tick > state.tick) {
    advanceVisualFleets(flight, state);
  }

  const separation = separationFor(flight);
  const livingById = new Map();
  for (const body of flight.bodies) {
    if (body.alive) livingById.set(body.id, body);
  }

  for (const body of flight.bodies) {
    if (!body.alive || body.state === 'wreck') {
      if (body.state === 'wreck') updateWreck(body);
      continue;
    }
    body.steered = false;
    const vector = separation.get(body.number);
    const group = flight.ruleGroups.get(body.groupKey);
    const planetId =
      body.state === 'build' || body.state === 'orbit'
        ? body.orbitPlanet
        : body.state === 'arrive' || body.state === 'fight'
          ? body.planet
          : body.planet;
    const planet = planetFor(state, planetId);

    if (body.state === 'build' && planet) {
      updateBuild(flight, state, body, planet, vector);
    } else if (body.state === 'orbit' && planet) {
      if (group && group.type === 'planet' && group.planet !== planet.id) {
        const actual = planetFor(state, group.planet);
        if (actual) beginArrival(flight, state, body, actual, 0);
      } else {
        updateOrbit(flight, state, body, planet, vector);
      }
    } else if (body.state === 'arrive' && planet) {
      updateArrival(flight, state, body, planet, vector);
    } else if (body.state === 'leave') {
      if (group) updateLeave(flight, state, body, group, vector);
    } else if (body.state === 'fight') {
      updateFight(flight, state, body, group, vector, livingById);
    } else if (body.state === 'fly') {
      const target = planetFor(
        state,
        body.target === null && group ? group.target : body.target,
      );
      if (group && group.type === 'planet') {
        const actual = planetFor(state, group.planet);
        if (actual) beginArrival(flight, state, body, actual, 0);
      } else {
        enterFlightOrArrival(flight, state, body, group, target, vector);
      }
    } else {
      body.state = 'orbit';
    }
    if (!body.steered) {
      steerBody(
        body,
        Math.cos(body.heading) * body.speed,
        Math.sin(body.heading) * body.speed,
      );
    }
    if (body.fresh) {
      body.prevSpeedStep = 0;
      body.fresh = false;
    }
  }

  updateCombat(flight, state);

  flight.bodies = flight.bodies.filter(
    (body) => !(body.state === 'wreck' && body.wreckAge > WRECK_LIFE_TICKS),
  );
  flight.bodies.sort((a, b) => a.number - b.number);
  return flight;
}

