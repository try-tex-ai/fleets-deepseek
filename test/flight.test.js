import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';
import {
  createFlight,
  MAX_BODIES,
  RING_TOLERANCE,
  ringPlaneRadius,
  ringRadius,
} from '../game/draw/flight.js';
import { PLANET_DRAW_SCALE } from '../game/theme.js';

const TAU = Math.PI * 2;
const SPEED_LIMIT = 140;
const TURN_LIMIT_DEGREES = 4;
const ACCEL_LIMIT = 100;
const JERK_LIMIT = 240;
const LANDING_SETTLE_LIMIT = 120;

function wrapAngle(angle) {
  let value = angle % TAU;
  if (value > Math.PI) value -= TAU;
  if (value <= -Math.PI) value += TAU;
  return value;
}

function livingBodies(flight) {
  return flight.bodies.filter(
    (body) => body.state !== 'wreck' && body.weight > 0,
  );
}

function countMismatch(flight, state) {
  const byFleet = new Map();
  const byPlanet = new Map();
  for (const body of flight.bodies) {
    if (body.state === 'wreck' || !(body.weight > 0)) continue;
    byFleet.set(body.fleetId, (byFleet.get(body.fleetId) || 0) + body.weight);
    if (body.planet !== null) {
      const key = `${body.planet}:${body.owner}`;
      byPlanet.set(key, (byPlanet.get(key) || 0) + body.weight);
    }
  }
  for (const fleet of state.fleets) {
    if (!(fleet.count > 0)) continue;
    const sum = byFleet.get(fleet.id) || 0;
    if (sum !== fleet.count) {
      return `fleet ${fleet.id} at tick ${state.tick}: rules ${fleet.count}, bodies ${sum}`;
    }
  }
  for (const planet of state.planets) {
    const key = `${planet.id}:${planet.owner}`;
    const sum = byPlanet.get(key) || 0;
    if (sum !== planet.ships) {
      return `planet ${planet.id} owner ${planet.owner} at tick ${state.tick}: rules ${planet.ships}, bodies ${sum}`;
    }
  }
  return null;
}

function worse(current, value, tick, body) {
  if (!current || value > current.value) {
    return { value, tick, id: body.id, state: body.state };
  }
  return current;
}

function worstText(label, worst, limit) {
  if (!worst) return `${label}: no body measured`;
  return `${label} ${worst.value.toFixed(3)} exceeds ${limit} at tick ${worst.tick}, body ${worst.id} (${worst.state})`;
}

function firstDifference(a, b) {
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (a[i] !== b[i]) {
      return {
        index: i,
        a: a.slice(Math.max(0, i - 60), i + 140),
        b: b.slice(Math.max(0, i - 60), i + 140),
      };
    }
  }
  return null;
}

function simulateToWin(seed = 1) {
  const state = createMatch({ seed });
  const flight = createFlight(state);
  while (!winner(state)) {
    step(state, autoOrders(state));
    flight.step(state);
  }
  return { state, flight };
}

test('a full seed-1 match keeps exact counts, bounded flight, and determinism', () => {
  const checkpoints = [0, 600, 2500, 4500, 5890, 6000];
  const wanted = new Set(checkpoints);

  function run(check) {
    const state = createMatch({ seed: 1 });
    const flight = createFlight(state);
    const snapshots = new Map();
    let countError = null;
    let livingError = null;
    let maxLiving = 0;
    let worstSpeed = null;
    let worstTurn = null;
    let worstAccel = null;
    let worstJerk = null;
    let finiteError = null;
    let nonIntegerWeight = null;
    let shotsSeen = 0;
    const seenEvents = new Set();
    let previous = new Map();
    if (check) {
      for (const body of livingBodies(flight)) {
        previous.set(body.id, {
          x: body.x,
          y: body.y,
          heading: body.heading,
          speed: body.speed,
        });
      }
    }

    if (wanted.has(0)) {
      snapshots.set(
        0,
        JSON.stringify({ bodies: flight.bodies, shots: flight.shots, events: flight.events }),
      );
    }

    for (let tick = 1; tick <= 6000; tick += 1) {
      if (!winner(state)) step(state, autoOrders(state));
      flight.step(state);

      if (check) {
        const names = countMismatch(flight, state);
        if (names && !countError) countError = names;

        const living = livingBodies(flight);
        if (living.length > maxLiving) maxLiving = living.length;
        if (living.length > MAX_BODIES && !livingError) {
          livingError = `tick ${tick}: ${living.length} living bodies exceed ${MAX_BODIES}`;
        }
        shotsSeen += flight.shots.length;
        for (const event of flight.events) seenEvents.add(event.type);

        const next = new Map();
        for (const body of living) {
          if (
            !Number.isFinite(body.x) ||
            !Number.isFinite(body.y) ||
            !Number.isFinite(body.heading) ||
            !Number.isFinite(body.speed) ||
            !Number.isFinite(body.weight)
          ) {
            if (!finiteError) {
              finiteError = `non-finite body ${body.id} at tick ${tick}`;
            }
            continue;
          }
          if (!Number.isInteger(body.weight) || body.weight < 1) {
            if (!nonIntegerWeight) {
              nonIntegerWeight = `body ${body.id} weight ${body.weight} at tick ${tick}`;
            }
          }
          worstSpeed = worse(worstSpeed, body.speed, tick, body);
          const before = previous.get(body.id);
          if (before) {
            const dx = body.x - before.x;
            const dy = body.y - before.y;
            const actualSpeed = Math.hypot(dx, dy) * 60;
            worstSpeed = worse(worstSpeed, actualSpeed, tick, body);
            const turn =
              (Math.abs(wrapAngle(body.heading - before.heading)) * 180) / Math.PI;
            worstTurn = worse(worstTurn, turn, tick, body);
            const accel = (actualSpeed - before.speed) * 60;
            worstAccel = worse(worstAccel, Math.abs(accel), tick, body);
            if (before.accel !== undefined) {
              const jerk = Math.abs((accel - before.accel) * 60);
              worstJerk = worse(worstJerk, jerk, tick, body);
            }
            next.set(body.id, {
              x: body.x,
              y: body.y,
              heading: body.heading,
              speed: actualSpeed,
              accel,
            });
          } else {
            next.set(body.id, {
              x: body.x,
              y: body.y,
              heading: body.heading,
              speed: body.speed,
            });
          }
        }
        previous = next;
      }

      if (wanted.has(tick)) {
        snapshots.set(
          tick,
          JSON.stringify({ bodies: flight.bodies, shots: flight.shots, events: flight.events }),
        );
      }
    }

    return {
      snapshots,
      countError,
      livingError,
      maxLiving,
      worstSpeed,
      worstTurn,
      worstAccel,
      worstJerk,
      finiteError,
      nonIntegerWeight,
      shotsSeen,
      seenEvents,
    };
  }

  const checked = run(true);
  const repeated = run(false);

  for (const tick of checkpoints) {
    const a = checked.snapshots.get(tick);
    const b = repeated.snapshots.get(tick);
    assert.ok(a && b, `missing deterministic snapshot at tick ${tick}`);
    const diff = firstDifference(a, b);
    assert.equal(
      diff,
      null,
      `same seed and tick ${tick} gave different bodies; first difference at char ${diff?.index}:\n  run A: ${diff?.a}\n  run B: ${diff?.b}`,
    );
  }

  assert.equal(checked.countError, null, checked.countError || 'counts must match rules');
  assert.equal(checked.livingError, null, checked.livingError || 'living body cap');
  assert.equal(checked.finiteError, null, checked.finiteError || 'finite body values');
  assert.equal(
    checked.nonIntegerWeight,
    null,
    checked.nonIntegerWeight || 'living body weights are positive integers',
  );
  assert.ok(
    checked.maxLiving <= MAX_BODIES,
    `${checked.maxLiving} living bodies exceed ${MAX_BODIES}`,
  );
  assert.ok(
    checked.worstSpeed && checked.worstSpeed.value <= SPEED_LIMIT,
    worstText('speed', checked.worstSpeed, SPEED_LIMIT),
  );
  assert.ok(
    checked.worstTurn && checked.worstTurn.value <= TURN_LIMIT_DEGREES,
    worstText('turn', checked.worstTurn, TURN_LIMIT_DEGREES),
  );
  assert.ok(
    checked.worstAccel && checked.worstAccel.value <= ACCEL_LIMIT,
    worstText('acceleration', checked.worstAccel, ACCEL_LIMIT),
  );
  assert.ok(
    checked.worstJerk && checked.worstJerk.value <= JERK_LIMIT,
    worstText('jerk', checked.worstJerk, JERK_LIMIT),
  );
  assert.ok(checked.shotsSeen > 0, 'flight fights must emit shot records');
  for (const type of ['build', 'launch', 'death', 'capture']) {
    assert.ok(checked.seenEvents.has(type), `flight should emit a ${type} effect`);
  }

  const source = readFileSync(
    new URL('../game/draw/flight.js', import.meta.url),
    'utf8',
  );
  for (const token of [
    'Math.random',
    'Date',
    'performance',
    'setTimeout',
    'setInterval',
    'setImmediate',
    'requestAnimationFrame',
    'document',
    'window',
    'getContext',
    'globalThis',
  ]) {
    assert.ok(!source.includes(token), `game/draw/flight.js must not use ${token}`);
  }
});

test('flight keeps flying and lands after the rules stop at the win', () => {
  const { state, flight } = simulateToWin(1);
  const rulesAtWin = JSON.stringify(state);
  const visualTickAtWin = flight.tick;
  const planet = state.planets.find((candidate) => candidate.id === 4);
  const inboundFleets = new Set(
    state.fleets
      .filter((fleet) => fleet.planet === null && fleet.target !== null)
      .map((fleet) => fleet.id),
  );
  assert.ok(inboundFleets.size > 0, 'the winning tick should have inbound fleets');

  const inbound = livingBodies(flight).filter((body) =>
    inboundFleets.has(body.fleetId),
  );
  assert.ok(inbound.length > 0, 'inbound fleets should have bodies');
  const startPositions = new Map(
    inbound.map((body) => [body.id, { x: body.x, y: body.y }]),
  );

  for (let i = 0; i < 330; i += 1) flight.step(state);

  assert.equal(flight.tick, visualTickAtWin + 330, 'visual tick keeps advancing');
  assert.equal(JSON.stringify(state), rulesAtWin, 'flight must not mutate the rules');

  const after = new Map(
    livingBodies(flight).map((body) => [body.id, body]),
  );
  const offenders = [];
  for (const body of inbound) {
    const now = after.get(body.id);
    if (!now) {
      offenders.push(`body ${body.id} vanished`);
      continue;
    }
    const start = startPositions.get(body.id);
    if (Math.hypot(now.x - start.x, now.y - start.y) <= 10) {
      offenders.push(`body ${body.id} barely moved`);
    }
    const inOrbitMode = now.state === 'orbit' || now.baseState === 'orbit';
    const radius = ringRadius(planet, now.ring);
    const distance = ringPlaneRadius(planet, now.ring, now.x, now.y);
    if (!inOrbitMode || now.orbitPlanet !== planet.id) {
      offenders.push(`body ${body.id} is ${now.state}/${now.baseState} around ${now.orbitPlanet}`);
    } else if (Math.abs(distance - radius) > RING_TOLERANCE) {
      offenders.push(
        `body ${body.id} radial error ${(distance - radius).toFixed(2)} at ring ${now.ring}`,
      );
    }
  }
  assert.equal(
    offenders.length,
    0,
    `inbound bodies did not land in the ring: ${offenders.slice(0, 4).join('; ')}`,
  );

  const capture = flight.events.find(
    (event) => event.type === 'capture' && event.tick === visualTickAtWin,
  );
  assert.ok(capture, 'the winning capture effect must still be alive for the fall');
  assert.equal(flight.tick - capture.tick, 330, 'capture effect ages by visual ticks');
});

test('every arriving body settles into its ring within two seconds', () => {
  const state = createMatch({ seed: 1 });
  const flight = createFlight(state);
  let pending = [];
  let worstSettle = null;
  let worstSurface = null;
  let checkedLandings = 0;

  for (let i = 0; i < 4600; i += 1) {
    const preFlying = new Map();
    for (const body of flight.bodies) {
      if (body.state === 'wreck' || !(body.weight > 0)) continue;
      if (body.planet === null && body.target !== null) {
        if (!preFlying.has(body.fleetId)) {
          preFlying.set(body.fleetId, { target: body.target, ids: [] });
        }
        preFlying.get(body.fleetId).ids.push(body.id);
      }
    }

    step(state, autoOrders(state));
    flight.step(state);
    const byId = new Map(flight.bodies.map((body) => [body.id, body]));

    for (const [fleetId, record] of preFlying.entries()) {
      const fleet = state.fleets.find((candidate) => candidate.id === fleetId);
      if (fleet && fleet.planet === null) continue;
      const ids = new Map();
      for (const id of record.ids) {
        const body = byId.get(id);
        if (!body || body.state === 'wreck' || !(body.weight > 0)) continue;
        ids.set(id, { settle: null, left: false });
      }
      if (ids.size > 0) {
        pending.push({ target: record.target, tick: state.tick, ids });
      }
    }

    const planets = new Map(state.planets.map((planet) => [planet.id, planet]));
    for (const body of flight.bodies) {
      if (body.state === 'wreck' || !(body.weight > 0)) continue;
      if (body.state === 'build' || body.orbitPlanet === null) continue;
      const planet = planets.get(body.orbitPlanet);
      if (!planet) continue;
      const distance = ringPlaneRadius(planet, body.ring, body.x, body.y);
      const surface = planet.radius * PLANET_DRAW_SCALE;
      if (distance < surface - 0.01) {
        const depth = surface - distance;
        if (!worstSurface || depth > worstSurface.depth) {
          worstSurface = {
            depth,
            tick: state.tick,
            id: body.id,
            state: body.state,
            planet: planet.id,
          };
        }
      }
    }

    for (const item of pending) {
      const planet = planets.get(item.target);
      for (const [id, record] of item.ids.entries()) {
        if (record.settle !== null || record.left) continue;
        const body = byId.get(id);
        if (
          !body ||
          body.state === 'wreck' ||
          !(body.weight > 0) ||
          body.planet !== item.target
        ) {
          record.left = true;
          continue;
        }
        const radius = ringRadius(planet, body.ring);
        const distance = ringPlaneRadius(planet, body.ring, body.x, body.y);
        const inOrbitMode =
          body.state === 'orbit' || body.baseState === 'orbit';
        if (inOrbitMode && Math.abs(distance - radius) <= RING_TOLERANCE) {
          record.settle = state.tick - item.tick;
          if (!worstSettle || record.settle > worstSettle.settle) {
            worstSettle = {
              settle: record.settle,
              tick: item.tick,
              id: body.id,
              target: item.target,
            };
          }
        }
      }
      if (
        Array.from(item.ids.values()).every(
          (record) => record.settle !== null || record.left,
        ) &&
        Array.from(item.ids.values()).some((record) => record.settle !== null)
      ) {
        checkedLandings += 1;
      }
    }
    pending = pending.filter((item) =>
      Array.from(item.ids.values()).some(
        (record) => record.settle === null && !record.left,
      ),
    );
  }

  assert.ok(checkedLandings > 0, 'the match should include arriving fleets');
  assert.ok(
    worstSettle && worstSettle.settle <= LANDING_SETTLE_LIMIT,
    worstSettle
      ? `slowest arrival took ${worstSettle.settle} ticks (landing at tick ${worstSettle.tick}, target ${worstSettle.target}, body ${worstSettle.id})`
      : 'no arriving body settled',
  );
  assert.equal(
    worstSurface,
    null,
    worstSurface
      ? `body ${worstSurface.id} (${worstSurface.state}) was ${worstSurface.depth.toFixed(2)} inside planet ${worstSurface.planet} at tick ${worstSurface.tick}`
      : 'no body may fly through a world',
  );
});

test('more than 400 ships keep exact counts with weighted bodies', () => {
  const state = createMatch({ seed: 3 });
  state.planets[0].ships = 500;
  state.fleets[0].count = 500;
  const flight = createFlight(state);

  function assertCounts(where) {
    const mismatch = countMismatch(flight, state);
    assert.equal(mismatch, null, `${where}: ${mismatch}`);
    const living = livingBodies(flight);
    assert.ok(
      living.length <= MAX_BODIES,
      `${where}: ${living.length} living bodies exceed ${MAX_BODIES}`,
    );
    return living;
  }

  let living = assertCounts('initial');
  assert.ok(
    living.some((body) => body.weight > 1),
    'past 400 ships some bodies must stand for more than one ship',
  );
  assert.equal(
    living.reduce((sum, body) => sum + body.weight, 0),
    548,
    'initial total weight should match all rules ships',
  );

  step(state, []);
  flight.step(state);
  living = assertCounts('after a rules tick');

  const fleet = state.fleets[0];
  const beforeBodies = new Map();
  for (const body of living) {
    if (body.fleetId === fleet.id) beforeBodies.set(body.id, body.weight);
  }
  fleet.count -= 1;
  state.planets[0].ships -= 1;
  state.tick += 1;
  flight.step(state);
  living = assertCounts('after one ship is lost');
  const fleetAfter = living.filter((body) => body.fleetId === fleet.id);
  const removed = Array.from(beforeBodies.keys()).filter(
    (id) => !fleetAfter.some((body) => body.id === id),
  );
  const changed = fleetAfter.filter((body) => {
    const before = beforeBodies.get(body.id);
    return before !== undefined && before !== body.weight;
  });
  const drop =
    removed.length +
    changed.reduce(
      (sum, body) => sum + (beforeBodies.get(body.id) - body.weight),
      0,
    );
  assert.equal(drop, 1, 'losing one ship reduces total group weight by one');
  assert.ok(
    removed.every((id) => beforeBodies.get(id) === 1),
    'only a weight-1 body may become a wreck on a one-ship loss',
  );

  fleet.count = 1;
  state.planets[0].ships = 1;
  state.tick += 1;
  flight.step(state);
  living = assertCounts('after dropping to one ship');
  assert.equal(
    living
      .filter((body) => body.fleetId === fleet.id)
      .reduce((sum, body) => sum + body.weight, 0),
    1,
    'a single remaining ship still has exactly weight 1',
  );
});
