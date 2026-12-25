/**
 * Flight layer for Fleets.
 *
 * Reads the rules state and never mutates it. Every visible ship is a body
 * that lasts across ticks, with its own number, position, heading, speed,
 * acceleration, bank and state. All motion uses one bounded pursuit
 * controller: steer toward a smoothly moving goal, turn at most
 * MAX_TURN_PER_TICK, change speed with bounded acceleration and bounded
 * change of acceleration, and cap speed.
 *
 * Exports
 * -------
 * - createFlight(state) -> flight object
 *   {
 *     seed, tick, bodies, shots, events,
 *     step(state) -> flight (call after each rules step, and after the match
 *                    is won to keep flights and effects moving)
 *   }
 * - MAX_SPEED, MAX_TURN_PER_TICK, MAX_ACCEL, MAX_JERK, MAX_BODIES,
 *   RING_TOLERANCE, CONTACT_RADIUS
 *
 * Body shape (plain data, deterministic for a given seed and tick):
 * {
 *   id, owner, kind, weight,
 *   state: 'build' | 'orbit' | 'leaving' | 'cruise' | 'arriving' |
 *          'fighting' | 'wreck',
 *   baseState,                 // state without the fight overlay
 *   x, y, heading, speed, accel, bank, z, scale, engine, seed,
 *   fleetId, planet, target, orbitPlanet, arrivalPlanet,
 *   ring, slotOffset,          // orbit / arrival ring slot
 *   buildAge, delay, launchTick, tripTicks, arrivalStartTick,
 *   fightTargetId, fightPhase, fightTimer
 * }
 *
 * Counts are kept exact against the rules every tick: for every fleet, the
 * sum of living body weights in that fleet equals fleet.count; for every
 * planet, the sum of living body weights owned by planet.owner in fleets at
 * that planet equals planet.ships. Living bodies never exceed MAX_BODIES;
 * past that a body's weight stands for more than one ship.
 *
 * No browser access and no unseeded randomness. Time only advances through
 * step(), once per visual tick (which continues after the rules stop).
 */

import { winner, planetById } from '../rules/world.js';
import { DT } from '../rules/world.js';
import { getShipKind } from '../ships/index.js';
import { PLANET_DRAW_SCALE } from '../theme.js';

export const MAX_SPEED = 120;
export const MAX_TURN_PER_TICK = (3 * Math.PI) / 180;
export const MAX_ACCEL = 90;
export const MAX_JERK = 180;
export const MAX_BODIES = 400;
export const CONTACT_RADIUS = 9;
export const RING_TOLERANCE = 6;

const TAU = Math.PI * 2;
const TARGET_MAX_SPEED = 114;
const LOOKAHEAD_ORBIT_TICKS = 5;
const LOOKAHEAD_ARRIVAL_TICKS = 4;
const LOOKAHEAD_CRUISE_SECONDS = 0.08;
const LAUNCH_SPREAD_TICKS = 30;
const BUILD_TICKS = 50;
const SLOT_EASE_RATE = 0.42;
const WRECK_BASE_TICKS = 34;
const VISUAL_EVENT_TICKS = 360;
const SHOT_TICKS = 12;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const ORBIT_RINGS = [
  { gap: 10, speed: 0.62, squash: 0.94, tilt: -0.2, phase: 0.35 },
  { gap: 24, speed: 0.54, squash: 0.955, tilt: 0.05, phase: 2.1 },
  { gap: 39, speed: 0.46, squash: 0.97, tilt: 0.22, phase: 3.7 },
];

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function wrapAngle(angle) {
  let value = angle % TAU;
  if (value > Math.PI) value -= TAU;
  if (value <= -Math.PI) value += TAU;
  return value;
}

function easeOutQuad(t) {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u;
}

function hashUnit(seed, a, b) {
  let value =
    (seed >>> 0) ^
    Math.imul((a + 1) | 0, 0x85ebca6b) ^
    Math.imul((b + 1) | 0, 0xc2b2ae35);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value = (value ^ (value >>> 16)) >>> 0;
  return value / 4294967296;
}

function hashSeed(seed, a, b) {
  return (Math.floor(hashUnit(seed, a, b) * 0xffffffff) >>> 0);
}

function ringRadius(planet, ringIndex) {
  const ring = ORBIT_RINGS[ringIndex];
  return (planet.radius * PLANET_DRAW_SCALE + ring.gap) / ring.squash;
}

function ringPhase(ringIndex, tick) {
  return ORBIT_RINGS[ringIndex].phase + ORBIT_RINGS[ringIndex].speed * tick * DT;
}

function ringPoint(planet, ringIndex, angle) {
  const ring = ORBIT_RINGS[ringIndex];
  const radius = ringRadius(planet, ringIndex);
  const lx = Math.cos(angle) * radius;
  const ly = Math.sin(angle) * radius * ring.squash;
  const ct = Math.cos(ring.tilt);
  const st = Math.sin(ring.tilt);
  return {
    x: planet.x + lx * ct - ly * st,
    y: planet.y + lx * st + ly * ct,
    z: Math.sin(angle),
  };
}

function ringDirectionAngle(ringIndex, screenAngle) {
  const ring = ORBIT_RINGS[ringIndex];
  const dx = Math.cos(screenAngle);
  const dy = Math.sin(screenAngle);
  const ct = Math.cos(-ring.tilt);
  const st = Math.sin(-ring.tilt);
  const lx = dx * ct - dy * st;
  const ly = dx * st + dy * ct;
  return Math.atan2(ly / ring.squash, lx);
}

function tangentHeading(planet, ringIndex, angle) {
  const a = ringPoint(planet, ringIndex, angle);
  const b = ringPoint(planet, ringIndex, angle + 0.001);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx * dx + dy * dy < 1e-12) return angle + Math.PI / 2;
  return Math.atan2(dy, dx);
}

function ringAngleOfPoint(planet, ringIndex, x, y) {
  const ring = ORBIT_RINGS[ringIndex];
  const dx = x - planet.x;
  const dy = y - planet.y;
  const ct = Math.cos(-ring.tilt);
  const st = Math.sin(-ring.tilt);
  const lx = dx * ct - dy * st;
  const ly = (dx * st + dy * ct) / ring.squash;
  return Math.atan2(ly, lx);
}

function ringPlaneRadius(planet, ringIndex, x, y) {
  const ring = ORBIT_RINGS[ringIndex];
  const dx = x - planet.x;
  const dy = y - planet.y;
  const ct = Math.cos(-ring.tilt);
  const st = Math.sin(-ring.tilt);
  const lx = dx * ct - dy * st;
  const ly = (dx * st + dy * ct) / ring.squash;
  return Math.hypot(lx, ly);
}

function formationPoint(seed, bodyId, fleetId, heading, anchorX, anchorY, rank) {
  const phase = hashUnit(seed, fleetId, 19) * TAU;
  const theta = phase + rank * GOLDEN_ANGLE;
  const radius = 7.4 * Math.sqrt(rank + 0.7);
  const jitterAlong = (hashUnit(seed, bodyId, 41) - 0.5) * 2.6;
  const jitterSide = (hashUnit(seed, bodyId, 53) - 0.5) * 2.6;
  const along = -11 - (0.35 + 0.65 * (0.5 + 0.5 * Math.cos(theta))) * radius * 0.8 + jitterAlong;
  const side = Math.sin(theta) * radius * 1.32 + jitterSide;
  const fx = Math.cos(heading);
  const fy = Math.sin(heading);
  return {
    x: anchorX + fx * along - fy * side,
    y: anchorY + fy * along + fx * side,
  };
}

function distributeWeights(count, bodyCount) {
  const n = Math.max(1, Math.floor(bodyCount));
  const total = Math.max(n, Math.floor(count));
  const base = Math.floor(total / n);
  const extra = total - base * n;
  const weights = [];
  for (let i = 0; i < n; i += 1) weights.push(base + (i < extra ? 1 : 0));
  return weights;
}

function allocateBodyCounts(counts) {
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total <= MAX_BODIES) return counts.slice();
  const result = counts.map(() => 1);
  let remaining = Math.max(0, MAX_BODIES - counts.length);
  const extras = counts.map((value) => Math.max(0, value - 1));
  const extraTotal = extras.reduce((sum, value) => sum + value, 0);
  if (remaining > 0 && extraTotal > 0) {
    let assigned = 0;
    for (let i = 0; i < counts.length; i += 1) {
      const share = Math.floor((remaining * extras[i]) / extraTotal);
      result[i] += share;
      assigned += share;
    }
    for (let i = 0; i < counts.length && assigned < remaining; i += 1) {
      if (result[i] < counts[i]) {
        result[i] += 1;
        assigned += 1;
      }
    }
  }
  return result;
}

class Flight {
  constructor(state) {
    this.seed = state && Number.isFinite(Number(state.seed)) ? state.seed >>> 0 : 1;
    this.tick = 0;
    this.bodies = [];
    this.shots = [];
    this.events = [];
    this.nextBodyId = 1;
    this.lastRulesTick = state ? state.tick : 0;
    this.prevFleets = new Map();
    this.visualAnchors = new Map();
    this.initialize(state);
    if (state) this.snapshotRules(state);
  }

  initialize(state) {
    if (!state || !Array.isArray(state.fleets)) return;
    const fleets = state.fleets
      .filter(
        (fleet) =>
          fleet &&
          fleet.count > 0 &&
          (fleet.owner === 0 || fleet.owner === 1),
      )
      .slice()
      .sort((a, b) => a.id - b.id);
    if (fleets.length === 0) return;

    const counts = fleets.map((fleet) => Math.max(1, Math.floor(fleet.count)));
    const bodyCounts = allocateBodyCounts(counts);

    for (let fi = 0; fi < fleets.length; fi += 1) {
      const fleet = fleets[fi];
      const weights = distributeWeights(fleet.count, bodyCounts[fi]);
      const planet = fleet.planet !== null ? planetById(state, fleet.planet) : null;
      const target = fleet.target !== null ? planetById(state, fleet.target) : null;
      const group = [];
      for (let i = 0; i < weights.length; i += 1) {
        const body = this.makeBody(
          fleet.owner,
          fleet.kind,
          weights[i],
          fleet.x,
          fleet.y,
          Number.isFinite(fleet.angle) ? fleet.angle : 0,
          0,
        );
        body.fleetId = fleet.id;
        body.planet = fleet.planet;
        body.target = fleet.target;
        group.push(body);
      }

      if (planet) {
        const ringCounts = [0, 0, 0];
        for (let i = 0; i < group.length; i += 1) {
          group[i].ring = i % 3;
          ringCounts[group[i].ring] += 1;
        }
        const ranks = [0, 0, 0];
        for (const body of group) {
          const ring = body.ring;
          const rank = ranks[ring];
          ranks[ring] += 1;
          const angle = ringPhase(ring, 0) + (rank / Math.max(1, ringCounts[ring])) * TAU;
          const point = ringPoint(planet, ring, angle);
          body.slotOffset = wrapAngle(angle - ringPhase(ring, 0));
          body.x = point.x;
          body.y = point.y;
          body.z = point.z;
          body.heading = tangentHeading(planet, ring, angle);
          body.speed = ORBIT_RINGS[ring].speed * ringRadius(planet, ring);
          body.accel = 0;
          body.state = 'orbit';
          body.baseState = 'orbit';
          body.orbitPlanet = planet.id;
          body.arrivalPlanet = planet.id;
          body.scale = 1;
        }
      } else if (target) {
        const kind = getShipKind(fleet.kind);
        const fleetSpeed = kind.stats.speed || 55;
        const dx = target.x - fleet.x;
        const dy = target.y - fleet.y;
        const centerDistance = Math.hypot(dx, dy);
        const tripDistance = Math.max(0, centerDistance - (target.radius + 9));
        const tripTicks = Math.max(1, Math.round(tripDistance / (fleetSpeed * DT)));
        const arrivalLead = Math.min(
          tripTicks,
          Math.max(150, Math.round(tripTicks * 0.35)),
        );
        const arrivalStartTick = Math.max(0, tripTicks - arrivalLead);
        const arrivalStart = this.tick + arrivalStartTick;
        const landingTick = this.tick + tripTicks;
        const incoming = Math.atan2(dy, dx);
        for (const body of group) {
          body.tripTicks = tripTicks;
          body.arrivalLeadTicks = arrivalLead;
          body.arrivalStartTick = arrivalStart;
          body.launchTick = this.tick;
          body.orbitPlanet = target.id;
          body.arrivalPlanet = target.id;
        }
        this.assignDestSlots(fleet, target, group, incoming, arrivalStart, landingTick);
        for (let i = 0; i < group.length; i += 1) {
          const body = group[i];
          const slot = formationPoint(
            this.seed,
            body.id,
            fleet.id,
            fleet.angle,
            fleet.x,
            fleet.y,
            i,
          );
          body.x = slot.x;
          body.y = slot.y;
          body.heading = fleet.angle;
          body.speed = fleetSpeed;
          body.accel = 0;
          body.state = 'cruise';
          body.baseState = 'cruise';
        }
      } else {
        for (const body of group) {
          body.state = 'cruise';
          body.baseState = 'cruise';
          body.speed = 0;
          body.accel = 0;
        }
      }
    }
    this.enforceCap(state);
  }

  makeBody(owner, kind, weight, x, y, heading, speed) {
    const id = this.nextBodyId;
    this.nextBodyId += 1;
    const body = {
      id,
      owner,
      kind,
      weight,
      state: 'orbit',
      baseState: 'orbit',
      x,
      y,
      heading,
      speed,
      accel: 0,
      bank: 0,
      z: 0,
      scale: 1,
      engine: 0,
      seed: hashSeed(this.seed, id, 97),
      fleetId: null,
      planet: null,
      target: null,
      orbitPlanet: null,
      arrivalPlanet: null,
      sourcePlanet: null,
      ring: 0,
      slotOffset: 0,
      destRing: 0,
      destSlotOffset: 0,
      hasDestSlot: false,
      arrivalApplied: false,
      buildAge: 0,
      delay: 0,
      launchTick: 0,
      tripTicks: 0,
      arrivalLeadTicks: 0,
      arrivalStartTick: 0,
      fightTargetId: null,
      fightPhase: null,
      fightTimer: 0,
      fireCooldown: 0,
      wreckAge: 0,
      wreckLife: WRECK_BASE_TICKS,
      wreckSpin: 0,
      wreckDriftHeading: 0,
      wreckDriftSpeed: 0,
    };
    this.bodies.push(body);
    return body;
  }

  cloneBody(source, weight) {
    const copy = this.makeBody(
      source.owner,
      source.kind,
      weight,
      source.x,
      source.y,
      source.heading,
      source.speed,
    );
    copy.accel = source.accel;
    copy.bank = source.bank;
    copy.z = source.z;
    copy.scale = source.scale;
    copy.engine = source.engine;
    copy.fleetId = source.fleetId;
    copy.planet = source.planet;
    copy.target = source.target;
    copy.orbitPlanet = source.orbitPlanet;
    copy.arrivalPlanet = source.arrivalPlanet;
    copy.sourcePlanet = source.sourcePlanet;
    copy.ring = source.ring;
    copy.slotOffset = source.slotOffset;
    copy.destRing = source.destRing;
    copy.destSlotOffset = source.destSlotOffset;
    copy.hasDestSlot = source.hasDestSlot;
    copy.arrivalApplied = source.arrivalApplied;
    copy.buildAge = source.buildAge;
    copy.delay = source.delay;
    copy.launchTick = source.launchTick;
    copy.tripTicks = source.tripTicks;
    copy.arrivalLeadTicks = source.arrivalLeadTicks;
    copy.arrivalStartTick = source.arrivalStartTick;
    return copy;
  }

  snapshotRules(state) {
    this.prevFleets = new Map();
    for (const fleet of state.fleets || []) {
      if (!fleet || !(fleet.count > 0)) continue;
      this.prevFleets.set(fleet.id, {
        id: fleet.id,
        owner: fleet.owner,
        kind: fleet.kind,
        count: fleet.count,
        planet: fleet.planet,
        target: fleet.target,
        x: fleet.x,
        y: fleet.y,
        angle: fleet.angle,
      });
    }
  }

  livingCount() {
    let count = 0;
    for (const body of this.bodies) {
      if (body.state !== 'wreck' && body.weight > 0) count += 1;
    }
    return count;
  }

  step(state) {
    if (!state || !Array.isArray(state.planets)) return this;
    this._state = state;
    this.tick += 1;
    const rulesAdvanced = state.tick > this.lastRulesTick;
    let newEvents = [];
    if (rulesAdvanced) {
      newEvents = (state.events || []).filter(
        (event) => event && event.tick > this.lastRulesTick && event.tick <= state.tick,
      );
      this.handleLaunches(state, newEvents);
      this.handleFleetTransitions(state);
      this.reconcileCounts(state);
      this.enforceCap(state);
      this.copyEffects(newEvents);
    }
    this.updateVisualAnchors(state, rulesAdvanced);
    this.simulate(state);
    this.ageEffects();
    if (rulesAdvanced) {
      this.snapshotRules(state);
      this.lastRulesTick = state.tick;
    }
    return this;
  }

  handleLaunches(state, newEvents) {
    const launchEvents = newEvents.filter((event) => event.type === 'launch');
    if (launchEvents.length === 0) return;
    const flying = (state.fleets || [])
      .filter(
        (fleet) =>
          fleet &&
          fleet.count > 0 &&
          fleet.planet === null &&
          fleet.target !== null &&
          !this.prevFleets.has(fleet.id),
      )
      .sort((a, b) => a.id - b.id);
    const used = new Set();

    for (const event of launchEvents) {
      const fleet = flying.find(
        (candidate) =>
          !used.has(candidate.id) &&
          candidate.owner === event.owner &&
          candidate.kind === event.kind,
      );
      if (!fleet) continue;
      used.add(fleet.id);
      this.launchFleet(state, fleet, event);
    }
  }

  launchFleet(state, fleet, event) {
    const source = planetById(state, event.planet);
    const target = planetById(state, fleet.target);
    if (!source || !target) return;

    const candidates = this.bodies
      .filter((body) => {
        if (body.state === 'wreck' || !(body.weight > 0)) return false;
        if (body.owner !== event.owner || body.kind !== event.kind) return false;
        const previous = this.prevFleets.get(body.fleetId);
        return Boolean(
          previous &&
            previous.planet === source.id &&
            previous.owner === event.owner &&
            previous.kind === event.kind,
        );
      })
      .sort((a, b) => {
        const ha = hashUnit(this.seed, a.id, state.tick + 211);
        const hb = hashUnit(this.seed, b.id, state.tick + 211);
        return ha - hb || a.id - b.id;
      });

    let remaining = Math.max(0, Math.floor(event.count));
    const moved = [];
    for (const body of candidates) {
      if (remaining <= 0) break;
      if (body.weight <= remaining) {
        remaining -= body.weight;
        moved.push(body);
      } else {
        const copy = this.cloneBody(body, remaining);
        body.weight -= remaining;
        remaining = 0;
        moved.push(copy);
      }
    }
    if (moved.length === 0) return;

    const kind = getShipKind(fleet.kind);
    const fleetSpeed = kind.stats.speed || 55;
    const dx = target.x - source.x;
    const dy = target.y - source.y;
    const centerDistance = Math.hypot(dx, dy);
    const startDistance = source.radius + 9;
    const reach = target.radius + 9;
    const tripDistance = Math.max(0, centerDistance - startDistance - reach);
    const tripTicks = Math.max(1, Math.round(tripDistance / (fleetSpeed * DT)));
    const arrivalLead = Math.min(
      tripTicks,
      Math.max(150, Math.round(tripTicks * 0.35)),
    );
    const arrivalStartTick = this.tick + Math.max(0, tripTicks - arrivalLead);
    const landingTick = this.tick + tripTicks;
    const incoming = Math.atan2(dy, dx);
    const sorted = moved.slice().sort((a, b) => a.id - b.id);

    for (let i = 0; i < sorted.length; i += 1) {
      const body = sorted[i];
      body.fleetId = fleet.id;
      body.planet = fleet.planet;
      body.target = fleet.target;
      body.sourcePlanet = source.id;
      body.orbitPlanet = source.id;
      body.arrivalPlanet = target.id;
      body.launchTick = this.tick;
      body.tripTicks = tripTicks;
      body.arrivalLeadTicks = arrivalLead;
      body.arrivalStartTick = arrivalStartTick;
      body.arrivalApplied = false;
      body.delay =
        sorted.length <= 1
          ? 0
          : Math.round((i / (sorted.length - 1)) * LAUNCH_SPREAD_TICKS);
      body.state = 'leaving';
      body.baseState = 'leaving';
      body.fightTargetId = null;
      body.fightPhase = null;
      body.fightTimer = 0;
    }

    this.assignDestSlots(
      fleet,
      target,
      sorted,
      incoming,
      arrivalStartTick,
      landingTick,
    );
  }

  assignDestSlots(fleet, target, bodies, incomingAngle, arrivalStartTick, landingTick) {
    const sorted = bodies.slice().sort((a, b) => a.id - b.id);
    if (sorted.length === 0) return;
    const ringCounts = [0, 0, 0];
    for (let i = 0; i < sorted.length; i += 1) {
      sorted[i].destRing = i % 3;
      ringCounts[sorted[i].destRing] += 1;
    }
    const ranks = [0, 0, 0];
    const incoming =
      Number.isFinite(incomingAngle) ? incomingAngle : 0;
    const phaseTick = Number.isFinite(landingTick) ? landingTick : arrivalStartTick;
    for (const body of sorted) {
      const ring = body.destRing;
      const count = Math.max(1, ringCounts[ring]);
      const rank = ranks[ring];
      ranks[ring] += 1;
      const phaseAtTarget = ringPhase(ring, phaseTick);
      const near = ringDirectionAngle(ring, incoming + Math.PI);
      const spacing = Math.min(0.18, 1.4 / count);
      const spread = (rank - (count - 1) / 2) * spacing;
      const jitter = (hashUnit(this.seed, body.id, 61) - 0.5) * 0.06;
      const angleAtTarget = near + 0.35 + spread + jitter;
      body.destSlotOffset = wrapAngle(angleAtTarget - phaseAtTarget);
      body.hasDestSlot = true;
    }
  }

  assignDestSlotsForFleet(state, fleet, bodies) {
    if (!fleet || fleet.target === null) return;
    const target = planetById(state, fleet.target);
    if (!target) return;
    const seedBody = bodies[0];
    const arrivalStart = seedBody ? seedBody.arrivalStartTick : this.tick;
    const landingTick = seedBody
      ? seedBody.arrivalStartTick + seedBody.arrivalLeadTicks
      : this.tick;
    let incoming;
    const previous = this.prevFleets.get(fleet.id);
    if (previous && previous.target === fleet.target) {
      incoming = Math.atan2(target.y - previous.y, target.x - previous.x);
    } else {
      incoming = Math.atan2(target.y - fleet.y, target.x - fleet.x);
    }
    this.assignDestSlots(fleet, target, bodies, incoming, arrivalStart, landingTick);
  }

  applyDestSlot(body, planet, fleet) {
    if (!body.hasDestSlot) {
      const group = this.bodies
        .filter(
          (candidate) =>
            candidate.state !== 'wreck' &&
            candidate.weight > 0 &&
            candidate.fleetId === fleet.id,
        )
        .sort((a, b) => a.id - b.id);
      this.assignDestSlotsForFleet(this._state, fleet, group);
    }
    if (body.hasDestSlot && !body.arrivalApplied) {
      body.ring = body.destRing;
      body.slotOffset = body.destSlotOffset;
      body.arrivalApplied = true;
    }
  }

  handleFleetTransitions(state) {
    const current = new Map();
    for (const fleet of state.fleets || []) {
      if (fleet && fleet.count > 0) current.set(fleet.id, fleet);
    }
    const currentByPlanetOwnerKind = new Map();
    for (const fleet of current.values()) {
      if (fleet.planet === null) continue;
      const key = `${fleet.planet}:${fleet.owner}:${fleet.kind}`;
      if (!currentByPlanetOwnerKind.has(key)) currentByPlanetOwnerKind.set(key, fleet);
    }
    const outside = new Set();
    const reassignments = [];
    const orphans = [];

    for (const [id, previous] of this.prevFleets.entries()) {
      const now = current.get(id);
      if (previous.planet === null && previous.target !== null) {
        if (now && now.planet === null && now.target !== null) continue;
        const landedFleet =
          now && now.planet === previous.target ? now : null;
        const destination =
          landedFleet ||
          currentByPlanetOwnerKind.get(
            `${previous.target}:${previous.owner}:${previous.kind}`,
          );
        if (destination) {
          reassignments.push({
            from: id,
            to: destination.id,
            planet: previous.target,
          });
        } else {
          outside.add(id);
        }
      } else if (previous.planet !== null) {
        if (now) continue;
        const destination = currentByPlanetOwnerKind.get(
          `${previous.planet}:${previous.owner}:${previous.kind}`,
        );
        if (destination) {
          reassignments.push({
            from: id,
            to: destination.id,
            planet: previous.planet,
          });
        } else {
          outside.add(id);
        }
      }
    }

    for (const { from, to, planet } of reassignments) {
      for (const body of this.bodies) {
        if (body.state === 'wreck' || body.weight <= 0) continue;
        if (body.fleetId !== from) continue;
        body.fleetId = to;
        body.planet = planet;
        body.target = null;
        body.orbitPlanet = planet;
        body.arrivalPlanet = planet;
        if (body.state !== 'orbit' && body.state !== 'build') {
          body.state = 'arriving';
          body.baseState = 'arriving';
        }
      }
    }

    for (const body of this.bodies) {
      if (body.state === 'wreck' || body.weight <= 0) continue;
      if (body.fleetId === null || !this.prevFleets.has(body.fleetId)) continue;
      const parent = this.prevFleets.get(body.fleetId);
      if (parent && parent.planet === null && outside.has(body.fleetId)) {
        orphans.push(body);
      }
    }
    orphans.sort((a, b) => a.id - b.id);
    for (const body of orphans) {
      // A flying fleet that vanished without a destination lost every ship.
      this.killBody(body);
    }
  }

  reconcileCounts(state) {
    const groups = new Map();
    const currentIds = new Set();
    for (const fleet of state.fleets || []) {
      if (fleet && fleet.count > 0) currentIds.add(fleet.id);
    }
    for (const body of this.bodies) {
      if (body.state === 'wreck' || !(body.weight > 0)) continue;
      if (body.fleetId === null || !currentIds.has(body.fleetId)) {
        this.killBody(body);
        continue;
      }
      if (!groups.has(body.fleetId)) groups.set(body.fleetId, []);
      groups.get(body.fleetId).push(body);
    }

    const fleets = (state.fleets || [])
      .filter((fleet) => fleet && fleet.count > 0)
      .slice()
      .sort((a, b) => a.id - b.id);
    const contact = this.contactFleets(state);
    for (const fleet of fleets) {
      let group = groups.get(fleet.id) || [];
      const total = group.reduce((sum, body) => sum + body.weight, 0);
      if (total > fleet.count) {
        this.reduceGroup(fleet, group, total - fleet.count, contact);
      } else if (total < fleet.count) {
        this.growGroup(state, fleet, group, fleet.count - total);
      }
    }
  }

  contactFleets(state) {
    const contact = new Set();
    const flying = (state.fleets || []).filter(
      (fleet) =>
        fleet && fleet.count > 0 && fleet.planet === null && fleet.target !== null,
    );
    for (let i = 0; i < flying.length; i += 1) {
      for (let j = i + 1; j < flying.length; j += 1) {
        const a = flying[i];
        const b = flying[j];
        if (a.owner === b.owner) continue;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        if (dx * dx + dy * dy <= CONTACT_RADIUS * CONTACT_RADIUS) {
          contact.add(a.id);
          contact.add(b.id);
        }
      }
    }
    for (const planet of state.planets || []) {
      const present = (state.fleets || []).filter(
        (fleet) => fleet && fleet.count > 0 && fleet.planet === planet.id,
      );
      const owners = new Set(present.map((fleet) => fleet.owner));
      if (owners.size < 2) continue;
      for (const fleet of present) contact.add(fleet.id);
    }
    return contact;
  }

  deathPriority(body, contact, state) {
    const planet =
      body.orbitPlanet !== null
        ? planetById(state, body.orbitPlanet)
        : null;
    let radial = 0;
    if (planet) radial = Math.hypot(body.x - planet.x, body.y - planet.y);
    const fighting = body.state === 'fighting' || contact.has(body.fleetId) ? 200 : 0;
    const arriving = body.state === 'arriving' ? 40 : 0;
    return (
      fighting +
      arriving +
      body.ring * 6 +
      radial * 0.15 +
      hashUnit(this.seed, body.id, this.tick + 307) * 0.01
    );
  }

  reduceGroup(fleet, group, loss, contact) {
    const ordered = group
      .slice()
      .sort((a, b) => {
        const pa = this.deathPriority(a, contact, this._state);
        const pb = this.deathPriority(b, contact, this._state);
        return pb - pa || a.id - b.id;
      });
    let remaining = loss;
    for (const body of ordered) {
      if (remaining <= 0) break;
      if (body.weight > remaining) {
        body.weight -= remaining;
        remaining = 0;
      } else {
        remaining -= body.weight;
        this.killBody(body);
      }
    }
  }

  growGroup(state, fleet, group, gain) {
    let remaining = gain;
    const planet = fleet.planet !== null ? planetById(state, fleet.planet) : null;
    const kind = getShipKind(fleet.kind);
    const fleetSpeed = kind.stats.speed || 55;

    if (planet) {
      while (remaining > 0) {
        if (this.livingCount() < MAX_BODIES || this.makeRoom()) {
          const body = this.createBuildBody(planet, fleet);
          group.push(body);
          remaining -= 1;
        } else {
          break;
        }
      }
      while (remaining > 0) {
        const recipient = this.pickWeightRecipient(group);
        if (!recipient) break;
        recipient.weight += remaining;
        remaining = 0;
      }
      return;
    }

    if (fleet.planet === null && fleet.target !== null) {
      const target = planetById(state, fleet.target);
      if (!target) return;
      if (group.length === 0) {
        const tripDistance = Math.max(
          0,
          Math.hypot(target.x - fleet.x, target.y - fleet.y) -
            (target.radius + 9),
        );
        const tripTicks = Math.max(
          1,
          Math.round(tripDistance / (fleetSpeed * DT)),
        );
        const arrivalLead = Math.min(
          tripTicks,
          Math.max(150, Math.round(tripTicks * 0.35)),
        );
        const arrivalStart = this.tick + Math.max(0, tripTicks - arrivalLead);
        const body = this.makeBody(
          fleet.owner,
          fleet.kind,
          remaining,
          fleet.x,
          fleet.y,
          Number.isFinite(fleet.angle) ? fleet.angle : 0,
          0,
        );
        body.fleetId = fleet.id;
        body.planet = null;
        body.target = fleet.target;
        body.orbitPlanet = target.id;
        body.arrivalPlanet = target.id;
        body.launchTick = this.tick;
        body.tripTicks = tripTicks;
        body.arrivalLeadTicks = arrivalLead;
        body.arrivalStartTick = arrivalStart;
        const shouldArrive = this.tick >= arrivalStart;
        body.state = shouldArrive ? 'arriving' : 'cruise';
        body.baseState = body.state;
        body.ring = body.id % 3;
        body.destRing = body.ring;
        this.assignDestSlotsForFleet(state, fleet, [body]);
        if (shouldArrive) {
          body.ring = body.destRing;
          body.slotOffset = body.destSlotOffset;
          body.arrivalApplied = true;
        }
        group.push(body);
        return;
      }
      while (remaining > 0) {
        if (this.livingCount() < MAX_BODIES || this.makeRoom()) {
          const body = this.makeBody(
            fleet.owner,
            fleet.kind,
            1,
            fleet.x,
            fleet.y,
            Number.isFinite(fleet.angle) ? fleet.angle : 0,
            fleetSpeed,
          );
          body.fleetId = fleet.id;
          body.target = fleet.target;
          body.orbitPlanet = fleet.target;
          body.arrivalPlanet = fleet.target;
          body.state = 'cruise';
          body.baseState = 'cruise';
          body.ring = body.id % 3;
          body.destRing = body.ring;
          group.push(body);
          remaining -= 1;
        } else {
          const recipient = this.pickWeightRecipient(group);
          if (!recipient) break;
          recipient.weight += remaining;
          remaining = 0;
        }
      }
      return;
    }

    const recipient = this.pickWeightRecipient(group);
    if (recipient) recipient.weight += remaining;
  }

  pickWeightRecipient(group) {
    if (!group || group.length === 0) return null;
    const sorted = group
      .slice()
      .sort((a, b) => {
        if (a.weight !== b.weight) return a.weight - b.weight;
        const ha = hashUnit(this.seed, a.id, this.tick + 331);
        const hb = hashUnit(this.seed, b.id, this.tick + 331);
        return ha - hb || a.id - b.id;
      });
    return sorted[0] || null;
  }

  createBuildBody(planet, fleet) {
    const ring = hashUnit(this.seed, this.nextBodyId, 43) < 0.34
      ? 0
      : hashUnit(this.seed, this.nextBodyId, 47) < 0.5
        ? 1
        : 2;
    const angle = ringPhase(ring, this.tick) + hashUnit(this.seed, this.nextBodyId, 59) * TAU;
    const surface = planet.radius * PLANET_DRAW_SCALE;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const body = this.makeBody(
      fleet.owner,
      fleet.kind,
      1,
      planet.x + dx * surface,
      planet.y + dy * surface,
      Math.atan2(dy, dx),
      0,
    );
    body.fleetId = fleet.id;
    body.planet = planet.id;
    body.target = null;
    body.orbitPlanet = planet.id;
    body.arrivalPlanet = planet.id;
    body.ring = ring;
    body.slotOffset = wrapAngle(angle - ringPhase(ring, this.tick));
    body.state = 'build';
    body.baseState = 'build';
    body.buildAge = 0;
    body.scale = 0.35;
    body.z = 0.9;
    this.events.push({
      type: 'build',
      x: body.x,
      y: body.y,
      owner: body.owner,
      bodyId: body.id,
      tick: this.tick,
    });
    return body;
  }

  makeRoom() {
    let bestFleet = null;
    let bestBodies = null;
    const groups = new Map();
    for (const body of this.bodies) {
      if (body.state === 'wreck' || !(body.weight > 0)) continue;
      if (!groups.has(body.fleetId)) groups.set(body.fleetId, []);
      groups.get(body.fleetId).push(body);
    }
    for (const [fleetId, group] of groups.entries()) {
      if (group.length < 2) continue;
      if (
        !bestBodies ||
        group.length > bestBodies.length ||
        (group.length === bestBodies.length && fleetId < bestFleet)
      ) {
        bestFleet = fleetId;
        bestBodies = group;
      }
    }
    if (!bestBodies) return false;
    bestBodies.sort((a, b) => a.id - b.id);
    const survivor = bestBodies[0];
    const merged = bestBodies[1];
    survivor.weight += merged.weight;
    merged.state = 'wreck';
    merged.weight = 0;
    this.bodies = this.bodies.filter((body) => body !== merged);
    return true;
  }

  enforceCap(state) {
    let living = this.livingCount();
    let guard = 0;
    while (living > MAX_BODIES && guard < MAX_BODIES * 4) {
      if (!this.makeRoom()) break;
      living -= 1;
      guard += 1;
    }
  }

  killBody(body) {
    if (!body || body.state === 'wreck') return;
    const deathX = body.x;
    const deathY = body.y;
    const owner = body.owner;
    body.state = 'wreck';
    body.baseState = 'wreck';
    body.weight = 0;
    body.wreckAge = 0;
    body.wreckLife = WRECK_BASE_TICKS + Math.floor(hashUnit(this.seed, body.id, 67) * 12);
    body.wreckSpin = (hashUnit(this.seed, body.id, 73) - 0.5) * 5.6;
    body.wreckDriftHeading = body.heading + (hashUnit(this.seed, body.id, 79) - 0.5) * 0.9;
    body.wreckDriftSpeed = Math.max(6, Math.min(body.speed, 70) * 0.35);
    body.fightTargetId = null;
    body.fightPhase = null;
    body.fightTimer = 0;
    body.fleetId = null;
    body.planet = null;
    body.target = null;
    body.orbitPlanet = null;
    body.arrivalPlanet = null;
    body.z = 0;
    body.seed = hashSeed(this.seed, body.id, 97);
    this.events.push({
      type: 'death',
      x: deathX,
      y: deathY,
      owner,
      seed: body.seed,
      bodyId: body.id,
      tick: this.tick,
    });
  }

  copyEffects(newEvents) {
    for (const event of newEvents) {
      if (event.type === 'capture') {
        this.events.push({
          type: 'capture',
          planet: event.planet,
          previousOwner: event.previousOwner,
          newOwner: event.newOwner,
          tick: this.tick,
        });
      } else if (event.type === 'launch') {
        this.events.push({
          type: 'launch',
          planet: event.planet,
          owner: event.owner,
          count: event.count,
          kind: event.kind,
          tick: this.tick,
        });
      }
    }
  }

  updateVisualAnchors(state, rulesAdvanced) {
    const frozen = winner(state) !== null;
    const flyingIds = new Set();
    for (const fleet of state.fleets || []) {
      if (
        !fleet ||
        !(fleet.count > 0) ||
        fleet.planet !== null ||
        fleet.target === null
      ) {
        continue;
      }
      if (!frozen) {
        this.visualAnchors.delete(fleet.id);
        continue;
      }
      flyingIds.add(fleet.id);
      let anchor = this.visualAnchors.get(fleet.id);
      if (!anchor) {
        anchor = {
          x: fleet.x,
          y: fleet.y,
          heading: Number.isFinite(fleet.angle) ? fleet.angle : 0,
          speed: 0,
          landed: false,
        };
        this.visualAnchors.set(fleet.id, anchor);
      }
      if (!anchor.landed) {
        const target = planetById(state, fleet.target);
        if (!target) {
          anchor.landed = true;
          anchor.speed = 0;
          continue;
        }
        const stop = target.radius * PLANET_DRAW_SCALE + 6;
        const dx = target.x - anchor.x;
        const dy = target.y - anchor.y;
        const distance = Math.hypot(dx, dy);
        if (distance <= stop + 0.01) {
          anchor.landed = true;
          anchor.speed = 0;
        } else {
          const remaining = distance - stop;
          const speed = 110;
          const stepLength = Math.min(remaining, speed * DT);
          anchor.heading = Math.atan2(dy, dx);
          anchor.speed = speed;
          anchor.x += (dx / distance) * stepLength;
          anchor.y += (dy / distance) * stepLength;
        }
      }
    }
    for (const id of Array.from(this.visualAnchors.keys())) {
      if (!flyingIds.has(id)) this.visualAnchors.delete(id);
    }
  }

  shouldArrive(body, fleet, target, fleetSpeed) {
    if (this.tick >= body.arrivalStartTick) return true;
    const reach = target.radius + 9;
    const distance = Math.hypot(target.x - fleet.x, target.y - fleet.y);
    const remainingTicks =
      Math.max(0, distance - reach) / Math.max(1, fleetSpeed * DT);
    return remainingTicks <= Math.max(1, body.arrivalLeadTicks);
  }

  inRing(body, planet) {
    const ring = body.ring;
    if (!ORBIT_RINGS[ring]) return false;
    const radius = ringRadius(planet, ring);
    const distance = ringPlaneRadius(planet, ring, body.x, body.y);
    return Math.abs(distance - radius) <= RING_TOLERANCE;
  }

  buildContext(state) {
    const curFleets = new Map();
    const curPlanets = new Map();
    for (const planet of state.planets || []) curPlanets.set(planet.id, planet);
    for (const fleet of state.fleets || []) {
      if (!fleet || !(fleet.count > 0)) continue;
      curFleets.set(fleet.id, fleet);
    }

    const bodiesByFleet = new Map();
    const bodiesById = new Map();
    const fleetRanks = new Map();
    for (const fleet of curFleets.values()) bodiesByFleet.set(fleet.id, []);
    for (const body of this.bodies) {
      if (body.state === 'wreck' || !(body.weight > 0)) continue;
      bodiesById.set(body.id, body);
      if (!bodiesByFleet.has(body.fleetId)) bodiesByFleet.set(body.fleetId, []);
      bodiesByFleet.get(body.fleetId).push(body);
    }
    for (const group of bodiesByFleet.values()) {
      group.sort((a, b) => a.id - b.id);
      for (let i = 0; i < group.length; i += 1) {
        fleetRanks.set(group[i].id, i);
      }
    }

    const fleetVelocity = new Map();
    for (const fleet of curFleets.values()) {
      if (fleet.planet !== null || fleet.target === null) continue;
      const kind = getShipKind(fleet.kind);
      const fleetSpeed = kind.stats.speed || 55;
      const anchor = this.visualAnchors.get(fleet.id);
      if (anchor && anchor.speed > 0) {
        fleetVelocity.set(fleet.id, {
          x: Math.cos(anchor.heading) * anchor.speed,
          y: Math.sin(anchor.heading) * anchor.speed,
          speed: anchor.speed,
          heading: anchor.heading,
        });
        continue;
      }
      const previous = this.prevFleets.get(fleet.id);
      let vx = 0;
      let vy = 0;
      if (previous && previous.planet === null) {
        vx = (fleet.x - previous.x) / DT;
        vy = (fleet.y - previous.y) / DT;
      }
      if (!(vx * vx + vy * vy > 0.01)) {
        const heading = Number.isFinite(fleet.angle) ? fleet.angle : 0;
        vx = Math.cos(heading) * fleetSpeed;
        vy = Math.sin(heading) * fleetSpeed;
      }
      const speed = Math.hypot(vx, vy);
      const capped = clamp(speed, 0, fleetSpeed);
      const heading = speed > 0.001 ? Math.atan2(vy, vx) : (fleet.angle || 0);
      fleetVelocity.set(fleet.id, {
        x: speed > 0.001 ? (vx / speed) * capped : 0,
        y: speed > 0.001 ? (vy / speed) * capped : 0,
        speed: capped,
        heading,
      });
    }

    const fleetCombat = new Map();
    const combat = winner(state) === null;
    if (combat) {
      const link = (a, b) => {
        if (!fleetCombat.has(a)) fleetCombat.set(a, new Set());
        if (!fleetCombat.has(b)) fleetCombat.set(b, new Set());
        fleetCombat.get(a).add(b);
        fleetCombat.get(b).add(a);
      };
      const flying = Array.from(curFleets.values()).filter(
        (fleet) => fleet.planet === null && fleet.target !== null,
      );
      for (let i = 0; i < flying.length; i += 1) {
        for (let j = i + 1; j < flying.length; j += 1) {
          const a = flying[i];
          const b = flying[j];
          if (a.owner === b.owner) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          if (dx * dx + dy * dy <= CONTACT_RADIUS * CONTACT_RADIUS) {
            link(a.id, b.id);
          }
        }
      }
      for (const planet of state.planets || []) {
        const present = Array.from(curFleets.values()).filter(
          (fleet) => fleet.planet === planet.id,
        );
        const owners = new Set(present.map((fleet) => fleet.owner));
        if (owners.size < 2) continue;
        for (const fleet of present) {
          for (const other of present) {
            if (fleet.id !== other.id && fleet.owner !== other.owner) {
              link(fleet.id, other.id);
            }
          }
        }
      }
    }

    return {
      state,
      curFleets,
      curPlanets,
      bodiesByFleet,
      bodiesById,
      fleetRanks,
      fleetVelocity,
      fleetCombat,
      isFrozen: winner(state) !== null,
    };
  }

  updateOrbitSlots(ctx) {
    const contexts = new Map();
    for (const body of this.bodies) {
      if (body.state === 'wreck' || !(body.weight > 0)) continue;
      let state = body.state;
      if (state === 'fighting') state = body.baseState;
      if (state === 'arriving') continue;
      if (state !== 'orbit' && state !== 'build' && !(state === 'leaving' && body.delay > 0)) {
        continue;
      }
      const planetId = body.orbitPlanet;
      if (planetId === null || !ctx.curPlanets.has(planetId)) continue;
      const key = `${planetId}:${body.owner}:${body.ring}`;
      if (!contexts.has(key)) contexts.set(key, []);
      contexts.get(key).push(body);
    }
    for (const group of contexts.values()) {
      group.sort((a, b) => a.id - b.id);
      for (let i = 0; i < group.length; i += 1) {
        const body = group[i];
        const desired = (i / group.length) * TAU;
        const delta = wrapAngle(desired - body.slotOffset);
        const step = clamp(delta, -SLOT_EASE_RATE * DT, SLOT_EASE_RATE * DT);
        body.slotOffset = wrapAngle(body.slotOffset + step);
      }
    }
  }

  simulate(state) {
    this._state = state;
    const ctx = this.buildContext(state);
    this.updateOrbitSlots(ctx);

    for (const body of this.bodies) {
      if (body.state === 'wreck') {
        this.updateWreck(body);
        continue;
      }
      if (!(body.weight > 0)) {
        this.killBody(body);
        continue;
      }
      const fleet = ctx.curFleets.get(body.fleetId);
      if (!fleet) {
        this.killBody(body);
        continue;
      }
      body.owner = fleet.owner;
      body.kind = fleet.kind;
      body.planet = fleet.planet;
      body.target = fleet.target;

      this.updateVisualMode(body, fleet, ctx);
      const base = this.baseGoal(body, fleet, ctx);
      let goalX = base.x;
      let goalY = base.y;
      let desiredSpeed = base.desiredSpeed;
      let fighting = false;

      if (
        !ctx.isFrozen &&
        body.state !== 'build' &&
        !(body.state === 'leaving' && body.delay > 0)
      ) {
        const fight = this.applyFight(body, fleet, base, ctx);
        if (fight) {
          fighting = true;
          goalX = fight.x;
          goalY = fight.y;
          desiredSpeed = fight.desiredSpeed;
        }
      }

      if (fighting) body.state = 'fighting';
      this.integrate(body, goalX, goalY, desiredSpeed, ctx);
    }
  }

  updateVisualMode(body, fleet, ctx) {
    if (body.state === 'fighting') body.state = body.baseState || 'orbit';
    const planet =
      fleet.planet !== null ? ctx.curPlanets.get(fleet.planet) : null;
    const target =
      fleet.target !== null ? ctx.curPlanets.get(fleet.target) : null;

    if (fleet.planet !== null && planet) {
      body.orbitPlanet = planet.id;
      body.arrivalPlanet = planet.id;
      if (body.state === 'build') {
        body.baseState = 'build';
        return;
      }
      if (body.state === 'leaving') {
        body.delay = 0;
        body.state = 'orbit';
        body.baseState = 'orbit';
        return;
      }
      if (body.state === 'orbit') {
        body.baseState = 'orbit';
        return;
      }
      if (body.state === 'arriving') {
        if (this.inRing(body, planet)) {
          body.state = 'orbit';
          body.baseState = 'orbit';
        } else {
          body.baseState = 'arriving';
        }
        return;
      }
      this.applyDestSlot(body, planet, fleet);
      if (this.inRing(body, planet)) {
        body.state = 'orbit';
        body.baseState = 'orbit';
      } else {
        body.state = 'arriving';
        body.baseState = 'arriving';
      }
      return;
    }

    if (fleet.planet === null && fleet.target !== null && target) {
      body.arrivalPlanet = target.id;
      const anchor = this.visualAnchors.get(fleet.id);
      const anchorLanded = Boolean(anchor && anchor.landed);

      if (body.state === 'leaving' && body.delay > 0) {
        body.delay -= 1;
        body.orbitPlanet = body.sourcePlanet !== null ? body.sourcePlanet : target.id;
        body.baseState = 'leaving';
        if (body.delay > 0) return;
      }
      body.orbitPlanet = target.id;

      if (body.state === 'orbit') {
        body.baseState = 'orbit';
        return;
      }
      if (body.state === 'arriving') {
        if (this.inRing(body, target)) {
          body.state = 'orbit';
          body.baseState = 'orbit';
        } else {
          body.baseState = 'arriving';
        }
        return;
      }
      const kind = getShipKind(fleet.kind);
      const fleetSpeed = kind.stats.speed || 55;
      const shouldArrive =
        ctx.isFrozen ||
        anchorLanded ||
        this.shouldArrive(body, fleet, target, fleetSpeed);
      if (shouldArrive) {
        this.applyDestSlot(body, target, fleet);
        body.state = 'arriving';
        body.baseState = 'arriving';
      } else {
        body.state = 'cruise';
        body.baseState = 'cruise';
      }
      return;
    }

    body.orbitPlanet = null;
    body.arrivalPlanet = null;
    body.state = 'cruise';
    body.baseState = 'cruise';
  }

  baseGoal(body, fleet, ctx) {
    const state = body.state === 'fighting' ? body.baseState : body.state;

    if (
      state === 'orbit' ||
      state === 'build' ||
      (state === 'leaving' && body.delay > 0)
    ) {
      const planet = ctx.curPlanets.get(body.orbitPlanet);
      if (planet) {
        return this.ringControl(
          planet,
          body.ring,
          body,
          this.tick,
          state === 'build' ? 'build' : state === 'orbit' ? 'orbit' : 'leaving',
        );
      }
    }

    if (state === 'arriving') {
      const planet = ctx.curPlanets.get(body.arrivalPlanet || body.orbitPlanet);
      if (planet) {
        return this.ringControl(planet, body.ring, body, this.tick, 'arriving');
      }
    }

    if (state === 'cruise' || state === 'leaving') {
      const anchor = this.visualAnchors.get(fleet.id);
      const velocity = ctx.fleetVelocity.get(fleet.id) || {
        x: 0,
        y: 0,
        speed: 0,
        heading: Number.isFinite(fleet.angle) ? fleet.angle : 0,
      };
      let anchorX = anchor ? anchor.x : fleet.x;
      let anchorY = anchor ? anchor.y : fleet.y;
      let heading = velocity.speed > 0.5
        ? velocity.heading
        : (Number.isFinite(fleet.angle) ? fleet.angle : 0);
      if (anchor && anchor.speed > 0.5) heading = anchor.heading;
      const rank = ctx.fleetRanks.get(body.id) || 0;
      const slot = formationPoint(
        this.seed,
        body.id,
        fleet.id,
        heading,
        anchorX,
        anchorY,
        rank,
      );
      const goalX = slot.x + velocity.x * LOOKAHEAD_CRUISE_SECONDS;
      const goalY = slot.y + velocity.y * LOOKAHEAD_CRUISE_SECONDS;
      const distance = Math.hypot(goalX - body.x, goalY - body.y);
      const desiredHeading =
        distance > 1e-6
          ? Math.atan2(goalY - body.y, goalX - body.x)
          : body.heading;
      const align = Math.cos(wrapAngle(desiredHeading - body.heading));
      const desiredSpeed = clamp(
        velocity.speed * Math.max(0, align) + clamp(distance * 1.6, 0, 72),
        0,
        TARGET_MAX_SPEED,
      );
      return { x: goalX, y: goalY, desiredSpeed };
    }

    // Fallback: hold near the rules anchor.
    return { x: fleet.x, y: fleet.y, desiredSpeed: 0 };
  }

  pickFightTarget(body, targets, cycle) {
    const scored = targets.map((candidate) => ({
      candidate,
      score:
        Math.hypot(candidate.x - body.x, candidate.y - body.y) +
        hashUnit(this.seed, cycle + body.id, candidate.id + 13) * 18,
    }));
    scored.sort((a, b) => a.score - b.score || a.candidate.id - b.candidate.id);
    const pool = scored.slice(0, Math.min(3, scored.length));
    const index =
      Math.floor(hashUnit(this.seed, cycle * 13 + body.id, 149) * pool.length) %
      pool.length;
    return pool[index].candidate;
  }

  ringControl(planet, ring, body, tick, mode) {
    const radius = ringRadius(planet, ring);
    const angularSpeed = ORBIT_RINGS[ring].speed;
    const ringSpeed = angularSpeed * radius;
    const bodyAngle = ringAngleOfPoint(planet, ring, body.x, body.y);
    const slotAngle = ringPhase(ring, tick) + body.slotOffset;
    const delta = wrapAngle(slotAngle - bodyAngle);
    const planeRadius = ringPlaneRadius(planet, ring, body.x, body.y);
    const planeError = planeRadius - radius;
    const ringAtBody = ringPoint(planet, ring, bodyAngle);
    const screenGap = Math.hypot(body.x - ringAtBody.x, body.y - ringAtBody.y);
    const radialError = planeError >= 0 ? screenGap : -screenGap;
    let maxStep = 0.5;
    if (mode === 'arriving') {
      maxStep = radialError > 24 ? 0.8 : radialError > 7 ? 0.45 : 0.28;
    } else if (mode === 'build') {
      maxStep = 0.2;
    }
    const step =
      delta >= 0
        ? clamp(delta, 0.1, maxStep)
        : mode === 'arriving'
          ? 0.2
          : 0.16;
    const goalAngle = bodyAngle + step;
    const ringGoal = ringPoint(planet, ring, goalAngle);
    let goalX = ringGoal.x;
    let goalY = ringGoal.y;
    if (Math.abs(radialError) < 26) {
      const correction = clamp(-radialError * 1.5, -18, 18);
      const ideal = ringPoint(planet, ring, bodyAngle);
      const rvx = ideal.x - planet.x;
      const rvy = ideal.y - planet.y;
      const radialLength = Math.hypot(rvx, rvy);
      if (radialLength > 1e-6) {
        goalX += (rvx / radialLength) * correction;
        goalY += (rvy / radialLength) * correction;
      }
    }
    const tangent = tangentHeading(planet, ring, bodyAngle);
    const tangentialSpeed =
      body.speed * Math.cos(wrapAngle(body.heading - tangent));
    const forwardError = delta * radius;

    let desired = ringSpeed;
    if (mode === 'orbit' || mode === 'leaving') {
      const tangential =
        ringSpeed +
        clamp(forwardError * 0.9, -ringSpeed * 0.8, 65) +
        0.9 * (ringSpeed - tangentialSpeed);
      const radialComponent = clamp(radialError * 0.8, -30, 30);
      desired = Math.hypot(radialComponent, tangential);
    } else if (mode === 'arriving') {
      const far = Math.abs(radialError);
      const tangential =
        far > 28
          ? ringSpeed +
            clamp(forwardError * 0.35, -ringSpeed * 0.35, 35) +
            0.35 * (ringSpeed - tangentialSpeed)
          : ringSpeed +
            clamp(forwardError * 1.7, -ringSpeed * 0.85, 70) +
            0.7 * (ringSpeed - tangentialSpeed);
      const radialComponent = clamp(radialError * 1.35, -45, 105);
      desired = Math.hypot(radialComponent, tangential);
      if (radialError > 0) {
        const radialBrake = Math.sqrt(
          ringSpeed * ringSpeed +
            2 * MAX_ACCEL * 0.32 * Math.max(0, radialError - 0.5),
        );
        desired = Math.min(desired, radialBrake);
      } else if (radialError < -2) {
        desired = Math.min(
          desired,
          ringSpeed + (-radialError) * 2.5 + 15,
        );
      }
    } else {
      const tangential = 6;
      const radialComponent = clamp(-radialError * 1.35, 0, 38);
      desired = Math.min(
        Math.hypot(radialComponent, tangential),
        42,
      );
    }

    return {
      x: goalX,
      y: goalY,
      desiredSpeed: clamp(desired, 0, TARGET_MAX_SPEED),
    };
  }

  applyFight(body, fleet, base, ctx) {
    const hostileFleets = ctx.fleetCombat.get(fleet.id);
    if (!hostileFleets || hostileFleets.size === 0) {
      body.fightTargetId = null;
      body.fightPhase = null;
      body.fightTimer = 0;
      return null;
    }

    const targets = [];
    for (const hostileId of Array.from(hostileFleets).sort((a, b) => a - b)) {
      const group = ctx.bodiesByFleet.get(hostileId) || [];
      for (const candidate of group) {
        if (candidate.state !== 'wreck' && candidate.weight > 0) {
          targets.push(candidate);
        }
      }
    }
    if (targets.length === 0) {
      body.fightTargetId = null;
      body.fightPhase = null;
      body.fightTimer = 0;
      return null;
    }
    targets.sort((a, b) => a.id - b.id);

    let target =
      body.fightTargetId !== null ? ctx.bodiesById.get(body.fightTargetId) : null;
    if (!target || target.state === 'wreck' || !(target.weight > 0)) target = null;
    if (!target) {
      const cycle = Math.floor(this.tick / 48) + body.id;
      target = this.pickFightTarget(body, targets, cycle);
      body.fightTargetId = target.id;
      body.fightPhase = 'run';
      body.fightTimer = 18 + Math.floor(hashUnit(this.seed, body.id, 157) * 10);
      body.fireCooldown = Math.floor(
        hashUnit(this.seed, body.id, this.tick + 233) * 18,
      );
    }

    if (body.fightPhase === null) {
      body.fightPhase = 'run';
      body.fightTimer = 18 + Math.floor(hashUnit(this.seed, body.id, 163) * 10);
      body.fireCooldown = Math.floor(
        hashUnit(this.seed, body.id, this.tick + 239) * 18,
      );
    }
    body.fightTimer -= 1;
    if (body.fightTimer <= 0) {
      if (body.fightPhase === 'run') {
        body.fightPhase = 'pull';
        body.fightTimer = 11 + Math.floor(hashUnit(this.seed, body.id, this.tick + 173) * 8);
      } else if (body.fightPhase === 'pull') {
        body.fightPhase = 'rejoin';
        body.fightTimer = 10 + Math.floor(hashUnit(this.seed, body.id, this.tick + 179) * 7);
      } else {
        body.fightPhase = 'run';
        body.fightTimer = 18 + Math.floor(hashUnit(this.seed, body.id, this.tick + 181) * 10);
        const cycle = Math.floor(this.tick / 48) + body.id;
        target = this.pickFightTarget(body, targets, cycle);
        body.fightTargetId = target.id;
        body.fireCooldown = Math.floor(
          hashUnit(this.seed, body.id, this.tick + 241) * 18,
        );
      }
    }

    if (body.fightPhase === 'rejoin') {
      return { x: base.x, y: base.y, desiredSpeed: Math.max(30, base.desiredSpeed) };
    }

    const dx = target.x - body.x;
    const dy = target.y - body.y;
    const distance = Math.hypot(dx, dy);
    const ux = distance > 1e-6 ? dx / distance : Math.cos(body.heading);
    const uy = distance > 1e-6 ? dy / distance : Math.sin(body.heading);
    const px = -uy;
    const py = ux;
    const spread = (hashUnit(this.seed, body.id, 197) - 0.5) * 12;
    const planet =
      fleet.planet !== null ? ctx.curPlanets.get(fleet.planet) : null;

    if (planet) {
      const ring = body.ring;
      const radius = ringRadius(planet, ring);
      const bodyAngle = ringAngleOfPoint(planet, ring, body.x, body.y);
      const targetAngle = ringAngleOfPoint(planet, ring, target.x, target.y);
      const delta = wrapAngle(targetAngle - bodyAngle);
      const step = delta > 0 ? clamp(delta, 0.18, 0.35) : 0.22;
      const goalAngle = bodyAngle + step + spread * 0.004;
      const ringGoal = ringPoint(planet, ring, goalAngle);
      let goalX = ringGoal.x;
      let goalY = ringGoal.y;
      const planeRadius = ringPlaneRadius(planet, ring, body.x, body.y);
      const planeError = planeRadius - radius;
      const ringAtBody = ringPoint(planet, ring, bodyAngle);
      const screenGap = Math.hypot(body.x - ringAtBody.x, body.y - ringAtBody.y);
      const radialError = planeError >= 0 ? screenGap : -screenGap;
      const correction = clamp(-radialError * 1.5, -16, 16);
      const radialLength =
        Math.hypot(ringAtBody.x - planet.x, ringAtBody.y - planet.y) || 1;
      goalX += ((ringAtBody.x - planet.x) / radialLength) * correction;
      goalY += ((ringAtBody.y - planet.y) / radialLength) * correction;
      if (body.fightPhase === 'pull') {
        goalX += ((ringAtBody.x - planet.x) / radialLength) * 14;
        goalY += ((ringAtBody.y - planet.y) / radialLength) * 14;
      }
      if (
        body.fightPhase === 'run' &&
        body.fireCooldown <= 0 &&
        distance < 110
      ) {
        const originX = body.x + Math.cos(body.heading) * 4;
        const originY = body.y + Math.sin(body.heading) * 4;
        const hitX =
          target.x + (hashUnit(this.seed, body.id + this.tick, 223) - 0.5) * 6;
        const hitY =
          target.y + (hashUnit(this.seed, body.id + this.tick, 227) - 0.5) * 6;
        this.shots.push({
          shooter: body.id,
          target: target.id,
          x1: originX,
          y1: originY,
          x2: hitX,
          y2: hitY,
          tick: this.tick,
        });
        body.fireCooldown =
          18 + Math.floor(hashUnit(this.seed, body.id, this.tick + 229) * 12);
      }
      return {
        x: goalX,
        y: goalY,
        desiredSpeed: clamp(
          30 + distance * 0.8,
          30,
          Math.min(TARGET_MAX_SPEED, radius * 1.15),
        ),
      };
    }

    if (body.fightPhase === 'run') {
      const beyond = 14 + hashUnit(this.seed, body.id, 199) * 8;
      return {
        x: target.x + ux * beyond + px * spread,
        y: target.y + uy * beyond + py * spread,
        desiredSpeed: clamp(46 + distance * 1.8, 46, TARGET_MAX_SPEED),
      };
    }

    const pull = 22 + hashUnit(this.seed, body.id, 211) * 10;
    if (body.fireCooldown <= 0 && distance < 110) {
      const originX = body.x + Math.cos(body.heading) * 4;
      const originY = body.y + Math.sin(body.heading) * 4;
      const hitX = target.x + (hashUnit(this.seed, body.id + this.tick, 223) - 0.5) * 6;
      const hitY = target.y + (hashUnit(this.seed, body.id + this.tick, 227) - 0.5) * 6;
      this.shots.push({
        shooter: body.id,
        target: target.id,
        x1: originX,
        y1: originY,
        x2: hitX,
        y2: hitY,
        tick: this.tick,
      });
      body.fireCooldown =
        18 + Math.floor(hashUnit(this.seed, body.id, this.tick + 229) * 12);
    }
    return {
      x: target.x - ux * 10 + px * pull,
      y: target.y - uy * 10 + py * pull,
      desiredSpeed: clamp(46 + distance * 1.6, 46, TARGET_MAX_SPEED),
    };
  }

  integrate(body, goalX, goalY, desiredSpeed, ctx) {
    const dx = goalX - body.x;
    const dy = goalY - body.y;
    const distance = Math.hypot(dx, dy);
    let turn = 0;
    if (distance > 1e-6) {
      const desiredHeading = Math.atan2(dy, dx);
      const delta = wrapAngle(desiredHeading - body.heading);
      turn = clamp(delta, -MAX_TURN_PER_TICK, MAX_TURN_PER_TICK);
      body.heading = wrapAngle(body.heading + turn);
    }

    let desiredAccel = clamp((desiredSpeed - body.speed) * 2.2, -MAX_ACCEL, MAX_ACCEL);
    const headroom = MAX_SPEED - body.speed;
    if (desiredAccel > 0 && headroom < 12) {
      desiredAccel = Math.min(desiredAccel, Math.max(0, headroom) * 4);
    }
    const accelChange = MAX_JERK * DT;
    body.accel += clamp(desiredAccel - body.accel, -accelChange, accelChange);
    body.accel = clamp(body.accel, -MAX_ACCEL, MAX_ACCEL);

    let nextSpeed = body.speed + body.accel * DT;
    if (nextSpeed > MAX_SPEED) nextSpeed = MAX_SPEED;
    if (nextSpeed < 0) nextSpeed = 0;
    body.speed = nextSpeed;
    body.x += Math.cos(body.heading) * body.speed * DT;
    body.y += Math.sin(body.heading) * body.speed * DT;

    const targetBank = clamp((turn / MAX_TURN_PER_TICK) * 0.55, -0.55, 0.55);
    body.bank += clamp(targetBank - body.bank, -0.07, 0.07);
    body.engine = clamp(
      0.35 +
        (body.speed / MAX_SPEED) * 0.55 +
        (Math.max(0, body.accel) / MAX_ACCEL) * 0.25,
      0,
      1,
    );

    if (body.baseState === 'build' && body.state === 'build') {
      body.buildAge += 1;
      const progress = clamp(body.buildAge / BUILD_TICKS, 0, 1);
      body.scale = 0.35 + 0.65 * easeOutQuad(progress);
      if (body.buildAge >= BUILD_TICKS) {
        const planet = ctx.curPlanets.get(body.orbitPlanet);
        if (planet && this.inRing(body, planet)) {
          body.state = 'orbit';
          body.baseState = 'orbit';
          body.scale = 1;
        } else if (body.buildAge >= BUILD_TICKS + 50) {
          body.state = 'orbit';
          body.baseState = 'orbit';
          body.scale = 1;
        }
      }
    } else {
      body.scale = 1;
    }

    body.fireCooldown = Math.max(0, body.fireCooldown - 1);

    const visualState = body.state === 'fighting' ? body.baseState : body.state;
    if (
      (visualState === 'orbit' ||
        visualState === 'build' ||
        visualState === 'arriving' ||
        (visualState === 'leaving' && body.delay > 0)) &&
      body.orbitPlanet !== null
    ) {
      const planet = ctx.curPlanets.get(body.orbitPlanet);
      if (planet) {
        const ring = body.ring;
        const angle = ringPhase(ring, this.tick) + body.slotOffset;
        body.z = ringPoint(planet, ring, angle).z;
      } else {
        body.z = 0;
      }
    } else {
      body.z = 0;
    }
  }

  updateWreck(body) {
    body.wreckAge += 1;
    const ageRatio = clamp(body.wreckAge / Math.max(1, body.wreckLife), 0, 1);
    const drift = body.wreckDriftSpeed * (1 - ageRatio);
    body.x += Math.cos(body.wreckDriftHeading) * drift * DT;
    body.y += Math.sin(body.wreckDriftHeading) * drift * DT;
    body.heading = wrapAngle(body.heading + body.wreckSpin * DT);
    body.bank = clamp(body.bank + body.wreckSpin * 0.35 * DT, -1.2, 1.2);
    body.scale = 1 - 0.3 * ageRatio;
    body.engine = 0;
    body.z = 0;
  }

  ageEffects() {
    if (this.bodies.some((body) => body.state === 'wreck' && body.wreckAge >= body.wreckLife)) {
      this.bodies = this.bodies.filter(
        (body) => !(body.state === 'wreck' && body.wreckAge >= body.wreckLife),
      );
    }

    if (this.shots.length > 0) {
      const living = new Set();
      for (const body of this.bodies) {
        if (body.state !== 'wreck' && body.weight > 0) living.add(body.id);
      }
      this.shots = this.shots.filter(
        (shot) =>
          this.tick - shot.tick <= SHOT_TICKS &&
          living.has(shot.shooter) &&
          living.has(shot.target),
      );
    }

    if (this.events.length > 0) {
      const cutoff = this.tick - VISUAL_EVENT_TICKS;
      this.events = this.events.filter((event) => event.tick >= cutoff);
    }
  }
}

export function createFlight(state) {
  return new Flight(state);
}

export { ORBIT_RINGS, ringPlaneRadius, ringRadius };
