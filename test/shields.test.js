import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DT,
  SHIELD_MAX_CHARGES,
  SHIELD_RECHARGE_TICKS,
  SHIELD_START_CHARGES,
  SHIELD_TICKS,
  TICK_RATE,
  canRaiseShield,
  createMatch,
  planetById,
  raiseShield,
  shipsOf,
  step,
  winner,
} from '../game/rules/world.js';
import { DEFAULT_KIND, SHIP_KINDS } from '../game/ships/index.js';

function run(state, ticks) {
  for (let i = 0; i < ticks; i += 1) step(state, []);
  return state;
}

function addOrbiter(state, planet, owner, kind, count) {
  const fleet = {
    id: state.nextFleetId++,
    owner,
    kind,
    count,
    x: planet.x,
    y: planet.y,
    planet: planet.id,
    target: null,
    angle: 0,
    pendingDamage: 0,
  };
  state.fleets.push(fleet);
  if (planet.owner === owner) planet.ships += count;
  return fleet;
}

function addFlight(state, owner, count, target) {
  const fleet = {
    id: state.nextFleetId++,
    owner,
    kind: DEFAULT_KIND,
    count,
    x: 500,
    y: 300,
    planet: null,
    target,
    angle: 0,
    pendingDamage: 0,
  };
  state.fleets.push(fleet);
  return fleet;
}

// One planet owned by `owner` (side 0 by default) on the real map, every other
// planet neutral and every fleet cleared, so a fight at that planet is the
// only thing happening. The planet keeps its real radius, defence and build
// rate.
function isolatedPlanet({ seed = 1, planetId = 1, owner = 0, defenders = 0, attackers = 0 } = {}) {
  const state = createMatch({ seed });
  for (const planet of state.planets) planet.owner = null;
  state.fleets = [];
  const planet = planetById(state, planetId);
  planet.owner = owner;
  planet.ships = 0;
  planet.buildProgress = 0;
  if (defenders > 0) addOrbiter(state, planet, owner, DEFAULT_KIND, defenders);
  if (attackers > 0) addOrbiter(state, planet, owner === 0 ? 1 : 0, DEFAULT_KIND, attackers);
  return { state, planet };
}

// Run an isolated fight until a side is wiped out or the cap is reached.
function fightToEnd({ planetId, defenders, attackers, shield, cap = 1500 }) {
  const { state, planet } = isolatedPlanet({ planetId, defenders, attackers });
  if (shield) assert.equal(raiseShield(state, planetId), true, 'the player can raise the shield');
  let ticksWithShieldHit = 0;
  let lastShieldHitTick = null;
  while (!winner(state) && state.tick < cap) {
    step(state, []);
    const hits = state.events.filter(
      (event) => event.type === 'shieldHit' && event.tick === state.tick && event.planet === planetId,
    );
    assert.ok(hits.length <= 1, 'at most one shieldHit per planet per step');
    if (hits.length > 0) {
      ticksWithShieldHit += 1;
      lastShieldHitTick = state.tick;
      assert.equal(hits[0].owner, planet.owner);
    }
  }
  return { state, planet, ticksWithShieldHit, lastShieldHitTick };
}

test('shield constants and starting state follow the shared contract', () => {
  assert.equal(SHIELD_TICKS, 900);
  assert.equal(SHIELD_RECHARGE_TICKS, 3600);
  assert.equal(SHIELD_START_CHARGES, 2);
  assert.equal(SHIELD_MAX_CHARGES, 3);
  assert.equal(SHIELD_TICKS / TICK_RATE, 15, 'a shield lasts 15 seconds');
  assert.equal(SHIELD_RECHARGE_TICKS / TICK_RATE, 60, 'a charge recharges in 60 seconds');
  assert.equal(DT, 1 / TICK_RATE);

  const state = createMatch({ seed: 1 });
  assert.deepEqual(state.shieldBank, [
    { charges: 2, rechargeTicks: 0 },
    { charges: 0, rechargeTicks: 0 },
  ]);
  for (const planet of state.planets) {
    assert.equal(planet.shieldTicks, 0, `planet ${planet.id} starts without a shield`);
  }
});

test('side 0 starts with two charges, recharges the third at 60 s, then stops', () => {
  const state = createMatch({ seed: 1 });
  run(state, SHIELD_RECHARGE_TICKS - 1);
  assert.equal(state.shieldBank[0].charges, 2);
  assert.equal(state.shieldBank[0].rechargeTicks, SHIELD_RECHARGE_TICKS - 1);
  step(state, []);
  assert.equal(state.shieldBank[0].charges, 3);
  assert.equal(state.shieldBank[0].rechargeTicks, 0);

  run(state, SHIELD_RECHARGE_TICKS * 2);
  assert.equal(state.shieldBank[0].charges, 3);
  assert.equal(state.shieldBank[0].rechargeTicks, 0, 'at max charges the recharge clock stays 0');

  // Spending does not reset the recharge clock: after 1000 recharging steps,
  // spending a charge still brings one back at tick 3600.
  const spent = createMatch({ seed: 2 });
  run(spent, 1000);
  assert.equal(spent.shieldBank[0].rechargeTicks, 1000);
  assert.equal(raiseShield(spent, 0), true);
  assert.equal(spent.shieldBank[0].charges, 1);
  assert.equal(spent.shieldBank[0].rechargeTicks, 1000, 'spending leaves rechargeTicks alone');
  run(spent, SHIELD_RECHARGE_TICKS - 1000 - 1);
  assert.equal(spent.shieldBank[0].charges, 1);
  assert.equal(spent.shieldBank[0].rechargeTicks, SHIELD_RECHARGE_TICKS - 1);
  step(spent, []);
  assert.equal(spent.shieldBank[0].charges, 2);
  assert.equal(spent.shieldBank[0].rechargeTicks, 0);

  // Still below max, so the next charge comes 60 s later and then it stops.
  run(spent, SHIELD_RECHARGE_TICKS - 1);
  assert.equal(spent.shieldBank[0].charges, 2);
  assert.equal(spent.shieldBank[0].rechargeTicks, SHIELD_RECHARGE_TICKS - 1);
  step(spent, []);
  assert.equal(spent.shieldBank[0].charges, 3);
  assert.equal(spent.shieldBank[0].rechargeTicks, 0);
  run(spent, SHIELD_RECHARGE_TICKS);
  assert.equal(spent.shieldBank[0].charges, 3);
  assert.equal(spent.shieldBank[0].rechargeTicks, 0);
});

test('raiseShield spends a charge, allows one shield per planet, and checks ownership', () => {
  const state = createMatch({ seed: 1 });
  assert.equal(canRaiseShield(state, 0), true);
  assert.equal(raiseShield(state, 0), true);
  assert.equal(state.shieldBank[0].charges, 1);
  assert.equal(planetById(state, 0).shieldTicks, SHIELD_TICKS);
  assert.equal(state.events.length, 1);
  assert.deepEqual(state.events[0], { type: 'shieldRaise', planet: 0, owner: 0, tick: 0 });

  // One at a time on a planet, even with a charge still in the bank.
  assert.equal(canRaiseShield(state, 0), false);
  assert.equal(raiseShield(state, 0), false);
  assert.equal(state.shieldBank[0].charges, 1);
  assert.equal(planetById(state, 0).shieldTicks, SHIELD_TICKS);
  assert.equal(state.events.length, 1);

  // A second planet works and spends the last charge.
  assert.equal(raiseShield(state, 1), true);
  assert.equal(state.shieldBank[0].charges, 0);
  assert.equal(planetById(state, 1).shieldTicks, SHIELD_TICKS);
  assert.deepEqual(state.events[1], { type: 'shieldRaise', planet: 1, owner: 0, tick: 0 });

  // No charges left: a third planet is refused and nothing changes.
  assert.equal(canRaiseShield(state, 2), false);
  assert.equal(raiseShield(state, 2), false);
  assert.equal(planetById(state, 2).shieldTicks, 0);
  assert.equal(state.events.length, 2);

  // Neutral, rival and unknown planets are refused with charges in the bank.
  const fresh = createMatch({ seed: 1 });
  for (const id of [4, 6, 999, null]) {
    assert.equal(canRaiseShield(fresh, id), false, `planet ${id} cannot be shielded`);
    assert.equal(raiseShield(fresh, id), false, `raising on planet ${id} fails`);
  }
  assert.equal(fresh.shieldBank[0].charges, SHIELD_START_CHARGES);
  assert.equal(fresh.events.length, 0);

  // A won match cannot raise a shield.
  const won = createMatch({ seed: 1 });
  for (const planet of won.planets) {
    if (planet.owner === 1) planet.owner = 0;
  }
  won.fleets = won.fleets.filter((fleet) => fleet.owner === 0);
  assert.equal(winner(won).side, 0);
  assert.equal(canRaiseShield(won, 0), false);
  assert.equal(raiseShield(won, 0), false);
  assert.equal(won.shieldBank[0].charges, SHIELD_START_CHARGES);
});

test('a shield lasts exactly 900 steps and then clears', () => {
  const state = createMatch({ seed: 1 });
  assert.equal(raiseShield(state, 0), true);
  assert.equal(planetById(state, 0).shieldTicks, SHIELD_TICKS);

  run(state, SHIELD_TICKS - 1);
  assert.equal(planetById(state, 0).shieldTicks, 1);
  assert.equal(canRaiseShield(state, 0), false, 'still shielded until the last tick');

  step(state, []);
  assert.equal(planetById(state, 0).shieldTicks, 0);
  assert.equal(canRaiseShield(state, 0), true);
  assert.equal(raiseShield(state, 0), true, 'the planet can be shielded again once it clears');
  assert.equal(state.shieldBank[0].charges, 0);
  assert.equal(planetById(state, 0).shieldTicks, SHIELD_TICKS);
});

test('a planet changing hands ends its active shield', () => {
  const fight = fightToEnd({ planetId: 2, defenders: 10, attackers: 30, shield: true });
  const { state, planet } = fight;
  assert.equal(planet.owner, 1, 'the much larger attack captures the outnumbered planet');
  assert.equal(winner(state).side, 1);
  assert.equal(planet.shieldTicks, 0, 'capture clears the active shield');
  assert.ok(state.tick < SHIELD_TICKS, 'capture happened while the shield still had ticks left');

  const capture = state.events.find((event) => event.type === 'capture' && event.planet === 2);
  assert.ok(capture);
  assert.equal(capture.previousOwner, 0);
  assert.equal(capture.newOwner, 1);
  assert.equal(capture.tick, state.tick);

  // The rival cannot carry the player's shield onward.
  assert.equal(canRaiseShield(state, 2), false);
  assert.equal(raiseShield(state, 2), false);
  assert.equal(planet.shieldTicks, 0);
});

test('the rival cannot raise shields and stays at zero charges', () => {
  const state = createMatch({ seed: 1 });
  const rivalPlanets = state.planets.filter((planet) => planet.owner === 1);
  assert.equal(rivalPlanets.length, 3);
  for (const planet of rivalPlanets) {
    assert.equal(canRaiseShield(state, planet.id), false);
    assert.equal(raiseShield(state, planet.id), false);
    assert.equal(planet.shieldTicks, 0);
  }
  assert.deepEqual(state.shieldBank[1], { charges: 0, rechargeTicks: 0 });

  run(state, SHIELD_RECHARGE_TICKS + SHIELD_TICKS);
  assert.equal(state.shieldBank[0].charges, SHIELD_MAX_CHARGES);
  assert.deepEqual(state.shieldBank[1], { charges: 0, rechargeTicks: 0 }, 'side 1 never recharges');
  for (const planet of state.planets.filter((entry) => entry.owner === 1)) {
    assert.equal(planet.shieldTicks, 0);
    assert.equal(canRaiseShield(state, planet.id), false);
  }
});

test('a shield halves the orbiting defenders damage and leaves attackers and flight combat unchanged', () => {
  const build = (shield) => {
    const { state } = isolatedPlanet({ planetId: 1, defenders: 10, attackers: 12 });
    addFlight(state, 0, 10, 0);
    addFlight(state, 1, 10, 8);
    if (shield) assert.equal(raiseShield(state, 1), true);
    step(state, []);
    return state;
  };
  const bare = build(false);
  const shielded = build(true);

  const orbiting = (state) => state.fleets.filter((fleet) => fleet.planet === 1);
  const flying = (state) => state.fleets.filter((fleet) => fleet.planet === null);
  const side = (fleets, owner) => fleets.find((fleet) => fleet.owner === owner);

  // In the first step of the same fight, defender health loss is exactly
  // halved: 12 attacker power deals 12/60 = 0.2 without the shield and 0.1
  // with it; the 10 defender power deals 10/60 to the attackers either way.
  const bareDefender = side(orbiting(bare), 0);
  const shieldDefender = side(orbiting(shielded), 0);
  const bareAttacker = side(orbiting(bare), 1);
  const shieldAttacker = side(orbiting(shielded), 1);
  assert.ok(Math.abs(bareDefender.pendingDamage - 0.2) < 1e-12);
  assert.ok(Math.abs(shieldDefender.pendingDamage - 0.1) < 1e-12);
  assert.equal(shieldDefender.pendingDamage, bareDefender.pendingDamage / 2);
  assert.equal(shieldAttacker.pendingDamage, bareAttacker.pendingDamage);
  assert.equal(shieldAttacker.count, bareAttacker.count);

  // Flight combat away from the planet is identical with and without a shield.
  for (const owner of [0, 1]) {
    const bareFlight = side(flying(bare), owner);
    const shieldFlight = side(flying(shielded), owner);
    assert.equal(shieldFlight.count, bareFlight.count);
    assert.equal(shieldFlight.pendingDamage, bareFlight.pendingDamage);
  }
});

test('shieldHit events appear while shielded orbiting ships take damage, at most one per step', () => {
  // Planet 1 builds its first ship at tick 90, so the first 60 steps are a
  // pure 10-vs-12 exchange under a shield: one shieldHit every step while the
  // defenders take damage.
  const { state } = isolatedPlanet({ planetId: 1, defenders: 10, attackers: 12 });
  assert.equal(raiseShield(state, 1), true);
  run(state, 60);
  assert.ok(shipsOf(state, 0) > 0 && shipsOf(state, 1) > 0, 'the exchange is still running at tick 60');
  const hits = state.events.filter((event) => event.type === 'shieldHit');
  assert.equal(hits.length, 60, 'one shieldHit for each of the 60 damage steps');
  assert.deepEqual(
    hits.map((event) => event.tick),
    Array.from({ length: 60 }, (_, index) => index + 1),
  );
  assert.ok(hits.every((event) => event.planet === 1 && event.owner === 0));

  // Without a shield, the same 60-step exchange produces no shieldHit events.
  const bare = isolatedPlanet({ planetId: 1, defenders: 10, attackers: 12 }).state;
  run(bare, 60);
  assert.equal(bare.events.filter((event) => event.type === 'shieldHit').length, 0);

  // Once the defenders are gone the planet's defence is hit unshielded, so
  // the capture fight has gaps and stops producing shieldHit before capture.
  const capture = fightToEnd({ planetId: 2, defenders: 10, attackers: 30, shield: true });
  assert.ok(capture.ticksWithShieldHit > 0);
  assert.ok(capture.ticksWithShieldHit < capture.state.tick);
  assert.ok(capture.lastShieldHitTick !== null && capture.lastShieldHitTick < capture.state.tick);
});

test('a shield lets a modestly outnumbered planet hold without making it unbeatable', () => {
  // Chosen by running these fights through the real rules on planet 2
  // (radius 16, maxDefense 32, one built ship every 112.5 ticks; every other
  // planet neutral so nothing else happens):
  //   10 defenders vs 12 attackers, no shield: rival captures at tick 392
  //     with 6 attackers left.
  //   10 defenders vs 12 attackers, shield raised at tick 0: player holds,
  //     all 12 attackers dead at tick 99 with 6 defenders left and 801 shield
  //     ticks still to spare.
  //   10 defenders vs 30 attackers, shield raised at tick 0: rival still
  //     captures at tick 118 with 26 attackers left.
  const modestBare = fightToEnd({ planetId: 2, defenders: 10, attackers: 12, shield: false });
  assert.equal(modestBare.planet.owner, 1, 'without a shield the modest attack wins');
  assert.equal(winner(modestBare.state).side, 1);
  assert.ok(shipsOf(modestBare.state, 1) > 0);

  const modestShield = fightToEnd({ planetId: 2, defenders: 10, attackers: 12, shield: true });
  assert.equal(modestShield.planet.owner, 0, 'with the shield the outnumbered defenders hold');
  assert.equal(winner(modestShield.state).side, 0);
  assert.equal(shipsOf(modestShield.state, 1), 0, 'the whole attack is destroyed');
  assert.ok(shipsOf(modestShield.state, 0) > 0);
  assert.ok(modestShield.state.tick < SHIELD_TICKS, 'the fight ends before the shield expires');

  const overwhelmed = fightToEnd({ planetId: 2, defenders: 10, attackers: 30, shield: true });
  assert.equal(overwhelmed.planet.owner, 1, 'a much larger attack still takes a shielded planet');
  assert.equal(winner(overwhelmed.state).side, 1);
  assert.ok(shipsOf(overwhelmed.state, 1) > 0);
  assert.ok(overwhelmed.state.tick < SHIELD_TICKS);
});

test('shielded planet combat keeps the same attrition when defenders split into two fleets', () => {
  const twinId = 'test-shield-twin';
  SHIP_KINDS.set(twinId, {
    id: twinId,
    name: 'Test Shield Twin',
    stats: { buildTime: 1.5, speed: 55, power: 1, radius: 3.2 },
    ability: { id: 'none', onTick() {} },
    draw() {},
  });
  try {
    const make = (split) => {
      const { state, planet } = isolatedPlanet({ seed: 31, planetId: 1 });
      addOrbiter(state, planet, 0, DEFAULT_KIND, split ? 5 : 10);
      if (split) addOrbiter(state, planet, 0, twinId, 5);
      addOrbiter(state, planet, 1, DEFAULT_KIND, 12);
      assert.equal(raiseShield(state, 1), true);
      return state;
    };
    const whole = make(false);
    const split = make(true);
    for (let tick = 1; tick <= 60; tick += 1) {
      step(whole, []);
      step(split, []);
      assert.equal(shipsOf(split, 0), shipsOf(whole, 0), `defender attrition differs at tick ${tick}`);
      assert.equal(shipsOf(split, 1), shipsOf(whole, 1), `attacker attrition differs at tick ${tick}`);
    }
    assert.ok(shipsOf(whole, 0) > 0 && shipsOf(whole, 1) > 0, 'both sides are still fighting at tick 60');
  } finally {
    SHIP_KINDS.delete(twinId);
  }
});

test('same seed, orders and shield calls replay identically', () => {
  function ordersAt(tick) {
    if (tick === 1) {
      return [
        { from: 0, to: 4 },
        { from: 1, to: 3 },
        { from: 6, to: 2 },
        { from: 7, to: 1 },
      ];
    }
    if (tick === 240) {
      return [
        { from: 2, to: 4 },
        { from: 8, to: 0 },
      ];
    }
    return [];
  }

  function play() {
    const state = createMatch({ seed: 7 });
    const checkpoints = new Map();
    const seen = new Set();
    const decisions = [];
    for (let i = 0; i < 1200; i += 1) {
      step(state, ordersAt(state.tick + 1));
      for (const event of state.events) {
        if (event.tick === state.tick) seen.add(event.type);
      }
      if (state.tick === 300) decisions.push(raiseShield(state, 2));
      if (state.tick === 600) decisions.push(raiseShield(state, 1));
      if (state.tick === 700) decisions.push(raiseShield(state, 0));
      for (const event of state.events) {
        if (event.tick === state.tick) seen.add(event.type);
      }
      if (state.tick === 400 || state.tick === 800 || state.tick === 1200) {
        checkpoints.set(state.tick, JSON.stringify(state));
      }
    }
    return { state, checkpoints, seen, decisions };
  }

  const first = play();
  const second = play();

  assert.deepEqual(first.decisions, [true, true, false], 'two raises succeed, the third has no charge');
  for (const tick of [400, 800, 1200]) {
    assert.equal(first.checkpoints.get(tick), second.checkpoints.get(tick), `states differ at tick ${tick}`);
  }
  assert.deepEqual(winner(first.state), winner(second.state));
  assert.equal(first.state.shieldBank[0].charges, 0);
  assert.equal(first.state.shieldBank[0].rechargeTicks, 1200);
  for (const type of ['launch', 'shieldRaise', 'shieldHit', 'death', 'capture']) {
    assert.ok(first.seen.has(type), `scripted match should produce a ${type} event`);
  }
});
