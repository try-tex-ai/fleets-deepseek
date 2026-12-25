import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createMatch, step, winner } from '../game/rules/world.js';

// A fixed orders feed that exercises launches, flight, combat and captures.
// It depends only on the tick number, never on the state or the clock.
function ordersAt(tick) {
  if (tick === 1) {
    return [
      { from: 0, to: 3 },
      { from: 1, to: 3 },
      { from: 2, to: 3 },
      { from: 6, to: 5 },
      { from: 7, to: 5 },
      { from: 8, to: 5 },
    ];
  }
  if (tick % 90 === 0) {
    const wave = (tick / 90) % 3;
    const target0 = [4, 6, 7][wave];
    const target1 = [4, 0, 1][wave];
    return [
      { from: 0, to: target0 },
      { from: 1, to: target0 },
      { from: 2, to: target0 },
      { from: 3, to: target0 },
      { from: 6, to: target1 },
      { from: 7, to: target1 },
      { from: 8, to: target1 },
    ];
  }
  return [];
}

function simulate(seed, ticks, checkpoints = []) {
  const state = createMatch({ seed });
  const wanted = new Set(checkpoints);
  const snapshots = new Map();
  const seenEvents = new Set();

  for (let i = 0; i < ticks; i += 1) {
    const nextTick = state.tick + 1;
    step(state, ordersAt(nextTick));
    for (const event of state.events) {
      if (event.tick === state.tick) seenEvents.add(event.type);
    }
    if (wanted.has(state.tick)) snapshots.set(state.tick, JSON.stringify(state));
  }

  return { state, snapshots, seenEvents };
}

test('same seed and same scripted orders give identical state at checkpoints', () => {
  const checkpoints = [600, 1500, 3000];
  const first = simulate(1234, 3000, checkpoints);
  const second = simulate(1234, 3000, checkpoints);

  for (const tick of checkpoints) {
    const a = first.snapshots.get(tick);
    const b = second.snapshots.get(tick);
    assert.ok(a, `snapshot at tick ${tick} exists`);
    assert.equal(a, b, `states differ at tick ${tick}`);
  }

  // A run stopped at 600 matches the 600-tick prefix of the longer run.
  const prefix = simulate(1234, 600, [600]);
  assert.equal(prefix.snapshots.get(600), first.snapshots.get(600));

  // The feed really did exercise flight, combat and capture.
  for (const type of ['launch', 'death', 'capture']) {
    assert.ok(first.seenEvents.has(type), `scripted feed should produce a ${type} event`);
  }
  assert.equal(first.state.tick, 3000);
  assert.equal(second.state.tick, 3000);
  assert.deepEqual(winner(first.state), winner(second.state));
});

test('the seed drives the stored PRNG and the initial state', () => {
  const a = simulate(77, 600, [600]).state;
  const b = simulate(77, 600, [600]).state;
  const c = simulate(78, 600, [600]).state;

  assert.equal(a.seed, 77);
  assert.equal(a.rng, b.rng);
  assert.notEqual(a.rng, c.rng);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.notEqual(JSON.stringify(a), JSON.stringify(c));
});

test('rules use no wall-clock time or unseeded randomness', () => {
  const source = readFileSync(new URL('../game/rules/world.js', import.meta.url), 'utf8');
  const banned = [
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
  ];
  for (const token of banned) {
    assert.ok(!source.includes(token), `game/rules/world.js must not use ${token}`);
  }

  const baseline = simulate(2468, 600, [600]).snapshots.get(600);

  const realRandom = Math.random;
  const realDateNow = Date.now;
  const realPerformance = globalThis.performance;
  try {
    Math.random = () => {
      throw new Error('rules called Math.random');
    };
    Date.now = () => {
      throw new Error('rules called Date.now');
    };
    if (realPerformance) {
      globalThis.performance = {
        now() {
          throw new Error('rules called performance.now');
        },
      };
    }

    const guarded = simulate(2468, 600, [600]).snapshots.get(600);
    assert.equal(guarded, baseline, 'state must be identical without a clock or unseeded randomness');
  } finally {
    Math.random = realRandom;
    Date.now = realDateNow;
    if (realPerformance) globalThis.performance = realPerformance;
  }
});
