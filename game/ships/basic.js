/**
 * Ship kind module contract
 * -------------------------
 * Every file in game/ships/ (except index.js) is one ship kind. It must export:
 *
 *   id      string; lowercase letters, digits and dashes; matches the key in
 *           game/ships/index.js and the filename (game/ships/<id>.js).
 *   name    plain-English name that says what the ship does. Never a name from
 *           another game, film or book.
 *   stats   { buildTime, speed, power, radius } — all positive finite numbers:
 *             buildTime  seconds for a size-BASE_RADIUS planet to build one
 *                        ship (bigger planets build faster, proportionally)
 *             speed      world units per second while flying
 *             power      combat power and health: one ship deals `power`
 *                        damage per second and needs `power` damage to die
 *             radius     drawn size in world units
 *   ability { id, onTick(state, ctx) } — the kind's one special ability.
 *           onTick is called once every tick for every registered kind, after
 *           production and orders and before movement and combat. It may
 *           mutate the documented state or use ctx helpers:
 *             ctx.dt, ctx.tick, ctx.kind
 *             ctx.random()                         seeded PRNG float
 *             ctx.planet(id)                       planet record or null
 *             ctx.addOrbiting(planetId, owner, count, kindId?)
 *             ctx.spawnFleet({ owner, count, x, y, target?, planet?, kind?, angle? })
 *             ctx.emit({ type, ... })              adds an event with the current tick
 *           A kind with no special ability exports a no-op onTick (as below).
 *   draw    function draw(ctx, ship, view) that draws ONE ship with its centre
 *           at the origin and its nose along +x. The renderer has already
 *           applied translate/rotate/scale. `ctx` is a CanvasRenderingContext2D
 *           (or anything with the same 2D calls), `ship` is a fleet record from
 *           the world state, and `view` is { color, tick } where color is the
 *           owner's colour. Use plain Canvas 2D calls only.
 *
 * Do not touch the document, window or any canvas at module load: Node must
 * be able to import this file for the rules and the tests.
 *
 * Adding a kind is one new file here plus one line in game/ships/index.js.
 * The rules read stats, call ability.onTick generically, and the renderer
 * calls draw generically, so nothing else changes.
 */

export const id = 'basic';
export const name = 'Fighter';

export const stats = {
  buildTime: 1.5,
  speed: 55,
  power: 1,
  radius: 3.2,
};

export const ability = {
  id: 'none',
  onTick(state, ctx) {},
};

export function draw(ctx, ship, view) {
  const r = stats.radius;
  const color = (view && view.color) || '#e8f1ff';
  const outline = (view && view.outline) || '#0b1020';

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(r * 1.7, 0);
  ctx.lineTo(-r * 1.1, r * 0.95);
  ctx.lineTo(-r * 0.5, 0);
  ctx.lineTo(-r * 1.1, -r * 0.95);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = Math.max(0.8, r * 0.3);
  ctx.strokeStyle = outline;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(r * 0.35, 0, r * 0.3, 0, Math.PI * 2);
  ctx.fillStyle = outline;
  ctx.fill();
  ctx.restore();
}
