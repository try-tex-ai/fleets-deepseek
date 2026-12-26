import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHullMeshes,
  isOrbitingBody,
  occluderFor,
  fillHullInstances,
} from '../game/draw/ships.js';

const FLOATS_PER_VERT = 9;
const FLOATS_PER_INSTANCE = 8;

function hullGroups() {
  const meshes = buildHullMeshes();
  const make = (built) => ({
    data: new Float32Array(64 * FLOATS_PER_INSTANCE),
    count: 0,
    engines: built.engines,
    bounds: built.bounds,
  });
  return { meshes, hulls: { blue: make(meshes.blue), red: make(meshes.red) } };
}

test('both hulls fit the 20-26 by 13 pixel ship envelope and carry engine points', () => {
  const meshes = buildHullMeshes();
  for (const side of ['blue', 'red']) {
    const built = meshes[side];
    const { length, width, minX, maxX, minY, maxY } = built.bounds;
    assert.ok(length >= 20 && length <= 26, `${side} length ${length}`);
    assert.ok(width > 0 && width <= 13.001, `${side} width ${width}`);
    assert.equal(built.mesh.length % (FLOATS_PER_VERT * 3), 0);
    assert.ok(built.mesh.length >= FLOATS_PER_VERT * 3 * 20, `${side} has real parts`);
    assert.ok(built.engines.length >= 2, `${side} has engine points`);
    for (const [ex, ey] of built.engines) {
      assert.ok(ex >= minX && ex <= maxX, `${side} engine x in bounds`);
      assert.ok(ey >= minY && ey <= maxY, `${side} engine y in bounds`);
    }
    for (let i = 0; i < built.mesh.length; i += 1) {
      assert.ok(Number.isFinite(built.mesh[i]), `${side} finite mesh`);
    }
  }
});

test('side 0 is one centreline hull and side 1 is two hulls with an open gap', () => {
  const meshes = buildHullMeshes();
  const minAbsY = (mesh) => {
    let best = Infinity;
    for (let i = 1; i < mesh.length; i += FLOATS_PER_VERT) {
      best = Math.min(best, Math.abs(mesh[i]));
    }
    return best;
  };
  const maxY = (mesh) => {
    let best = 0;
    for (let i = 1; i < mesh.length; i += FLOATS_PER_VERT) {
      best = Math.max(best, Math.abs(mesh[i]));
    }
    return best;
  };
  // Blue runs through the centreline; amber leaves a clear dark lane.
  assert.ok(minAbsY(meshes.blue.mesh) < 0.2, 'blue has centreline geometry');
  assert.ok(minAbsY(meshes.red.mesh) > 1.2, 'red leaves a gap along the centreline');
  // Both span the full length, and the gap is a real fraction of the width.
  assert.ok(maxY(meshes.red.mesh) - minAbsY(meshes.red.mesh) > 3.5, 'amber hulls are solid');
});

test('isOrbitingBody and occluderFor only hide orbiters behind their world', () => {
  const planetIndex = new Map([[4, 2]]);
  const orbitingBehind = {
    state: 'orbit',
    baseState: 'orbit',
    orbitPlanet: 4,
    z: -0.6,
    delay: 0,
  };
  assert.equal(isOrbitingBody(orbitingBehind), true);
  assert.equal(occluderFor(orbitingBehind, planetIndex), 3);

  assert.equal(occluderFor({ ...orbitingBehind, z: 0.4 }, planetIndex), 0);
  assert.equal(occluderFor({ ...orbitingBehind, z: 0 }, planetIndex), 0);
  assert.equal(occluderFor({ ...orbitingBehind, orbitPlanet: 9 }, planetIndex), 0);

  const cruise = { ...orbitingBehind, state: 'cruise', baseState: 'cruise' };
  assert.equal(isOrbitingBody(cruise), false);
  assert.equal(occluderFor(cruise, planetIndex), 0);

  const fighting = { ...orbitingBehind, state: 'fighting', baseState: 'orbit' };
  assert.equal(isOrbitingBody(fighting), true);
  assert.equal(occluderFor(fighting, planetIndex), 3);

  const leaving = { ...orbitingBehind, state: 'leaving', baseState: 'leaving', delay: 5 };
  assert.equal(isOrbitingBody(leaving), true);
  assert.equal(
    isOrbitingBody({ ...leaving, delay: 0 }),
    false,
  );
});

test('fillHullInstances resets both sides every frame and stays deterministic', () => {
  const { hulls } = hullGroups();
  const planets = {
    index: new Map([[1, 0]]),
    list: [{ id: 1, center: { x: 100, y: 100 }, radius: 40 }],
  };
  const bodies = [
    { id: 1, owner: 0, x: 10, y: 20, heading: 0.2, scale: 1, engine: 0.7,
      canvasCenter: { x: 10, y: 20 }, weight: 1, state: 'orbit', baseState: 'orbit', orbitPlanet: 1, z: -0.5, delay: 0 },
    { id: 2, owner: 0, x: 30, y: 40, heading: -0.4, scale: 0.8, engine: 0.4,
      canvasCenter: { x: 30, y: 40 }, weight: 1, state: 'cruise', baseState: 'cruise', orbitPlanet: null, z: 0 },
    { id: 3, owner: 1, x: 50, y: 60, heading: 1.1, scale: 1, engine: 1,
      canvasCenter: { x: 50, y: 60 }, weight: 1, state: 'orbit', baseState: 'orbit', orbitPlanet: 1, z: 0.4, delay: 0 },
    { id: 4, owner: 1, x: 70, y: 80, heading: 0, scale: 1, engine: 0,
      canvasCenter: { x: 70, y: 80 }, weight: 1, state: 'wreck', baseState: 'wreck', orbitPlanet: null, z: 0 },
    { id: 5, owner: 0, x: 90, y: 100, heading: 0, scale: 1, engine: 0,
      canvasCenter: { x: 90, y: 100 }, state: 'orbit', baseState: 'orbit', orbitPlanet: 1, z: 0, weight: 0 },
  ];

  const first = fillHullInstances(hulls, bodies, planets);
  assert.deepEqual(first, { blue: 2, red: 1 });
  const blueSnapshot = hulls.blue.data.slice(0, hulls.blue.count * FLOATS_PER_INSTANCE);
  const redSnapshot = hulls.red.data.slice(0, hulls.red.count * FLOATS_PER_INSTANCE);

  // Running the trail-bug check: a second call must not stack the first frame.
  const second = fillHullInstances(hulls, bodies, planets);
  assert.deepEqual(second, first);
  assert.deepEqual(
    hulls.blue.data.slice(0, hulls.blue.count * FLOATS_PER_INSTANCE),
    blueSnapshot,
  );
  assert.deepEqual(
    hulls.red.data.slice(0, hulls.red.count * FLOATS_PER_INSTANCE),
    redSnapshot,
  );

  // Behind-world orbiter carries planet index + 1; in-front orbiter carries 0.
  assert.equal(hulls.blue.data[4], 1);
  assert.equal(hulls.red.data[4], 0);
  assert.equal(hulls.red.data[0], 50);
  assert.equal(hulls.red.data[7], 1);
});

test('fillHullInstances survives missing or empty input and sorts orbiters back to front', () => {
  const { hulls } = hullGroups();
  assert.deepEqual(fillHullInstances(hulls, null, { index: new Map() }), { blue: 0, red: 0 });
  assert.deepEqual(fillHullInstances(hulls, [], { index: new Map() }), { blue: 0, red: 0 });

  const planets = { index: new Map([[1, 0]]) };
  const bodies = [
    { id: 10, owner: 0, canvasCenter: { x: 1, y: 1 }, heading: 0, weight: 1, state: 'orbit',
      baseState: 'orbit', orbitPlanet: 1, z: 0.5, delay: 0 },
    { id: 11, owner: 0, canvasCenter: { x: 2, y: 2 }, heading: 0, weight: 1, state: 'orbit',
      baseState: 'orbit', orbitPlanet: 1, z: -0.5, delay: 0 },
    { id: 12, owner: 0, canvasCenter: { x: 3, y: 3 }, heading: 0, weight: 1, state: 'orbit',
      baseState: 'orbit', orbitPlanet: 1, z: 0, delay: 0 },
  ];
  fillHullInstances(hulls, bodies, planets);
  assert.equal(hulls.blue.count, 3);
  const xs = [];
  for (let i = 0; i < hulls.blue.count; i += 1) {
    xs.push(hulls.blue.data[i * FLOATS_PER_INSTANCE]);
  }
  assert.deepEqual(xs, [2, 3, 1]);
});
