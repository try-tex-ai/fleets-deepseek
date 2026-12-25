import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';

const SCENES_URL = new URL('../scenes.json', import.meta.url);
const MAX_SCENES = 12;
const MAX_TICKS = 100_000;
const SCENE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const REQUIRED_SCENES = ['opening', 'battle', 'capture'];

function readScenes() {
  return JSON.parse(readFileSync(SCENES_URL, 'utf8'));
}

function replay(scene) {
  const state = createMatch({ seed: scene.seed });
  let previousOwners = new Map(state.planets.map((planet) => [planet.id, planet.owner]));
  let winnerBefore = winner(state);

  for (let i = 0; i < scene.ticks; i += 1) {
    if (i === scene.ticks - 1) {
      previousOwners = new Map(state.planets.map((planet) => [planet.id, planet.owner]));
      winnerBefore = winner(state);
    }
    step(state, autoOrders(state));
  }

  assert.equal(state.tick, scene.ticks, `${scene.name} must replay to tick ${scene.ticks}`);
  return { state, previousOwners, winnerBefore };
}

function checkOpening(scene, { state }) {
  assert.equal(winner(state), null, 'opening must not have a winner');
  const side0 = state.planets.filter((planet) => planet.owner === 0);
  const side1 = state.planets.filter((planet) => planet.owner === 1);
  assert.ok(side0.length >= 1, 'side 0 must own a planet in the opening');
  assert.ok(side1.length >= 1, 'side 1 must own a planet in the opening');
  if (scene.ticks === 0) {
    const neutral = state.planets.filter((planet) => planet.owner === null);
    assert.equal(side0.length, 3, 'side 0 starts with three planets');
    assert.equal(side1.length, 3, 'side 1 starts with three planets');
    assert.equal(neutral.length, 3, 'three neutral planets start between the sides');
  }
}

function checkBattle(scene, { state, winnerBefore }) {
  assert.equal(winnerBefore, null, 'battle must not be won before the scene tick');
  assert.equal(winner(state), null, 'battle must not be won at the scene tick');

  const contests = state.planets.map((planet) => {
    let ships = 0;
    const owners = new Set();
    for (const fleet of state.fleets) {
      if (fleet.count <= 0) continue;
      if (fleet.planet === planet.id || fleet.target === planet.id) {
        ships += fleet.count;
        owners.add(fleet.owner);
      }
    }
    return { planet: planet.id, ships, owners: [...owners].sort() };
  });

  const contest = contests.find((entry) => entry.ships >= 60 && entry.owners.length >= 2);
  assert.ok(
    contest,
    `battle needs 60 or more ships from two owners at one planet; saw ${JSON.stringify(contests)}`,
  );
}

function checkCapture(scene, { state, previousOwners, winnerBefore }) {
  assert.equal(winnerBefore, null, 'capture must not be won before the scene tick');
  assert.equal(winner(state), null, 'capture must not be won at the scene tick');

  const captures = state.events.filter(
    (event) => event.type === 'capture' && event.tick === scene.ticks,
  );
  assert.ok(captures.length > 0, `capture scene needs a capture event at tick ${scene.ticks}`);

  for (const event of captures) {
    const planet = state.planets.find((candidate) => candidate.id === event.planet);
    assert.ok(planet, `capture event must name a real planet (${event.planet})`);
    assert.equal(event.newOwner, planet.owner, 'event new owner must match the planet owner');
    assert.notEqual(
      planet.owner,
      previousOwners.get(event.planet),
      `planet ${event.planet} must change owner from tick ${scene.ticks - 1}`,
    );
  }

  assert.ok(
    captures.some((event) => event.previousOwner === 0 || event.previousOwner === 1),
    'capture should take a planet from the other side, not only a neutral one',
  );
}

test('scenes.json follows the scene contract', () => {
  const scenes = readScenes();
  assert.ok(Array.isArray(scenes), 'scenes.json must be an array');
  assert.ok(scenes.length <= MAX_SCENES, `scenes.json may list at most ${MAX_SCENES} scenes`);

  const names = new Set();
  for (const scene of scenes) {
    assert.ok(scene && typeof scene === 'object' && !Array.isArray(scene), 'each scene must be an object');
    assert.equal(typeof scene.name, 'string', 'scene name must be a string');
    assert.match(
      scene.name,
      SCENE_NAME,
      'scene name must use lowercase letters, digits and dashes',
    );
    assert.ok(!names.has(scene.name), `${scene.name} is listed more than once`);
    names.add(scene.name);
    assert.ok(Number.isSafeInteger(scene.seed), `${scene.name} seed must be an integer`);
    assert.ok(
      Number.isSafeInteger(scene.ticks) && scene.ticks >= 0 && scene.ticks <= MAX_TICKS,
      `${scene.name} ticks must be an integer from 0 to ${MAX_TICKS}`,
    );
    assert.equal(typeof scene.about, 'string', `${scene.name} about must be a string`);
    assert.ok(scene.about.trim().length > 0, `${scene.name} about must not be empty`);
  }

  for (const name of REQUIRED_SCENES) {
    assert.ok(names.has(name), `scenes.json must include ${name}`);
  }
});

test('the required scenes replay to the situations they describe', async (t) => {
  const scenes = readScenes();
  const byName = new Map(scenes.map((scene) => [scene.name, scene]));
  const checks = {
    opening: checkOpening,
    battle: checkBattle,
    capture: checkCapture,
  };

  for (const name of REQUIRED_SCENES) {
    await t.test(name, () => {
      const scene = byName.get(name);
      assert.ok(scene, `scenes.json must include ${name}`);
      checks[name](scene, replay(scene));
    });
  }
});
