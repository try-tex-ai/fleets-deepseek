import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  BOARD,
  DT,
  EVENT_TICKS,
  LAUNCH_FRACTION,
  createMatch,
  fleetsOf,
  nextRandom,
  planetById,
  planetsOf,
  shipsOf,
  step,
  winner,
} from '../game/rules/world.js';
import {
  DEFAULT_KIND,
  SHIP_KINDS,
  getShipKind,
  listShipKinds,
  validateShipKind,
} from '../game/ships/index.js';

function run(state, ticks, ordersAt = () => []) {
  for (let i = 0; i < ticks; i += 1) step(state, ordersAt(state.tick));
  return state;
}

test('the map has nine planets, is symmetric, and starts both sides equal', () => {
  const state = createMatch({ seed: 1 });
  assert.equal(state.planets.length, 9);
  assert.deepEqual(state.board, { width: BOARD.width, height: BOARD.height });
  assert.deepEqual(state.board, { width: 1000, height: 600 });
  assert.equal(state.tick, 0);
  assert.equal(state.seed, 1);
  assert.equal(typeof state.rng, 'number');
  assert.equal(winner(state), null);

  const centreX = state.board.width / 2;
  const centreY = state.board.height / 2;

  for (const planet of state.planets) {
    const mirrorX = 2 * centreX - planet.x;
    const mirrorY = 2 * centreY - planet.y;
    const partner = state.planets.find(
      (other) =>
        Math.abs(other.x - mirrorX) < 1e-9 &&
        Math.abs(other.y - mirrorY) < 1e-9,
    );
    assert.ok(partner, `planet ${planet.id} must have a half-turn partner on the map`);
    assert.equal(partner.radius, planet.radius, `planet ${planet.id} and its partner must be the same size`);
    assert.equal(partner.maxDefense, planet.maxDefense);
    if (planet.owner === null) {
      assert.equal(partner.owner, null);
    } else {
      assert.equal(partner.owner, 1 - planet.owner);
    }
  }

  const side0 = planetsOf(state, 0);
  const side1 = planetsOf(state, 1);
  const neutral = state.planets.filter((planet) => planet.owner === null);
  assert.equal(side0.length, 3);
  assert.equal(side1.length, 3);
  assert.equal(neutral.length, 3);
  assert.ok(side0.every((planet) => planet.x < centreX));
  assert.ok(side1.every((planet) => planet.x > centreX));
  assert.ok(neutral.every((planet) => planet.x === centreX), 'neutral planets sit between the sides');
  assert.equal(shipsOf(state, 0), shipsOf(state, 1), 'both sides start with equal ships');
  assert.equal(shipsOf(state, 0), side0.reduce((sum, planet) => sum + planet.ships, 0));
  assert.ok(new Set(state.planets.map((planet) => planet.radius)).size > 1, 'planet sizes vary');
  assert.ok(neutral.every((planet) => planet.ships === 0 && planet.defense === planet.maxDefense));
});

test('owned planets build, bigger planets build faster, and neutral planets do not build', () => {
  const state = createMatch({ seed: 7 });
  const owned = planetsOf(state, 0);
  const small = owned.reduce((a, b) => (a.radius <= b.radius ? a : b));
  const big = owned.reduce((a, b) => (a.radius >= b.radius ? a : b));
  const neutral = state.planets.find((planet) => planet.owner === null);

  assert.ok(big.radius > small.radius);
  assert.ok(big.buildRate > small.buildRate, 'bigger planets build at a higher rate');
  assert.ok(small.buildRate > 0);
  assert.ok(Math.abs(big.buildRate - big.radius / (20 * getShipKind(DEFAULT_KIND).stats.buildTime)) < 1e-12);

  const before = {
    small: small.ships,
    big: big.ships,
    neutral: neutral.ships,
    neutralProgress: neutral.buildProgress,
  };

  run(state, 1800);

  assert.ok(small.ships > before.small, 'small owned planet builds ships');
  assert.ok(big.ships > before.big, 'big owned planet builds ships');
  assert.ok(big.ships - before.big > small.ships - before.small, 'bigger planet builds faster');
  assert.equal(neutral.ships, before.neutral, 'neutral planets do not build');
  assert.equal(neutral.buildProgress, before.neutralProgress);
  assert.ok(small.buildProgress >= 0 && small.buildProgress < 1);
  assert.ok(big.buildProgress >= 0 && big.buildProgress < 1);
  assert.equal(
    state.planets.filter((planet) => planet.owner === 0).reduce((sum, p) => sum + p.ships, 0),
    shipsOf(state, 0),
    'planet.ships matches the orbiting fleets',
  );
});

test('orders launch half rounded down (at least one) and invalid orders are ignored', () => {
  const state = createMatch({ seed: 3 });
  const source = planetById(state, 0);
  const target = planetById(state, 4);
  const startCount = source.ships;
  const expected = Math.max(1, Math.floor(startCount * LAUNCH_FRACTION));

  const orders = [{ from: 0, to: 4 }];
  const copy = structuredClone(orders);
  step(state, orders);
  assert.deepEqual(orders, copy, 'orders are never mutated');
  assert.equal(state.tick, 1);

  const flights = state.fleets.filter((fleet) => fleet.owner === 0 && fleet.target === 4);
  assert.equal(flights.length, 1);
  assert.equal(flights[0].kind, DEFAULT_KIND);
  assert.equal(flights[0].count, expected);
  assert.equal(flights[0].planet, null);
  assert.equal(source.ships, startCount - expected);
  assert.equal(target.owner, null, 'the fleet has not arrived yet');
  assert.ok(
    Math.hypot(flights[0].x - source.x, flights[0].y - source.y) > 0,
    'the launched fleet starts away from the planet centre',
  );
  const launch = state.events.find((event) => event.type === 'launch');
  assert.deepEqual(
    { planet: launch.planet, owner: launch.owner, count: launch.count, kind: launch.kind, tick: launch.tick },
    { planet: 0, owner: 0, count: expected, kind: DEFAULT_KIND, tick: 1 },
  );

  // Invalid orders are ignored without throwing or creating fleets.
  const fresh = createMatch({ seed: 3 });
  const fleetCount = fresh.fleets.length;
  step(fresh, [
    { from: 999, to: 4 },
    { from: 0, to: 999 },
    { from: 4, to: 0 }, // neutral source
    { from: 0, to: 0 }, // same planet
    { from: null, to: 4 },
    null,
    {},
  ]);
  assert.equal(fresh.fleets.length, fleetCount);
  assert.equal(fresh.fleets.filter((fleet) => fleet.target !== null).length, 0);
  assert.equal(fresh.events.filter((event) => event.type === 'launch').length, 0);
  assert.equal(fresh.planets[0].ships, 12);

  // Multi-planet send: one orders array with one entry per source.
  const multi = createMatch({ seed: 3 });
  step(multi, [
    { from: 0, to: 4 },
    { from: 1, to: 4 },
  ]);
  const multiFlights = multi.fleets.filter((fleet) => fleet.target === 4);
  assert.equal(multiFlights.length, 2);
  assert.equal(multi.events.filter((event) => event.type === 'launch').length, 2);

  // An empty source is ignored: planet 1 starts with 10 and empties after five sends.
  const empty = createMatch({ seed: 3 });
  const source1 = planetById(empty, 1);
  for (let i = 0; i < 5; i += 1) step(empty, [{ from: 1, to: 4 }]);
  assert.equal(source1.ships, 0, 'sending the last ship leaves the source empty');
  const launchesBefore = empty.events.filter((event) => event.type === 'launch' && event.planet === 1).length;
  step(empty, [{ from: 1, to: 4 }]);
  const launchesAfter = empty.events.filter((event) => event.type === 'launch' && event.planet === 1).length;
  assert.equal(launchesAfter, launchesBefore, 'empty source produces no launch');
});

test('flight takes time and a fleet moves toward its target', () => {
  const state = createMatch({ seed: 5 });
  const target = planetById(state, 4);
  const startDefense = target.defense;
  step(state, [{ from: 2, to: 4 }]);
  const flight = state.fleets.find((fleet) => fleet.owner === 0 && fleet.target === 4);
  assert.ok(flight);
  const startDistance = Math.hypot(flight.x - target.x, flight.y - target.y);

  step(state, []);
  assert.ok(Math.hypot(flight.x - target.x, flight.y - target.y) < startDistance, 'flight moves closer');
  for (let i = 0; i < 60; i += 1) step(state, []);
  assert.ok(state.fleets.some((fleet) => fleet.id === flight.id && fleet.target === 4), 'still in flight after a second');
  assert.equal(target.defense, startDefense, 'planet is untouched while the fleet is in flight');
  assert.equal(target.owner, null);

  run(state, 400);
  assert.equal(state.fleets.filter((fleet) => fleet.id === flight.id && fleet.target === 4).length, 0, 'fleet arrives');
  assert.ok(target.defense < startDefense, 'arrived attackers wear down the neutral planet');
});

test('hostile fleets fight automatically when they meet in flight', () => {
  const state = createMatch({ seed: 11 });
  step(state, [
    { from: 0, to: 8 },
    { from: 8, to: 0 },
  ]);
  const flying = state.fleets.filter((fleet) => fleet.target !== null);
  assert.equal(flying.length, 2);
  assert.deepEqual(flying.map((fleet) => fleet.owner).sort(), [0, 1]);
  assert.notEqual(flying[0].owner, flying[1].owner);

  let deaths0 = 0;
  let deaths1 = 0;
  for (let i = 0; i < 900; i += 1) {
    step(state, []);
    for (const event of state.events) {
      if (event.type !== 'death' || event.tick !== state.tick) continue;
      if (event.owner === 0) deaths0 += 1;
      if (event.owner === 1) deaths1 += 1;
    }
  }

  assert.ok(deaths0 > 0, 'side 0 lost ships in flight');
  assert.ok(deaths1 > 0, 'side 1 lost ships in flight');
  assert.equal(
    state.fleets.filter((fleet) => fleet.target === 8 || fleet.target === 0).length,
    0,
    'the equal fleets destroyed each other before arriving',
  );
  assert.equal(planetById(state, 0).owner, 0);
  assert.equal(planetById(state, 8).owner, 1);
});

test('flight combat attrition does not change when a side splits its ships into two fleets', () => {
  const isolatedMatch = () => {
    const state = createMatch({ seed: 21 });
    for (const planet of state.planets) planet.owner = null;
    state.fleets = [];
    return state;
  };
  const addFlight = (state, owner, count, x, y, target) => {
    const fleet = {
      id: state.nextFleetId++,
      owner,
      kind: DEFAULT_KIND,
      count,
      x,
      y,
      planet: null,
      target,
      angle: 0,
      pendingDamage: 0,
    };
    state.fleets.push(fleet);
    return fleet;
  };

  const whole = isolatedMatch();
  addFlight(whole, 0, 10, 500, 300, 0);
  addFlight(whole, 1, 10, 500, 300, 8);

  const split = isolatedMatch();
  addFlight(split, 0, 5, 496, 300, 0);
  addFlight(split, 0, 5, 504, 300, 0);
  addFlight(split, 1, 10, 500, 300, 8);

  for (let tick = 1; tick <= 300; tick += 1) {
    step(whole, []);
    step(split, []);
    assert.equal(shipsOf(split, 0), shipsOf(whole, 0), `side 0 attrition differs at tick ${tick}`);
    assert.equal(shipsOf(split, 1), shipsOf(whole, 1), `side 1 attrition differs at tick ${tick}`);
    if (tick === 60) {
      assert.equal(shipsOf(whole, 0), 4, '10 against 10 leaves 4 ships each after 60 ticks');
      assert.equal(shipsOf(whole, 1), 4);
      assert.equal(shipsOf(split, 0), 4);
      assert.equal(shipsOf(split, 1), 4);
      assert.equal(
        split.fleets.filter((fleet) => fleet.owner === 0).length,
        2,
        'the split side still fights as two fleets',
      );
    }
  }
  assert.equal(shipsOf(whole, 0), 0);
  assert.equal(shipsOf(whole, 1), 0);
  assert.equal(shipsOf(split, 0), 0);
  assert.equal(shipsOf(split, 1), 0);
});

test('planet combat attrition does not change when a side splits its ships into two fleets', () => {
  const twinId = 'test-twin';
  SHIP_KINDS.set(twinId, {
    id: twinId,
    name: 'Test Twin',
    stats: { buildTime: 1.5, speed: 55, power: 1, radius: 3.2 },
    ability: { id: 'none', onTick() {} },
    draw() {},
  });
  try {
    const isolatedMatch = () => {
      const state = createMatch({ seed: 21 });
      for (const planet of state.planets) planet.owner = null;
      state.fleets = [];
      return state;
    };
    const addOrbiter = (state, owner, kind, count) => {
      const fleet = {
        id: state.nextFleetId++,
        owner,
        kind,
        count,
        x: 500,
        y: 300,
        planet: 4,
        target: null,
        angle: 0,
        pendingDamage: 0,
      };
      state.fleets.push(fleet);
      return fleet;
    };

    const whole = isolatedMatch();
    addOrbiter(whole, 0, DEFAULT_KIND, 10);
    addOrbiter(whole, 1, DEFAULT_KIND, 10);

    const split = isolatedMatch();
    addOrbiter(split, 0, DEFAULT_KIND, 5);
    addOrbiter(split, 0, twinId, 5);
    addOrbiter(split, 1, DEFAULT_KIND, 10);

    for (let tick = 1; tick <= 300; tick += 1) {
      step(whole, []);
      step(split, []);
      assert.equal(shipsOf(split, 0), shipsOf(whole, 0), `side 0 attrition differs at tick ${tick}`);
      assert.equal(shipsOf(split, 1), shipsOf(whole, 1), `side 1 attrition differs at tick ${tick}`);
      if (tick === 60) {
        assert.equal(shipsOf(whole, 0), 4);
        assert.equal(shipsOf(whole, 1), 4);
        assert.equal(shipsOf(split, 0), 4);
        assert.equal(shipsOf(split, 1), 4);
        assert.equal(
          split.fleets.filter((fleet) => fleet.owner === 0 && fleet.planet === 4).length,
          2,
          'the two kinds keep the split fleets separate at the planet',
        );
      }
    }
    assert.equal(shipsOf(whole, 0), 0);
    assert.equal(shipsOf(whole, 1), 0);
    assert.equal(shipsOf(split, 0), 0);
    assert.equal(shipsOf(split, 1), 0);
  } finally {
    SHIP_KINDS.delete(twinId);
  }
});

test('attackers overpower a neutral planet, capture it, and then orbit it', () => {
  const state = createMatch({ seed: 5 });
  const target = planetById(state, 3);
  assert.equal(target.owner, null);
  step(state, [{ from: 1, to: 3 }]);

  let capturedAt = null;
  for (let i = 0; i < 2000; i += 1) {
    step(state, []);
    if (target.owner === 0) {
      capturedAt = state.tick;
      break;
    }
  }
  assert.ok(capturedAt !== null, 'attackers overpower and take the neutral planet');
  assert.equal(target.defense, target.maxDefense, 'capture restores the planet defence');
  assert.ok(target.ships > 0, 'surviving attackers now orbit the planet');
  const orbiters = state.fleets.filter((fleet) => fleet.planet === 3);
  assert.ok(orbiters.length > 0);
  assert.ok(orbiters.every((fleet) => fleet.owner === 0));
  assert.equal(
    orbiters.reduce((sum, fleet) => sum + fleet.count, 0),
    target.ships,
  );

  const capture = [...state.events].reverse().find((event) => event.type === 'capture' && event.planet === 3);
  assert.ok(capture, 'a capture event was recorded');
  assert.equal(capture.previousOwner, null);
  assert.equal(capture.newOwner, 0);
  assert.equal(capture.tick, capturedAt);

  for (const event of state.events) {
    assert.ok(event.tick >= state.tick - EVENT_TICKS, 'old events are pruned');
    assert.ok(event.tick <= state.tick);
  }

  const shipsAtCapture = target.ships;
  run(state, 600);
  assert.ok(target.ships > shipsAtCapture, 'a captured planet builds for its new owner');
});

test('a weak attack on a defended planet is repelled', () => {
  const state = createMatch({ seed: 5 });
  step(state, [{ from: 2, to: 6 }]);
  run(state, 900);
  assert.equal(planetById(state, 6).owner, 1);
  assert.equal(state.events.filter((event) => event.type === 'capture').length, 0);
});

test('winning requires the rival to have no planets and no ships anywhere', () => {
  const state = createMatch({ seed: 9 });
  assert.equal(winner(state), null);

  // Side 1 has planets but no ships: no winner yet.
  state.fleets = state.fleets.filter((fleet) => fleet.owner === 0);
  assert.equal(winner(state), null);

  // Give side 1 a single ship in flight and take its planets: still no winner.
  for (const planet of state.planets) {
    if (planet.owner === 1) planet.owner = 0;
  }
  const lastShip = {
    id: state.nextFleetId++,
    owner: 1,
    kind: DEFAULT_KIND,
    count: 1,
    x: planetById(state, 0).x + 80,
    y: planetById(state, 0).y,
    planet: null,
    target: 0,
    angle: Math.PI,
    pendingDamage: 0,
  };
  state.fleets.push(lastShip);
  assert.equal(winner(state), null, 'a ship in flight keeps the side alive');

  // The last ship flies into a defended planet and dies; the match is won.
  let result = null;
  for (let i = 0; i < 300 && result === null; i += 1) {
    step(state, []);
    result = winner(state);
  }
  assert.ok(result, 'the win condition fires once the last ship is gone');
  assert.equal(result.side, 0);
  assert.equal(result.why, 'the rival has no planets or ships left');
  assert.equal(result.tick, state.tick);
  assert.equal(state.events.some((event) => event.type === 'death' && event.owner === 1 && event.tick === result.tick), true);

  // Once won, step does nothing.
  const frozenTick = state.tick;
  step(state, [{ from: 0, to: 4 }]);
  assert.equal(state.tick, frozenTick);

  // Mirrored: side 1 wins when side 0 has nothing.
  const mirror = createMatch({ seed: 9 });
  for (const planet of mirror.planets) {
    if (planet.owner === 0) planet.owner = 1;
  }
  mirror.fleets = mirror.fleets.filter((fleet) => fleet.owner === 1);
  assert.equal(winner(mirror).side, 1);
});

test('ship modules follow the contract and the registry lists every ship file', () => {
  const kinds = listShipKinds();
  assert.ok(kinds.length >= 1);
  assert.ok(kinds.some((kind) => kind.id === DEFAULT_KIND));
  assert.ok(kinds.every((kind) => kind.id === validateShipKind(kind, kind.id).id));

  const basic = getShipKind(DEFAULT_KIND);
  assert.equal(basic.id, 'basic');
  assert.equal(typeof basic.name, 'string');
  assert.equal(typeof basic.ability.onTick, 'function');
  assert.equal(typeof basic.draw, 'function');

  assert.throws(
    () => validateShipKind({ id: 'broken', name: 'Broken', stats: { buildTime: 1, speed: 1, power: 1, radius: 1 }, draw() {} }, 'broken'),
    /ability = \{ id, onTick/,
  );
  assert.throws(
    () => validateShipKind({ id: 'broken', name: 'Broken', stats: { buildTime: 0, speed: 1, power: 1, radius: 1 }, ability: { id: 'none', onTick() {} }, draw() {} }, 'broken'),
    /stats\.buildTime/,
  );
  assert.throws(
    () => validateShipKind({ id: 'broken', name: 'Broken', stats: { buildTime: 1, speed: 1, power: 1, radius: 1 }, ability: { id: 'none', onTick() {} } }, 'broken'),
    /function draw/,
  );

  const dir = fileURLToPath(new URL('../game/ships/', import.meta.url));
  for (const file of readdirSync(dir)) {
    if (file === 'index.js' || !file.endsWith('.js')) continue;
    const fileId = file.slice(0, -3);
    const kind = kinds.find((candidate) => candidate.id === fileId);
    assert.ok(
      kind,
      `game/ships/${file} is not registered: import it and add it to SHIP_LIST in game/ships/index.js`,
    );
    validateShipKind(kind, fileId);
  }

  // draw works with a bare recording 2D context, so it needs no browser.
  const calls = [];
  const fakeCtx = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    beginPath: () => calls.push('beginPath'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
    closePath: () => calls.push('closePath'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    arc: () => calls.push('arc'),
  };
  basic.draw(fakeCtx, { owner: 0, count: 3 }, { color: '#4fd1ff', tick: 0 });
  assert.ok(calls.includes('fill') && calls.includes('stroke') && calls.includes('restore'));
});

test('the state PRNG is seeded, stored in state, and repeatable', () => {
  const a = createMatch({ seed: 42 });
  const b = createMatch({ seed: 42 });
  const c = createMatch({ seed: 43 });
  const seqA = Array.from({ length: 8 }, () => nextRandom(a));
  const seqB = Array.from({ length: 8 }, () => nextRandom(b));
  const seqC = Array.from({ length: 8 }, () => nextRandom(c));
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  assert.ok(seqA.every((value) => value >= 0 && value < 1));
  assert.equal(a.rng, b.rng);
  assert.notEqual(a.rng, c.rng);
  assert.equal(DT * 60, 1);
  assert.ok(fleetsOf(createMatch({ seed: 1 }), 0).every((fleet) => fleet.owner === 0));
});
