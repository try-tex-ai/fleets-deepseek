import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch, step, winner } from '../game/rules/world.js';
import { autoOrders } from '../game/rules/rival.js';

const WIN_CAP = 36000;
const SEEDS = Array.from({ length: 20 }, (_, index) => index + 1);

function assertValidWinner(won, state, seed) {
  assert.ok(
    won,
    `seed ${seed}: computer-vs-computer match must reach a winner within ${WIN_CAP} ticks (stopped at tick ${state.tick})`,
  );
  assert.ok(
    won.side === 0 || won.side === 1,
    `seed ${seed}: winner.side must be 0 or 1, got ${won.side}`,
  );
  assert.equal(typeof won.why, 'string', `seed ${seed}: winner.why must be a string`);
  assert.ok(won.why.trim().length > 0, `seed ${seed}: winner.why must explain the win`);
  assert.ok(
    Number.isInteger(won.tick),
    `seed ${seed}: winner.tick must be an integer, got ${won.tick}`,
  );
  assert.ok(won.tick > 0, `seed ${seed}: match must advance to a win, not stop at tick 0`);
  assert.equal(won.tick, state.tick, `seed ${seed}: winner.tick must match the state tick`);
  assert.ok(
    state.tick <= WIN_CAP,
    `seed ${seed}: state.tick ${state.tick} must not exceed the cap ${WIN_CAP}`,
  );
}

function playSelfPlay(seed) {
  const state = createMatch({ seed });
  let won = winner(state);
  while (!won && state.tick < WIN_CAP) {
    step(state, autoOrders(state));
    won = winner(state);
  }
  return { state, won };
}

test('20 computer-vs-computer matches on distinct seeds all end with a valid winner', () => {
  assert.equal(new Set(SEEDS).size, SEEDS.length, 'the 20 self-play seeds must be distinct');

  for (const seed of SEEDS) {
    const { state, won } = playSelfPlay(seed);
    assertValidWinner(won, state, seed);
    assert.ok(state.tick > 0, `seed ${seed}: match must advance past tick 0`);
  }
});

test('computer-vs-computer self-play repeats from the same seed', () => {
  const seed = SEEDS[0];
  const first = playSelfPlay(seed);
  const second = playSelfPlay(seed);

  assertValidWinner(first.won, first.state, seed);
  assert.equal(
    first.state.tick,
    second.state.tick,
    `seed ${seed}: replays must stop at the same tick`,
  );
  assert.deepEqual(first.won, second.won, `seed ${seed}: replays must produce the same winner`);
  assert.deepEqual(
    first.state,
    second.state,
    `seed ${seed}: computer-vs-computer self-play must be repeatable from the seed`,
  );
});
