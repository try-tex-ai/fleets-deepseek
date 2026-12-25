// Crisp 2D marks on top of the WebGL scene: owner sigils, planet counts,
// shields, build tags and the two corner scoreboards.

const TAU = Math.PI * 2;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const PALETTE = {
  blue: '#63ccff',
  red: '#ff7a47',
  neutral: '#a6b0c9',
};

const SHIELD_SIDES = { blue: 6, red: 4 };

// A small geometric stroke alphabet, drawn by hand so numbers and labels
// never depend on a font being installed. Coordinates run x 0..0.56 and
// y 0..1 (top to bottom).
const GLYPHS = {
  '0': { w: 0.56, s: [[[0.16, 0], [0.40, 0], [0.56, 0.16], [0.56, 0.84], [0.40, 1], [0.16, 1], [0, 0.84], [0, 0.16], [0.16, 0]]] },
  '1': { w: 0.46, s: [[[0.04, 0.20], [0.27, 0], [0.27, 1]], [[0.04, 1], [0.44, 1]]] },
  '2': { w: 0.56, s: [[[0.02, 0.16], [0.17, 0], [0.40, 0], [0.56, 0.14], [0.56, 0.40], [0.42, 0.54], [0.13, 0.57], [0.02, 0.72], [0.02, 0.86], [0.17, 1], [0.40, 1], [0.56, 0.85]]] },
  '3': { w: 0.56, s: [[[0.03, 0.13], [0.17, 0], [0.40, 0], [0.56, 0.14], [0.56, 0.39], [0.42, 0.51], [0.20, 0.51]], [[0.42, 0.51], [0.56, 0.63], [0.56, 0.86], [0.41, 1], [0.17, 1], [0.03, 0.87]]] },
  '4': { w: 0.56, s: [[[0.44, 0], [0.02, 0.66], [0.56, 0.66]], [[0.44, 0], [0.44, 1]]] },
  '5': { w: 0.56, s: [[[0.54, 0], [0.07, 0], [0.07, 0.44], [0.39, 0.44], [0.56, 0.58], [0.56, 0.85], [0.41, 1], [0.17, 1], [0.03, 0.87]]] },
  '6': { w: 0.56, s: [[[0.52, 0.04], [0.40, 0], [0.17, 0], [0.03, 0.16], [0.03, 0.84], [0.17, 1], [0.41, 1], [0.56, 0.85], [0.56, 0.62], [0.42, 0.48], [0.06, 0.48]]] },
  '7': { w: 0.56, s: [[[0.02, 0], [0.56, 0], [0.24, 1]]] },
  '8': { w: 0.56, s: [[[0.16, 0], [0.40, 0], [0.54, 0.13], [0.54, 0.37], [0.41, 0.50], [0.15, 0.50], [0.02, 0.37], [0.02, 0.13], [0.16, 0]], [[0.15, 0.50], [0.41, 0.50], [0.56, 0.63], [0.56, 0.86], [0.42, 1], [0.14, 1], [0, 0.86], [0, 0.63], [0.15, 0.50]]] },
  '9': { w: 0.56, s: [[[0.04, 0.96], [0.16, 1], [0.39, 1], [0.54, 0.84], [0.54, 0.16], [0.40, 0], [0.16, 0], [0.02, 0.15], [0.02, 0.38], [0.16, 0.52], [0.51, 0.52]]] },
  A: { w: 0.56, s: [[[0, 1], [0, 0.26], [0.14, 0], [0.42, 0], [0.56, 0.26], [0.56, 1]], [[0.03, 0.59], [0.53, 0.59]]] },
  B: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.38, 0], [0.52, 0.13], [0.52, 0.36], [0.38, 0.48], [0, 0.48]], [[0.38, 0.48], [0.55, 0.61], [0.55, 0.86], [0.41, 1], [0, 1]]] },
  D: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.33, 0], [0.56, 0.21], [0.56, 0.79], [0.33, 1], [0, 1]]] },
  E: { w: 0.56, s: [[[0.56, 0], [0, 0], [0, 1], [0.56, 1]], [[0, 0.50], [0.44, 0.50]]] },
  F: { w: 0.54, s: [[[0.54, 0], [0, 0], [0, 1]], [[0, 0.50], [0.42, 0.50]]] },
  H: { w: 0.56, s: [[[0, 0], [0, 1]], [[0.56, 0], [0.56, 1]], [[0, 0.50], [0.56, 0.50]]] },
  I: { w: 0.48, s: [[[0.24, 0], [0.24, 1]], [[0.07, 0], [0.41, 0]], [[0.07, 1], [0.41, 1]]] },
  L: { w: 0.54, s: [[[0, 0], [0, 1], [0.54, 1]]] },
  N: { w: 0.56, s: [[[0, 1], [0, 0], [0.56, 1], [0.56, 0]]] },
  P: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.39, 0], [0.56, 0.15], [0.56, 0.43], [0.39, 0.57], [0, 0.57]]] },
  R: { w: 0.56, s: [[[0, 0], [0, 1]], [[0, 0], [0.38, 0], [0.52, 0.13], [0.52, 0.38], [0.38, 0.50], [0, 0.50]], [[0.25, 0.50], [0.56, 1]]] },
  S: { w: 0.56, s: [[[0.54, 0.12], [0.40, 0], [0.16, 0], [0.02, 0.13], [0.02, 0.36], [0.16, 0.48], [0.39, 0.52], [0.56, 0.65], [0.56, 0.86], [0.41, 1], [0.16, 1], [0.02, 0.88]]] },
  T: { w: 0.56, s: [[[0, 0], [0.56, 0]], [[0.28, 0], [0.28, 1]]] },
  U: { w: 0.56, s: [[[0, 0], [0, 0.82], [0.15, 1], [0.41, 1], [0.56, 0.82], [0.56, 0]]] },
  ' ': { w: 0.30, s: [] },
  '·': { w: 0.30, s: [[[0.13, 0.50], [0.17, 0.50]]] },
};

function glyphWidth(text, size, gap = 0.14) {
  let w = 0;
  for (const ch of text) {
    const g = GLYPHS[ch];
    w += (g ? g.w : 0.50) * size + gap * size;
  }
  return Math.max(0, w - gap * size);
}

// Draws stroke text. `top` is the top of the capital box. Passing
// outline > 0 lays a dark border under every stroke; `under` lays a
// coloured rim between that border and the bright core.
function vectorText(ctx, text, x, top, size, {
  color = '#f7fbff', align = 'left', weight = 0.17, gap = 0.14,
  outline = 0, outlineColor = 'rgba(2,5,13,0.96)', under = 0, underColor = '#63ccff',
} = {}) {
  const width = glyphWidth(text, size, gap);
  let cx = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  const core = Math.max(1.25, size * weight);
  const strokes = (style, lineWidth) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    let px = cx;
    for (const ch of text) {
      const g = GLYPHS[ch];
      if (g) {
        for (const line of g.s) {
          ctx.beginPath();
          for (let i = 0; i < line.length; i++) {
            const gx = px + line[i][0] * size;
            const gy = top + line[i][1] * size;
            if (i === 0) ctx.moveTo(gx, gy); else ctx.lineTo(gx, gy);
          }
          ctx.stroke();
        }
        px += (g.w + gap) * size;
      } else {
        px += (0.50 + gap) * size;
      }
    }
  };
  ctx.save();
  if (outline > 0) strokes(outlineColor, core + outline * 2);
  if (under > 0) strokes(underColor, core + under * 2);
  strokes(color, core);
  ctx.restore();
  return width;
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function shieldShape(ctx, side, x, y, apothem, part = 1) {
  const n = SHIELD_SIDES[side] ?? 6;
  const v = apothem / Math.cos(Math.PI / n);
  const corner = (i) => {
    const a = -Math.PI / 2 + (i / n) * TAU;
    return [x + Math.cos(a) * v, y + Math.sin(a) * v];
  };
  ctx.beginPath();
  let [px, py] = corner(0);
  ctx.moveTo(px, py);
  let left = Math.max(0, Math.min(1, part)) * n;
  for (let i = 1; i <= n && left > 0; i++) {
    const [qx, qy] = corner(i);
    const f = Math.min(1, left);
    ctx.lineTo(px + (qx - px) * f, py + (qy - py) * f);
    left -= 1;
    [px, py] = [qx, qy];
  }
  if (part >= 1) ctx.closePath();
}

function ownerSigil(ctx, owner, x, y, radius, alpha = 1) {
  const color = PALETTE[owner];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;
  if (owner === 'blue') {
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, radius + 3.4, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = alpha * 0.86;
    ctx.beginPath();
    ctx.arc(x, y, radius - 4.0, 0, TAU);
    ctx.stroke();
  } else if (owner === 'red') {
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, radius + 3.4, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    const r0 = radius + 2.4, r1 = radius + 8.1;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU - Math.PI / 2;
      const w = 0.21;
      ctx.moveTo(x + Math.cos(a - w) * r0, y + Math.sin(a - w) * r0);
      ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
      ctx.lineTo(x + Math.cos(a + w) * r0, y + Math.sin(a + w) * r0);
    }
    ctx.fill();
  } else {
    ctx.lineWidth = 1.55;
    ctx.globalAlpha = alpha * 0.76;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.arc(x, y, radius + 3.4, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

function ownerTick(ctx, side, x, y, size, fill = 1) {
  const color = PALETTE[side];
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.8;
  if (fill >= 0.999) {
    shieldShape(ctx, side, x, y, size);
    ctx.globalAlpha = 0.22;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
  } else {
    ctx.globalAlpha = 0.42;
    shieldShape(ctx, side, x, y, size);
    ctx.stroke();
    if (fill > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - size * 1.5, y + size * 1.5 - size * 3 * fill, size * 3, size * 3 * fill);
      ctx.clip();
      ctx.globalAlpha = 0.44;
      shieldShape(ctx, side, x, y, size);
      ctx.fill();
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.6;
      shieldShape(ctx, side, x, y, size, fill);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawPlanetMarks(ctx, state) {
  for (const p of state.planets) {
    // Damage arc sits just outside the world, in the gap before the orbit.
    const health = Math.max(0, Math.min(1, p.strength / p.maxStrength));
    if (health < 0.999) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = 'rgba(3,7,15,0.80)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius + 6.5, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = health < 0.28 ? '#ffd8a8' : PALETTE[p.owner];
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius + 6.5, -Math.PI / 2, -Math.PI / 2 + health * TAU);
      ctx.stroke();
      ctx.restore();
    }

    ownerSigil(ctx, p.owner, p.x, p.y, p.radius);

    if (p.shield) {
      const total = Math.round(15 * 60);
      const left = Math.max(0, p.shield.until - state.tick);
      const age = total - left;
      const pop = Math.min(1, age / 12);
      const blink = left < 180 && Math.floor(left / 10) % 2 === 0 ? 0.55 : 1;
      const apothem = p.radius + 23 + (1 - pop) * 14;
      const color = PALETTE[p.shield.side];
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.12 * pop * blink;
      ctx.lineWidth = 14;
      shieldShape(ctx, p.shield.side, p.x, p.y, apothem);
      ctx.stroke();
      ctx.globalAlpha = 0.42 * pop * blink;
      ctx.lineWidth = 2.2;
      shieldShape(ctx, p.shield.side, p.x, p.y, apothem);
      ctx.stroke();
      ctx.globalAlpha = pop * blink;
      ctx.lineWidth = 5.5;
      shieldShape(ctx, p.shield.side, p.x, p.y, apothem, left / total);
      ctx.stroke();
      ctx.strokeStyle = '#f4fbff';
      ctx.globalAlpha = 0.62 * pop * blink;
      ctx.lineWidth = 1.25;
      shieldShape(ctx, p.shield.side, p.x, p.y, apothem, left / total);
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawBuildTags(ctx, state) {
  for (const p of state.planets) {
    const cy = p.y + p.radius + 34;
    const color = PALETTE[p.owner];
    const seg = 11.5, gap = 2.5, w = p.size * seg + (p.size - 1) * gap + 8;
    ctx.save();
    roundRect(ctx, p.x - w / 2, cy - 4.5, w, 9, 4.5);
    ctx.fillStyle = 'rgba(4,8,17,0.80)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.66;
    ctx.lineWidth = 1.15;
    ctx.stroke();
    ctx.globalAlpha = 1;
    const cost = 12;
    const rate = state.buildRate?.[p.owner] ?? 1;
    const total = Math.max(0, Math.min(1, p.progress / cost)) * rate;
    for (let i = 0; i < p.size; i++) {
      const x0 = p.x - w / 2 + 4 + i * (seg + gap);
      const f = Math.max(0, Math.min(1, total * p.size - i));
      ctx.fillStyle = 'rgba(9,16,29,0.96)';
      roundRect(ctx, x0, cy - 2.5, seg, 5, 2.5);
      ctx.fill();
      if (f > 0) {
        ctx.save();
        roundRect(ctx, x0, cy - 2.5, seg, 5, 2.5);
        ctx.clip();
        ctx.fillStyle = color;
        ctx.fillRect(x0, cy - 2.5, seg * f, 5);
        ctx.restore();
      }
    }
    ctx.restore();
  }
}

function drawCounts(ctx, state) {
  const counts = { blue: [], red: [], neutral: [] };
  const n = state.planets.length;
  for (const side of ['blue', 'red', 'neutral']) {
    counts[side] = new Array(n).fill(0);
  }
  for (const s of state.ships) {
    if (s.planet !== null && counts[s.side]) counts[s.side][s.planet]++;
  }

  const items = [];
  for (const p of state.planets) {
    const own = counts[p.owner]?.[p.id] ?? 0;
    let other = null, otherCount = 0;
    for (const side of ['blue', 'red', 'neutral']) {
      if (side !== p.owner && counts[side][p.id] > otherCount) {
        other = side;
        otherCount = counts[side][p.id];
      }
    }
    const base = p.size === 1 ? 28 : p.size === 2 ? 30 : 32;
    const ownSize = own >= 100 ? base - 3 : base;
    items.push({
      text: String(own), x: p.x, y: p.y + (other ? -base * 0.43 : 0), size: ownSize,
      fill: '#f7fbff', accent: PALETTE[p.owner], owner: true,
    });
    if (other) {
      items.push({
        text: String(otherCount), x: p.x, y: p.y + base * 0.54,
        size: otherCount >= 100 ? base - 4 : base - 2,
        fill: PALETTE[other], accent: PALETTE[other], owner: false,
      });
    }
  }

  for (const it of items) {
    vectorText(ctx, it.text, it.x, it.y - it.size * 0.5, it.size, {
      color: it.fill,
      align: 'center',
      weight: 0.17,
      gap: 0.12,
      outline: it.owner ? 3.8 : 3.4,
      under: it.owner ? 1.25 : 1.0,
      underColor: it.accent,
    });
  }
}

function drawHud(ctx, state, camera) {
  let bp = 0, rp = 0, bs = 0, rs = 0;
  for (const p of state.planets) {
    if (p.owner === 'blue') bp++;
    else if (p.owner === 'red') rp++;
  }
  for (const s of state.ships) {
    if (s.side === 'blue') bs++;
    else if (s.side === 'red') rs++;
  }

  ctx.save();
  // The scoreboard is always laid out in the map's own 1280 x 720 units.
  ctx.setTransform(camera.canvasW / 1280, 0, 0, camera.canvasH / 720, 0, 0);

  const top = ctx.createLinearGradient(0, 0, 0, 124);
  top.addColorStop(0, 'rgba(3,6,15,0.86)');
  top.addColorStop(0.72, 'rgba(3,6,15,0.46)');
  top.addColorStop(1, 'rgba(3,6,15,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, 1280, 124);

  const line = (x0, x1, color) => {
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, 101);
    ctx.lineTo(x1, 101);
    ctx.stroke();
  };
  line(24, 480, 'rgba(99,204,255,0.72)');
  line(1256, 800, 'rgba(255,122,71,0.72)');

  // Left: blue fleet.
  ownerTick(ctx, 'blue', 31, 33, 12);
  const blueWord = vectorText(ctx, 'BLUE', 54, 20, 28, {
    color: PALETTE.blue, weight: 0.19, outline: 2.2, gap: 0.14,
  });
  vectorText(ctx, `${bp} PLANETS · ${bs} SHIPS`, 54 + blueWord + 20, 22, 26, {
    color: '#edf5ff', weight: 0.17, outline: 2.0, gap: 0.11,
  });

  // Right: red fleet.
  ownerTick(ctx, 'red', 1249, 33, 12);
  vectorText(ctx, 'RED', 1226, 20, 28, {
    color: PALETTE.red, align: 'right', weight: 0.19, outline: 2.2, gap: 0.14,
  });
  vectorText(ctx, `${rs} SHIPS · ${rp} PLANETS`, 1132, 22, 26, {
    color: '#fff1ea', align: 'right', weight: 0.17, outline: 2.0, gap: 0.11,
  });

  // Shields under each side's name.
  for (const [side, x0, align] of [['blue', 66, 1], ['red', 1214, -1]]) {
    const store = state.shields?.[side];
    if (!store || store.max === 0) continue;
    const y = 76;
    let x = x0;
    for (let i = 0; i < store.max; i++) {
      let fill = i < store.count ? 1 : 0;
      if (i === store.count && store.recharge > 0) fill = 1 - store.recharge / state.shieldRecharge;
      ownerTick(ctx, side, x, y, 10, fill);
      x += align * 24;
    }
    vectorText(ctx, 'SHIELDS', x + align * 9, 64, 26, {
      color: PALETTE[side], align: align > 0 ? 'left' : 'right',
      weight: 0.165, outline: 1.8, gap: 0.11,
    });
  }

  // A tug-of-war bar at the top centre shows who is ahead at a glance.
  const leftPower = bp * 4 + bs;
  const rightPower = rp * 4 + rs;
  const total = Math.max(1, leftPower + rightPower);
  const split = leftPower / total;
  const bx = 512, bw = 256, by = 26, bh = 9;
  roundRect(ctx, bx - 2, by - 2, bw + 4, bh + 4, 6);
  ctx.fillStyle = 'rgba(2,5,12,0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(218,234,255,0.28)';
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.save();
  roundRect(ctx, bx, by, bw, bh, 4.5);
  ctx.clip();
  const blueEnd = bx + bw * split;
  const gb = ctx.createLinearGradient(bx, 0, blueEnd, 0);
  gb.addColorStop(0, '#2b9bf0');
  gb.addColorStop(0.72, '#69d4ff');
  gb.addColorStop(1, '#d7f5ff');
  ctx.fillStyle = gb;
  ctx.fillRect(bx, by, bw * split, bh);
  const gr = ctx.createLinearGradient(blueEnd, 0, bx + bw, 0);
  gr.addColorStop(0, '#ffe0bf');
  gr.addColorStop(0.28, '#ff8850');
  gr.addColorStop(1, '#d84125');
  ctx.fillStyle = gr;
  ctx.fillRect(blueEnd, by, bw * (1 - split), bh);
  ctx.restore();
  ctx.fillStyle = 'rgba(255,248,232,0.86)';
  ctx.beginPath();
  ctx.moveTo(blueEnd, by - 5);
  ctx.lineTo(blueEnd + 5, by + bh / 2);
  ctx.lineTo(blueEnd, by + bh + 5);
  ctx.lineTo(blueEnd - 5, by + bh / 2);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

export function createOverlay(canvas) {
  const ctx = canvas.getContext('2d');

  function draw(state, tick, cam, zoomed) {
    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const sx = W / cam.w;
    const sy = H / cam.h;
    ctx.setTransform(sx, 0, 0, sy, -cam.x * sx, -cam.y * sy);

    drawPlanetMarks(ctx, state);
    // Marks and tags lie over the hulls; effects cannot dim the numbers.
    drawBuildTags(ctx, state);
    drawCounts(ctx, state);

    if (!zoomed) {
      drawHud(ctx, state, { canvasW: W, canvasH: H });
    }
  }

  return { draw, ctx };
}
