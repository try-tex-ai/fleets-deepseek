/**
 * Fleets rival: deterministic, headless opponent AI.
 *
 * Exports
 * -------
 * - chooseOrders(state, side) -> [{ from, to }, ...] the orders for one side
 *     on this tick. Pure: reads state, never mutates it, keeps no counters or
 *     module state, and returns the same orders for the same state.
 * - autoOrders(state)         -> chooseOrders(state, 0) followed by
 *     chooseOrders(state, 1), so one call drives both sides in self-play.
 *
 * The rival decides every two seconds (120 ticks), with the two sides one
 * second apart so a mirror match never makes identical moves on the same
 * tick. On a decision tick it, in order:
 *   1. reinforces own planets that hostile fleets are about to hit;
 *   2. sends spare ships to nearby, undefended neutral planets;
 *   3. masses spare ships on a rally planet and attacks an enemy planet once
 *      that planet's fleet is strong enough to take it.
 * Orders never launch from a planet with too few ships left to hold it, never
 * send a second wave while one is already flying to (or fighting at) the same
 * planet, and never feed a fleet into an enemy planet it is not strong enough
 * to take.
 */

import { DEFAULT_KIND, getShipKind, hasShipKind } from '../ships/index.js';

const CADENCE = 120;

const GUARD = 7;
const MIN_EXPAND_SHIPS = 4;
const EXPAND_COST_PER_DEFENSE = 1.5;
const ATTACK_SAFETY = 3;
const DEFENSE_MARGIN = 2;

export function autoOrders(state) {
  return [...chooseOrders(state, 0), ...chooseOrders(state, 1)];
}

export function chooseOrders(state, side) {
  if (side !== 0 && side !== 1) return [];
  const phase = side === 0 ? 0 : CADENCE / 2;
  const offset = (((state.tick - phase) % CADENCE) + CADENCE) % CADENCE;
  if (offset !== 0) return [];

  const planets = state.planets;
  const ownPlanets = [];
  const enemyPlanets = [];
  const neutralPlanets = [];
  for (const planet of planets) {
    if (planet.owner === side) ownPlanets.push(planet);
    else if (planet.owner === null) neutralPlanets.push(planet);
    else if (planet.owner === 0 || planet.owner === 1) enemyPlanets.push(planet);
  }
  if (ownPlanets.length === 0) return [];

  const orbiters = new Map();
  const planetOwners = new Map(planets.map((planet) => [planet.id, planet.owner]));
  const powerAtPlanet = new Map();
  const friendlyInbound = new Map();
  const hostileThreat = new Map();
  const enemyInbound = new Map();
  const ownInFlightTargets = new Set();
  const ownCommittedTargets = new Set();

  for (const fleet of state.fleets) {
    if (!fleet || fleet.count <= 0) continue;
    if (fleet.owner !== 0 && fleet.owner !== 1) continue;
    const power = fleet.count * getShipKind(fleet.kind).stats.power;
    if (fleet.planet !== null) {
      const key = fleet.planet + ':' + fleet.owner;
      powerAtPlanet.set(key, (powerAtPlanet.get(key) || 0) + power);
      if (fleet.owner === side) {
        let list = orbiters.get(fleet.planet);
        if (!list) {
          list = [];
          orbiters.set(fleet.planet, list);
        }
        list.push({ fleet, power });
        if (planetOwners.get(fleet.planet) !== side) ownCommittedTargets.add(fleet.planet);
      } else {
        if (planetOwners.get(fleet.planet) === side) {
          hostileThreat.set(fleet.planet, (hostileThreat.get(fleet.planet) || 0) + power);
        }
      }
    } else if (fleet.target !== null) {
      if (fleet.owner === side) {
        friendlyInbound.set(fleet.target, (friendlyInbound.get(fleet.target) || 0) + power);
        ownInFlightTargets.add(fleet.target);
        ownCommittedTargets.add(fleet.target);
      } else {
        hostileThreat.set(fleet.target, (hostileThreat.get(fleet.target) || 0) + power);
        enemyInbound.set(fleet.target, (enemyInbound.get(fleet.target) || 0) + power);
      }
    }
  }

  const defenderPowerAt = (planet) => {
    if (planet.owner === null) return 0;
    return powerAtPlanet.get(planet.id + ':' + planet.owner) || 0;
  };

  const speedAt = (planet) => {
    const list = orbiters.get(planet.id);
    if (!list || list.length === 0) return 0;
    let speed = Infinity;
    for (const { fleet } of list) {
      const value = getShipKind(fleet.kind).stats.speed;
      if (value < speed) speed = value;
    }
    return speed;
  };

  const buildPowerOf = (planet) => {
    const kindId = hasShipKind(planet.buildKind) ? planet.buildKind : DEFAULT_KIND;
    return getShipKind(kindId).stats.power;
  };

  const launchFrom = (planet, guard) => {
    const list = orbiters.get(planet.id);
    if (!list || list.length === 0) return null;
    let leftCount = 0;
    let sendCount = 0;
    let sendPower = 0;
    for (const { fleet } of list) {
      const send = Math.max(1, Math.floor(fleet.count * 0.5));
      const stats = getShipKind(fleet.kind).stats;
      leftCount += fleet.count - send;
      sendCount += send;
      sendPower += send * stats.power;
    }
    if (sendCount <= 0 || leftCount < guard) return null;
    return { count: sendCount, power: sendPower };
  };

  const threatOf = (planet) => {
    const hostile = hostileThreat.get(planet.id) || 0;
    const local = defenderPowerAt(planet);
    const friendly = friendlyInbound.get(planet.id) || 0;
    return { hostile, local, friendly, deficit: hostile - local - friendly };
  };

  const guardFor = (planet) => {
    const threat = threatOf(planet);
    if (threat.hostile <= 0) return GUARD;
    return GUARD + Math.ceil(Math.max(0, threat.hostile - threat.friendly - GUARD));
  };

  const distanceBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  const orders = [];
  const used = new Set();

  // 1. Defend: reinforce any own planet that hostile fleets outmatch.
  const threats = [];
  for (const planet of ownPlanets) {
    const threat = threatOf(planet);
    if (threat.deficit > 0) threats.push({ planet, ...threat });
  }
  threats.sort((a, b) => b.deficit - a.deficit || a.planet.id - b.planet.id);

  for (const threat of threats) {
    let deficit = threat.deficit + DEFENSE_MARGIN;
    const sources = ownPlanets
      .filter((source) => source.id !== threat.planet.id && !used.has(source.id))
      .filter((source) => threatOf(source).deficit <= 0)
      .map((source) => ({ source, dist: distanceBetween(source, threat.planet) }))
      .sort((a, b) => a.dist - b.dist || a.source.id - b.source.id);

    for (const { source } of sources) {
      if (deficit <= 0) break;
      const launch = launchFrom(source, guardFor(source));
      if (!launch) continue;
      orders.push({ from: source.id, to: threat.planet.id });
      used.add(source.id);
      friendlyInbound.set(
        threat.planet.id,
        (friendlyInbound.get(threat.planet.id) || 0) + launch.power,
      );
      deficit -= launch.power;
    }
  }

  // 2. Expand: each spare planet sends to a nearby, cheap neutral planet.
  const neutralTargets = neutralPlanets.filter((planet) => !ownCommittedTargets.has(planet.id));
  const expansionPairs = [];
  for (const source of ownPlanets) {
    if (used.has(source.id)) continue;
    const launch = launchFrom(source, guardFor(source));
    if (!launch || launch.count < MIN_EXPAND_SHIPS) continue;
    for (const target of neutralTargets) {
      const dist = distanceBetween(source, target);
      expansionPairs.push({
        source,
        target,
        cost: dist + target.defense * EXPAND_COST_PER_DEFENSE,
        dist,
      });
    }
  }
  expansionPairs.sort(
    (a, b) =>
      a.cost - b.cost ||
      a.dist - b.dist ||
      a.source.id - b.source.id ||
      a.target.id - b.target.id,
  );
  const claimedTargets = new Set();
  for (const pair of expansionPairs) {
    if (used.has(pair.source.id) || claimedTargets.has(pair.target.id)) continue;
    orders.push({ from: pair.source.id, to: pair.target.id });
    used.add(pair.source.id);
    claimedTargets.add(pair.target.id);
  }

  // 3. Attack: pick the weakest enemy planet, rally spare ships on the
  //    nearest safe planet, and strike only once that planet's single fleet
  //    is strong enough to win on its own. Sending from several planets at
  //    once would arrive piecemeal and be picked off fleet by fleet.
  if (enemyPlanets.length > 0) {
    let best = null;
    for (const target of enemyPlanets) {
      const safeSources = ownPlanets.filter((planet) => threatOf(planet).hostile <= 0);
      let nearest = null;
      for (const planet of safeSources) {
        const dist = distanceBetween(planet, target);
        if (!nearest || dist < nearest.dist) nearest = { planet, dist };
      }
      if (!nearest) continue;
      const speed = speedAt(nearest.planet);
      const flightSeconds = speed > 0 ? nearest.dist / speed : 0;
      const defenders =
        defenderPowerAt(target) +
        (enemyInbound.get(target.id) || 0) +
        target.buildRate * flightSeconds * buildPowerOf(target);
      const need = defenders + Math.ceil(target.defense / 20) + ATTACK_SAFETY;
      const score = need + nearest.dist * 0.01;
      if (!best || score < best.score) {
        best = { target, need, score, rally: nearest.planet };
      }
    }

    if (best) {
      const rally = best.rally;
      const rallyThreat = threatOf(rally);
      if (!used.has(rally.id) && rallyThreat.deficit <= 0) {
        const launch = launchFrom(rally, guardFor(rally));
        if (launch && launch.power >= best.need && !ownCommittedTargets.has(best.target.id)) {
          orders.push({ from: rally.id, to: best.target.id });
          used.add(rally.id);
          ownInFlightTargets.add(best.target.id);
        }
      }

      // While waiting for the rally planet to be strong enough, feed it
      // spare ships from the other owned planets.
      if (!ownInFlightTargets.has(rally.id)) {
        for (const source of ownPlanets) {
          if (source.id === rally.id || used.has(source.id)) continue;
          if (threatOf(source).deficit > 0) continue;
          const launch = launchFrom(source, guardFor(source));
          if (!launch) continue;
          orders.push({ from: source.id, to: rally.id });
          used.add(source.id);
        }
      }
    }
  }

  return orders;
}
