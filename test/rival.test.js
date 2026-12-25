import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createMatch,
  planetById,
  step,
  winner,
} from '../game/rules/world.js';
import { autoOrders, chooseOrders } from '../game/rules/rival.js';

const WIN_CAP = 36000;

const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function runMatch(seed, policy0, policy1, cap = WIN_CAP) {
  const state = createMatch({ seed });
  while (state.tick < cap) {
    step(state, [...policy0(state), ...policy1(state)]);
    const won = winner(state);
    if (won) return won;
  }
  return null;
}

function orbitingShipsByPlanet(state) {
  const orbiting = new Map();
  for (const fleet of state.fleets) {
    if (fleet.count <= 0 || fleet.planet === null) continue;
    if (fleet.owner === 0 || fleet.owner === 1) {
      orbiting.set(fleet.planet, (orbiting.get(fleet.planet) || 0) + fleet.count);
    }
  }
  return orbiting;
}

// A simple, deterministic "person paying attention" policy for side 0: keep an
// eye on enemy fleets heading for home, take neutrals with nearby planets, and
// gather ships on a forward planet before sending one fleet at the weakest
// enemy planet.
function attentiveOrders(state) {
  if (state.tick % 30 !== 0) return [];
  const side = 0;
  const planets = state.planets;
  const own = planets.filter((planet) => planet.owner === side);
  if (own.length === 0) return [];
  const enemies = planets.filter((planet) => planet.owner === 1);
  const neutrals = planets.filter((planet) => planet.owner === null);
  const byId = new Map(planets.map((planet) => [planet.id, planet]));

  const ships = new Map();
  const defenders = new Map();
  const friendlyInbound = new Map();
  const hostileInbound = new Map();
  const ownTargets = new Set();

  for (const fleet of state.fleets) {
    if (fleet.count <= 0) continue;
    if (fleet.planet !== null) {
      const planet = byId.get(fleet.planet);
      if (!planet) continue;
      if (fleet.owner === planet.owner) {
        defenders.set(planet.id, (defenders.get(planet.id) || 0) + fleet.count);
      }
      if (fleet.owner === side) {
        ships.set(planet.id, (ships.get(planet.id) || 0) + fleet.count);
      } else {
        hostileInbound.set(planet.id, (hostileInbound.get(planet.id) || 0) + fleet.count);
      }
    } else if (fleet.target !== null) {
      if (fleet.owner === side) {
        friendlyInbound.set(fleet.target, (friendlyInbound.get(fleet.target) || 0) + fleet.count);
        ownTargets.add(fleet.target);
      } else {
        hostileInbound.set(fleet.target, (hostileInbound.get(fleet.target) || 0) + fleet.count);
      }
    }
  }

  const orders = [];
  const used = new Set();

  // Reinforce any own planet that enemy fleets outmatch.
  for (const planet of own) {
    const incoming = hostileInbound.get(planet.id) || 0;
    if (incoming <= 0) continue;
    let held = (ships.get(planet.id) || 0) + (friendlyInbound.get(planet.id) || 0);
    if (held >= incoming) continue;
    const helpers = own
      .filter((other) => other.id !== planet.id && !used.has(other.id))
      .filter((other) => (ships.get(other.id) || 0) >= 4)
      .filter((other) => (hostileInbound.get(other.id) || 0) <= (ships.get(other.id) || 0))
      .sort((a, b) => distanceBetween(a, planet) - distanceBetween(b, planet) || a.id - b.id);
    for (const helper of helpers) {
      if (held >= incoming) break;
      const sent = Math.floor((ships.get(helper.id) || 0) / 2);
      orders.push({ from: helper.id, to: planet.id });
      used.add(helper.id);
      held += sent;
      friendlyInbound.set(planet.id, (friendlyInbound.get(planet.id) || 0) + sent);
    }
  }

  // Send each spare planet to its nearest neutral planet with no fleet of ours
  // already on the way.
  for (const planet of own) {
    if (used.has(planet.id) || (ships.get(planet.id) || 0) < 6) continue;
    const targets = neutrals
      .filter((neutral) => !ownTargets.has(neutral.id))
      .sort((a, b) => distanceBetween(planet, a) - distanceBetween(planet, b) || a.id - b.id);
    if (targets.length === 0) continue;
    orders.push({ from: planet.id, to: targets[0].id });
    used.add(planet.id);
    ownTargets.add(targets[0].id);
  }

  // Mass ships on a forward planet, then hit the weakest enemy planet.
  if (enemies.length > 0) {
    const target = enemies
      .slice()
      .sort(
        (a, b) =>
          (defenders.get(a.id) || 0) + a.defense / 2 -
            ((defenders.get(b.id) || 0) + b.defense / 2) || a.id - b.id,
      )[0];
    const need = (defenders.get(target.id) || 0) + Math.ceil(target.defense / 10) + 3;
    const spare = own
      .filter((planet) => !used.has(planet.id) && (ships.get(planet.id) || 0) >= 4)
      .sort((a, b) => distanceBetween(a, target) - distanceBetween(b, target) || a.id - b.id);
    if (!ownTargets.has(target.id)) {
      const attacker = spare.find(
        (planet) => Math.floor((ships.get(planet.id) || 0) / 2) >= need,
      );
      if (attacker) {
        orders.push({ from: attacker.id, to: target.id });
        used.add(attacker.id);
        ownTargets.add(target.id);
      } else {
        const rally = spare.find((planet) => (hostileInbound.get(planet.id) || 0) === 0);
        if (rally && !ownTargets.has(rally.id)) {
          for (const helper of spare) {
            if (helper.id === rally.id) continue;
            orders.push({ from: helper.id, to: rally.id });
            used.add(helper.id);
          }
        }
      }
    }
  }

  return orders;
}

function assertValidOrders(state, orders, side = null) {
  assert.ok(Array.isArray(orders), 'orders must be an array');
  const usedSources = new Set();
  for (const order of orders) {
    assert.ok(order && typeof order === 'object', 'each order must be an object');
    const from = planetById(state, order.from);
    const to = planetById(state, order.to);
    assert.ok(from, `order source planet ${order.from} must exist`);
    assert.ok(to, `order target planet ${order.to} must exist`);
    assert.notEqual(order.from, order.to, 'an order cannot target its own source');
    assert.ok(from.owner === 0 || from.owner === 1, `source planet ${from.id} must be owned`);
    if (side !== null) {
      assert.equal(from.owner, side, `source planet ${from.id} must belong to side ${side}`);
    }
    const orbiting = state.fleets.some(
      (fleet) =>
        fleet.planet === from.id &&
        fleet.owner === from.owner &&
        fleet.count > 0,
    );
    assert.ok(orbiting, `source planet ${from.id} must have orbiting ships`);
    assert.ok(!usedSources.has(from.id), `planet ${from.id} must not get two orders in one tick`);
    usedSources.add(from.id);
  }
}

test('the rival beats a player who issues no orders, on several seeds', () => {
  const noOrders = () => [];
  const rival = (state) => chooseOrders(state, 1);
  for (const seed of [1, 2, 3]) {
    const won = runMatch(seed, noOrders, rival);
    assert.ok(won, `seed ${seed}: the rival must win within ${WIN_CAP} ticks`);
    assert.equal(won.side, 1, `seed ${seed}: side 1 must win`);
  }
});

test('the rival loses to an attentive player, on several seeds', () => {
  const rival = (state) => chooseOrders(state, 1);
  for (const seed of [1, 2, 3]) {
    const won = runMatch(seed, attentiveOrders, rival);
    assert.ok(won, `seed ${seed}: the attentive player must win within ${WIN_CAP} ticks`);
    assert.equal(won.side, 0, `seed ${seed}: side 0 must win`);
  }
});

test('a rival-vs-rival match using autoOrders reaches a winner', () => {
  let won = null;
  for (const seed of [1, 2, 3]) {
    won = runMatch(seed, autoOrders, autoOrders);
    assert.ok(won, `seed ${seed}: rival-vs-rival must finish within ${WIN_CAP} ticks`);
  }
  assert.ok(won.side === 0 || won.side === 1);
});

test('chooseOrders is pure and repeatable, and autoOrders drives both sides', () => {
  const state = createMatch({ seed: 11 });
  const sidesSeen = new Set();
  for (let tick = 0; tick < 240; tick += 1) {
    if (tick % 10 === 0) {
      const snapshot = structuredClone(state);
      const side0 = chooseOrders(state, 0);
      const side1 = chooseOrders(state, 1);
      const combined = autoOrders(state);

      assert.deepEqual(state, snapshot, `chooseOrders mutated state at tick ${state.tick}`);
      assert.deepEqual(chooseOrders(state, 0), side0, 'side 0 orders must repeat');
      assert.deepEqual(chooseOrders(state, 1), side1, 'side 1 orders must repeat');
      assert.deepEqual(combined, [...side0, ...side1], 'autoOrders must concatenate both sides');
      assertValidOrders(state, side0, 0);
      assertValidOrders(state, side1, 1);
      for (const order of combined) {
        sidesSeen.add(planetById(state, order.from).owner);
      }
    }
    const orders = autoOrders(state);
    assert.deepEqual(orders, [...chooseOrders(state, 0), ...chooseOrders(state, 1)]);
    assertValidOrders(state, orders);
    step(state, orders);
  }
  assert.deepEqual(sidesSeen, new Set([0, 1]), 'both sides must issue orders');
});

test('the rival expands, defends and attacks during a match', () => {
  const state = createMatch({ seed: 5 });
  let expanded = false;
  let attacked = false;
  let defended = false;
  for (let tick = 0; tick < 9000 && !(expanded && attacked); tick += 1) {
    const orders = chooseOrders(state, 1);
    assertValidOrders(state, orders, 1);
    for (const order of orders) {
      const target = planetById(state, order.to);
      if (target.owner === null) expanded = true;
      if (target.owner === 0) attacked = true;
      if (target.owner === 1) defended = true;
    }
    step(state, orders);
    if (winner(state)) break;
  }
  assert.ok(expanded, 'the rival should send ships to neutral planets');
  assert.ok(attacked, 'the rival should send ships at enemy planets');

  // Put a hostile fleet on a course for one of the rival's planets and check
  // that it answers by sending ships from another of its planets.
  const defenseState = createMatch({ seed: 5 });
  while (defenseState.tick < 300) step(defenseState, []);
  const target = planetById(defenseState, 8);
  const incoming = {
    id: defenseState.nextFleetId++,
    owner: 0,
    kind: 'basic',
    count: 30,
    x: target.x - 100,
    y: target.y,
    planet: null,
    target: target.id,
    angle: 0,
    pendingDamage: 0,
  };
  defenseState.fleets.push(incoming);
  const response = chooseOrders(defenseState, 1);
  assertValidOrders(defenseState, response, 1);
  assert.ok(
    response.some((order) => order.to === target.id && order.from !== target.id),
    'the rival should reinforce a threatened planet from another planet',
  );
});
