/**
 * Ship registry.
 *
 * To add a ship kind:
 *   1. Create game/ships/<id>.js following the contract at the top of
 *      game/ships/basic.js (id, name, stats, ability, draw).
 *   2. Import it below and add it to SHIP_LIST.
 * Nothing else changes: the rules read stats and call ability.onTick, and the
 * renderer calls draw.
 *
 * Every registered module is validated as soon as this file is imported, and
 * npm test also checks that every file in game/ships/ is registered. A broken
 * ship kind fails with a message saying what to fix.
 */

import * as basic from './basic.js';

const ID_PATTERN = /^[a-z0-9-]+$/;
const REQUIRED_STATS = ['buildTime', 'speed', 'power', 'radius'];

export function validateShipKind(kind, key) {
  const label = `Ship kind "${key || (kind && kind.id) || '?'}" (game/ships/${key || '?'}.js)`;
  if (!kind || typeof kind !== 'object') {
    throw new Error(`${label} must be a module exporting id, name, stats, ability and draw; see game/ships/basic.js.`);
  }
  if (typeof kind.id !== 'string' || !ID_PATTERN.test(kind.id)) {
    throw new Error(`${label} must export a lowercase id, e.g. export const id = 'basic'; letters, digits and dashes only.`);
  }
  if (key !== undefined && kind.id !== key) {
    throw new Error(`${label} exports id "${kind.id}", which must match its registry key "${key}".`);
  }
  if (typeof kind.name !== 'string' || kind.name.trim() === '') {
    throw new Error(`${label} must export a plain-English name, e.g. export const name = 'Fighter';.`);
  }
  if (!kind.stats || typeof kind.stats !== 'object') {
    throw new Error(`${label} must export stats = { buildTime, speed, power, radius } as positive numbers.`);
  }
  for (const field of REQUIRED_STATS) {
    const value = kind.stats[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`${label} has invalid stats.${field}; set it to a positive number in export const stats = { buildTime, speed, power, radius }.`);
    }
  }
  if (!kind.ability || typeof kind.ability !== 'object' || typeof kind.ability.onTick !== 'function') {
    throw new Error(`${label} must export ability = { id, onTick(state, ctx) {} }; use a no-op onTick if the ship has no special ability.`);
  }
  if (typeof kind.ability.id !== 'string' || kind.ability.id.trim() === '') {
    throw new Error(`${label} must give ability.id a short string, e.g. id: 'none'.`);
  }
  if (typeof kind.draw !== 'function') {
    throw new Error(`${label} must export function draw(ctx, ship, view) { ... } using plain Canvas 2D calls; see game/ships/basic.js.`);
  }
  return kind;
}

export const SHIP_LIST = [basic];
export const SHIP_KINDS = new Map();
export const DEFAULT_KIND = 'basic';

for (const kind of SHIP_LIST) {
  validateShipKind(kind, kind.id);
  if (SHIP_KINDS.has(kind.id)) {
    throw new Error(`Ship kind "${kind.id}" is registered twice in game/ships/index.js; keep one line per ship.`);
  }
  SHIP_KINDS.set(kind.id, kind);
}

export function getShipKind(id) {
  const kind = SHIP_KINDS.get(id);
  if (!kind) {
    throw new Error(`Unknown ship kind "${id}". Register it in game/ships/index.js (one line per ship in game/ships/).`);
  }
  return kind;
}

export function hasShipKind(id) {
  return SHIP_KINDS.has(id);
}

export function listShipKinds() {
  return Array.from(SHIP_KINDS.values());
}
