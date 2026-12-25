import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../game/index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../game/style.css', import.meta.url), 'utf8');

const EPSILON = 1e-9;

function parseAttributes(tag) {
  const attributes = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  for (const match of tag.matchAll(pattern)) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function parseCss(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  let index = 0;

  function addDeclaration(list, raw) {
    const colon = raw.indexOf(':');
    if (colon === -1) return;
    const prop = raw.slice(0, colon).trim();
    const value = raw.slice(colon + 1).trim();
    if (prop && value) list.push({ prop, value });
  }

  function readDeclarations() {
    const declarations = [];
    let buffer = '';
    while (index < text.length) {
      const ch = text[index];
      if (ch === ';') {
        addDeclaration(declarations, buffer);
        buffer = '';
        index += 1;
      } else if (ch === '}') {
        addDeclaration(declarations, buffer);
        index += 1;
        return declarations;
      } else {
        buffer += ch;
        index += 1;
      }
    }
    addDeclaration(declarations, buffer);
    return declarations;
  }

  function readBlock(atRules) {
    let buffer = '';
    while (index < text.length) {
      const ch = text[index];
      if (ch === '{') {
        const prelude = buffer.trim().replace(/\s+/g, ' ');
        buffer = '';
        index += 1;
        if (prelude.startsWith('@')) {
          readBlock([...atRules, prelude]);
        } else {
          const declarations = readDeclarations();
          if (prelude) rules.push({ at: atRules, selector: prelude, declarations });
        }
      } else if (ch === '}') {
        index += 1;
        return;
      } else {
        buffer += ch;
        index += 1;
      }
    }
  }

  readBlock([]);
  return rules;
}

function splitTopLevel(text, isSeparator) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (depth === 0 && isSeparator(ch)) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function selectorsOf(rule) {
  return splitTopLevel(rule.selector, (ch) => ch === ',').map((selector) =>
    selector.trim().replace(/\s+/g, ' '),
  );
}

function declarationsFor(rules, selector, { supports = true } = {}) {
  const declarations = [];
  for (const rule of rules) {
    if (!supports && rule.at.length > 0) continue;
    if (!selectorsOf(rule).includes(selector)) continue;
    declarations.push(...rule.declarations);
  }
  return declarations;
}

function finalValue(declarations, prop) {
  let value;
  for (const declaration of declarations) {
    if (declaration.prop === prop) value = declaration.value;
  }
  return value;
}

function customProperties(rules, { supports = true } = {}) {
  const properties = {};
  const ordered = [
    ...rules.filter((rule) => rule.at.length === 0),
    ...(supports ? rules.filter((rule) => rule.at.length > 0) : []),
  ];
  for (const rule of ordered) {
    if (!selectorsOf(rule).includes(':root')) continue;
    for (const declaration of rule.declarations) {
      if (declaration.prop.startsWith('--')) {
        properties[declaration.prop] = declaration.value;
      }
    }
  }
  return properties;
}

function evaluateMath(expression, { vw, vh, insets }) {
  let text = expression.replace(
    /env\(\s*safe-area-inset-(left|right|top|bottom)\s*(?:,\s*[^)]*)?\)/gi,
    (_, side) => `${insets[side]}px`,
  );
  text = text.replace(/(\d*\.?\d+)(dvw|vw)\b/gi, (_, n) => `${(Number(n) * vw) / 100}px`);
  text = text.replace(/(\d*\.?\d+)(dvh|vh)\b/gi, (_, n) => `${(Number(n) * vh) / 100}px`);
  assert.ok(!/\benv\(/i.test(text), `could not resolve env() in "${expression}"`);
  assert.ok(!/\b[dsl]?v[wh]\b/i.test(text), `could not resolve viewport units in "${expression}"`);

  const tokens = [];
  let position = 0;
  while (position < text.length) {
    const ch = text[position];
    if (/\s/.test(ch)) {
      position += 1;
    } else if (/[0-9.]/.test(ch)) {
      const number = /^\d*\.?\d+/.exec(text.slice(position));
      assert.ok(number, `bad number in "${expression}"`);
      tokens.push({ type: 'number', value: Number(number[0]) });
      position += number[0].length;
      assert.ok(
        !/^[a-z%]/i.test(text.slice(position)) || /^px/i.test(text.slice(position)),
        `unexpected unit in "${expression}"`,
      );
      if (/^px/i.test(text.slice(position))) position += 2;
    } else if (/[a-z]/i.test(ch)) {
      const name = /^[a-z]+/i.exec(text.slice(position));
      tokens.push({ type: 'ident', value: name[0].toLowerCase() });
      position += name[0].length;
    } else if ('+-*/(),'.includes(ch)) {
      tokens.push({ type: ch });
      position += 1;
    } else {
      assert.fail(`unexpected character "${ch}" in "${expression}"`);
    }
  }

  let cursor = 0;
  const peek = () => tokens[cursor];
  function take(type) {
    const token = tokens[cursor];
    assert.ok(token && (!type || token.type === type), `expected ${type} in "${expression}"`);
    cursor += 1;
    return token;
  }
  function parseExpression() {
    let value = parseTerm();
    while (peek() && (peek().type === '+' || peek().type === '-')) {
      const op = take().type;
      const rhs = parseTerm();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }
  function parseTerm() {
    let value = parseFactor();
    while (peek() && (peek().type === '*' || peek().type === '/')) {
      const op = take().type;
      const rhs = parseFactor();
      value = op === '*' ? value * rhs : value / rhs;
    }
    return value;
  }
  function parseFactor() {
    const token = peek();
    assert.ok(token, `unexpected end of "${expression}"`);
    if (token.type === '-') {
      take();
      return -parseFactor();
    }
    if (token.type === '+') {
      take();
      return parseFactor();
    }
    if (token.type === 'number') {
      take();
      return token.value;
    }
    if (token.type === '(') {
      take('(');
      const value = parseExpression();
      take(')');
      return value;
    }
    if (token.type === 'ident') {
      const name = take().value;
      take('(');
      const args = [parseExpression()];
      while (peek() && peek().type === ',') {
        take(',');
        args.push(parseExpression());
      }
      take(')');
      if (name === 'calc') {
        assert.equal(args.length, 1, `calc takes one value in "${expression}"`);
        return args[0];
      }
      if (name === 'min') return Math.min(...args);
      if (name === 'max') return Math.max(...args);
      if (name === 'clamp') {
        assert.equal(args.length, 3, `clamp takes three values in "${expression}"`);
        return Math.min(args[2], Math.max(args[0], args[1]));
      }
      assert.fail(`unsupported function ${name}() in "${expression}"`);
    }
    assert.fail(`unexpected token in "${expression}"`);
  }

  const result = parseExpression();
  assert.equal(cursor, tokens.length, `trailing tokens in "${expression}"`);
  return result;
}

function resolveExpression(expression, properties, environment) {
  let text = expression;
  for (let pass = 0; pass < 20 && /var\(/.test(text); pass += 1) {
    text = text.replace(/var\(\s*(--[a-z0-9-]+)\s*\)/gi, (_, name) => {
      assert.ok(name in properties, `unknown custom property ${name}`);
      return `(${properties[name]})`;
    });
  }
  assert.ok(!/var\(/.test(text), `could not resolve "${expression}"`);
  return evaluateMath(text, environment);
}

const DEFAULT_INSETS = { left: 0, right: 0, top: 0, bottom: 0 };
const rules = parseCss(css);

function environmentFor(width, height, insets = DEFAULT_INSETS) {
  return { vw: width, vh: height, insets };
}

function stageSizeAt(width, height, { insets = DEFAULT_INSETS, supports = true } = {}) {
  const properties = customProperties(rules, { supports });
  const environment = environmentFor(width, height, insets);
  return {
    width: resolveExpression('var(--stage-w)', properties, environment),
    height: resolveExpression('var(--stage-h)', properties, environment),
  };
}

function parseClamp(value) {
  const match = /^clamp\((.*)\)$/i.exec(value.trim());
  assert.ok(match, `expected a clamp() value, saw "${value}"`);
  const parts = splitTopLevel(match[1], (ch) => ch === ',');
  assert.equal(parts.length, 3, `clamp() needs three parts, saw "${value}"`);
  return parts;
}

test('the viewport meta keeps the page at device width, locked and edge to edge', () => {
  const metas = (html.match(/<meta\b[^>]*>/gi) || []).map(parseAttributes);
  const viewport = metas.find((meta) => (meta.name || '').toLowerCase() === 'viewport');
  assert.ok(viewport, 'index.html needs a viewport meta tag');
  const content = Object.fromEntries(
    viewport.content
      .split(',')
      .map((part) => part.trim().split('='))
      .filter(([key]) => key)
      .map(([key, value]) => [key.trim().toLowerCase(), (value || '').trim().toLowerCase()]),
  );
  assert.equal(content.width, 'device-width');
  assert.equal(content['initial-scale'], '1');
  assert.equal(content['maximum-scale'], '1');
  assert.equal(content['user-scalable'], 'no');
  assert.equal(content['viewport-fit'], 'cover');
});

test('the page keeps loading its stylesheet and script with the ids main.js expects', () => {
  const links = (html.match(/<link\b[^>]*>/gi) || []).map(parseAttributes);
  assert.ok(
    links.some(
      (link) =>
        (link.rel || '').toLowerCase().split(/\s+/).includes('stylesheet') &&
        link.href === './style.css',
    ),
    'index.html must load ./style.css',
  );
  const scripts = (html.match(/<script\b[^>]*>/gi) || []).map(parseAttributes);
  assert.ok(
    scripts.some((script) => script.src === './main.js' && script.type === 'module'),
    'index.html must load ./main.js as a module',
  );

  const ids = [...html.matchAll(/\bid\s*=\s*"([^"]+)"/g)].map((match) => match[1]);
  for (const id of [
    'game',
    'start-overlay',
    'end-overlay',
    'end-title',
    'end-reason',
    'play',
    'play-again',
  ]) {
    assert.ok(ids.includes(id), `index.html is missing id="${id}"`);
  }

  const classes = [...html.matchAll(/\bclass\s*=\s*"([^"]+)"/g)].flatMap((match) =>
    match[1].split(/\s+/),
  );
  for (const name of ['stage', 'overlay', 'panel', 'button', 'tagline', 'reason', 'legend', 'legend-item']) {
    assert.ok(classes.includes(name), `index.html is missing class "${name}"`);
  }
  assert.match(
    html,
    /<canvas\b[^>]*\bid\s*=\s*"game"[^>]*>/i,
    'index.html needs the game canvas',
  );
  const canvasTag = (html.match(/<canvas\b[^>]*>/i) || [])[0];
  const canvas = parseAttributes(canvasTag);
  assert.equal(canvas.width, '1280', 'canvas must keep its 1280 logical width');
  assert.equal(canvas.height, '720', 'canvas must keep its 720 logical height');
});

test('html and body are fixed, cannot scroll or overscroll, and block touch gestures', () => {
  for (const selector of ['html', 'body']) {
    const declarations = declarationsFor(rules, selector);
    const overflow = finalValue(declarations, 'overflow');
    const overflowX = finalValue(declarations, 'overflow-x');
    const overflowY = finalValue(declarations, 'overflow-y');
    const blockedOverflow =
      (overflow && overflow.split(/\s+/).every((part) => part === 'hidden')) ||
      (overflowX === 'hidden' && overflowY === 'hidden');
    assert.ok(blockedOverflow, `${selector} must have overflow: hidden`);

    const overscroll = finalValue(declarations, 'overscroll-behavior');
    const overscrollX = finalValue(declarations, 'overscroll-behavior-x');
    const overscrollY = finalValue(declarations, 'overscroll-behavior-y');
    const blockedOverscroll =
      (overscroll && overscroll.split(/\s+/).every((part) => part === 'none')) ||
      (overscrollX === 'none' && overscrollY === 'none');
    assert.ok(blockedOverscroll, `${selector} must have overscroll-behavior: none`);

    assert.equal(finalValue(declarations, 'touch-action'), 'none', `${selector} must have touch-action: none`);
  }

  const body = declarationsFor(rules, 'body');
  assert.equal(finalValue(body, 'position'), 'fixed', 'body must be fixed to the viewport');
  const inset = finalValue(body, 'inset');
  const insetParts = inset ? inset.split(/\s+/) : [];
  const pinnedByInset = insetParts.length > 0 && insetParts.every((part) => part === '0');
  const pinnedBySides = ['top', 'right', 'bottom', 'left'].every(
    (side) => finalValue(body, side) === '0',
  );
  assert.ok(pinnedByInset || pinnedBySides, 'body must be pinned to the viewport (inset: 0 or all sides 0)');
});

test('stage and canvas keep the 16:9 map, fit the viewport and respect safe areas', () => {
  const rootBase = declarationsFor(rules, ':root', { supports: false });
  const rootSupported = declarationsFor(rules, ':root');
  const safeWBase = finalValue(rootBase, '--safe-area-w') || '';
  const safeHBase = finalValue(rootBase, '--safe-area-h') || '';
  const safeWSupported = finalValue(rootSupported, '--safe-area-w') || '';
  const safeHSupported = finalValue(rootSupported, '--safe-area-h') || '';

  assert.match(safeWBase, /100vw\b/, 'stage width fallback must use 100vw');
  assert.match(safeHBase, /100vh\b/, 'stage height fallback must use 100vh');
  assert.match(safeWSupported, /100dvw\b/, 'stage width must use 100dvw where supported');
  assert.match(safeHSupported, /100dvh\b/, 'stage height must use 100dvh where supported');

  const supportsRule = rules.find((rule) => rule.at.some((at) => /dvh|dvw/.test(at)));
  assert.ok(supportsRule, 'dvw/dvh overrides must be guarded by @supports');

  for (const side of ['left', 'right', 'top', 'bottom']) {
    assert.ok(
      css.includes(`env(safe-area-inset-${side}`),
      `styles must use env(safe-area-inset-${side})`,
    );
  }
  const body = declarationsFor(rules, 'body');
  const bodyPadding = finalValue(body, 'padding') || '';
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.ok(
      bodyPadding.includes(`safe-area-inset-${side}`),
      `body padding must leave room for safe-area-inset-${side}`,
    );
  }

  const stage = declarationsFor(rules, '.stage');
  assert.equal(finalValue(stage, 'width'), 'var(--stage-w)');
  assert.equal(finalValue(stage, 'height'), 'var(--stage-h)');
  assert.equal(finalValue(stage, 'overflow'), 'hidden');
  assert.equal(finalValue(stage, 'touch-action'), 'none');

  const game = declarationsFor(rules, '#game');
  assert.equal(finalValue(game, 'width'), '100%');
  assert.equal(finalValue(game, 'height'), '100%');
  assert.equal(finalValue(game, 'touch-action'), 'none');

  const stageW = finalValue(rootSupported, '--stage-w') || '';
  const stageH = finalValue(rootSupported, '--stage-h') || '';
  assert.match(stageW.replace(/\s+/g, ''), /16\/9/, 'stage width must preserve the 16:9 ratio');
  assert.match(stageH.replace(/\s+/g, ''), /9\/16/, 'stage height must preserve the 16:9 ratio');
  assert.match(stageW, /min\(/, 'stage width must fit inside both viewport dimensions');
  assert.match(stageH, /min\(/, 'stage height must fit inside both viewport dimensions');

  for (const supports of [true, false]) {
    const desktop = stageSizeAt(1280, 720, { supports });
    assert.ok(Math.abs(desktop.width - 1280) < EPSILON, `stage width at 1280x720 must be 1280, saw ${desktop.width}`);
    assert.ok(Math.abs(desktop.height - 720) < EPSILON, `stage height at 1280x720 must be 720, saw ${desktop.height}`);
  }

  const phone = stageSizeAt(568, 320);
  assert.ok(Math.abs(phone.width - 568) < EPSILON, `stage width on 568x320 must be 568, saw ${phone.width}`);
  assert.ok(Math.abs(phone.height - 319.5) < EPSILON, `stage height on 568x320 must be 319.5, saw ${phone.height}`);

  const viewports = [
    [1280, 720],
    [568, 320],
    [844, 390],
    [667, 375],
    [320, 568],
    [1024, 768],
    [1920, 1080],
  ];
  for (const [width, height] of viewports) {
    for (const supports of [true, false]) {
      const size = stageSizeAt(width, height, { supports });
      assert.ok(size.width <= width + EPSILON, `stage ${size.width} fits ${width}px width`);
      assert.ok(size.height <= height + EPSILON, `stage ${size.height} fits ${height}px height`);
      assert.ok(
        Math.abs(size.width / size.height - 16 / 9) < 1e-6,
        `stage at ${width}x${height} must stay 16:9, got ${size.width}x${size.height}`,
      );
      assert.ok(
        Math.abs(size.width - width) < EPSILON || Math.abs(size.height - height) < EPSILON,
        `stage at ${width}x${height} must use the space it has`,
      );
    }
  }

  const notched = stageSizeAt(568, 320, {
    insets: { left: 44, right: 44, top: 0, bottom: 21 },
  });
  assert.ok(notched.width <= 568 - 88 + EPSILON, 'stage must stay inside the side safe areas');
  assert.ok(notched.height <= 320 - 21 + EPSILON, 'stage must stay inside the bottom safe area');
  assert.ok(
    Math.abs(notched.width / notched.height - 16 / 9) < 1e-6,
    'stage must stay 16:9 inside safe areas',
  );
});

test('selection, callouts and tap highlights are suppressed', () => {
  for (const selector of ['html', 'body']) {
    const declarations = declarationsFor(rules, selector);
    assert.equal(finalValue(declarations, 'user-select'), 'none', `${selector} must disable selection`);
    assert.equal(
      finalValue(declarations, '-webkit-user-select'),
      'none',
      `${selector} must disable webkit selection`,
    );
    assert.equal(
      finalValue(declarations, '-webkit-touch-callout'),
      'none',
      `${selector} must disable the long-press callout`,
    );
    assert.equal(
      finalValue(declarations, '-webkit-tap-highlight-color'),
      'transparent',
      `${selector} must remove the tap highlight`,
    );
  }
});

test('overlay text stays legible on a 568x320 landscape phone', () => {
  const phoneStage = stageSizeAt(568, 320);
  const properties = customProperties(rules);
  const environment = environmentFor(568, 320);
  const desktopEnvironment = environmentFor(1280, 720);

  const minimums = {
    h1: 30,
    '.tagline': 13,
    '.legend-item': 13,
    '.reason': 15,
    '.button': 16,
  };

  for (const [selector, threshold] of Object.entries(minimums)) {
    const declarations = declarationsFor(rules, selector);
    const value = finalValue(declarations, 'font-size');
    assert.ok(value, `${selector} must set a font-size`);
    const [minimum, preferred, maximum] = parseClamp(value);
    const minPx = resolveExpression(minimum, properties, environment);
    const maxPx = resolveExpression(maximum, properties, environment);
    const phonePx = resolveExpression(value, properties, {
      ...environment,
      vh: phoneStage.height,
      vw: 568,
    });
    const desktopPx = resolveExpression(value, properties, desktopEnvironment);

    assert.ok(minPx >= threshold - EPSILON, `${selector} minimum ${minPx}px must be at least ${threshold}px`);
    assert.ok(
      phonePx >= threshold - EPSILON,
      `${selector} must be at least ${threshold}px at 568x320, saw ${phonePx}px`,
    );
    assert.ok(maxPx > minPx, `${selector} must keep a larger maximum for big screens`);
    assert.ok(desktopPx > phonePx, `${selector} should grow on bigger screens`);
    assert.ok(desktopPx <= maxPx + EPSILON, `${selector} must not exceed its maximum`);
  }
});

test('play buttons have a 44px tap target', () => {
  const button = declarationsFor(rules, '.button');
  const minWidth = Number.parseFloat(finalValue(button, 'min-width') || '');
  const minHeight = Number.parseFloat(finalValue(button, 'min-height') || '');
  assert.ok(minWidth >= 44, `.button min-width must be at least 44px, saw ${finalValue(button, 'min-width')}`);
  assert.ok(minHeight >= 44, `.button min-height must be at least 44px, saw ${finalValue(button, 'min-height')}`);

  const buttons = (html.match(/<button\b[^>]*>/gi) || []).map(parseAttributes);
  assert.equal(buttons.length, 2, 'the start and end panels need one button each');
  for (const tag of buttons) {
    assert.ok((tag.class || '').split(/\s+/).includes('button'), 'each button must use the .button class');
  }
});

test('start and end panels fit inside a 320px-high stage', () => {
  const properties = customProperties(rules);
  const stage = stageSizeAt(568, 320);
  const environment = { vw: 568, vh: stage.height, insets: DEFAULT_INSETS };

  const length = (declarations, prop) => {
    const value = finalValue(declarations, prop);
    assert.ok(value, `expected ${prop}`);
    return resolveExpression(value, properties, environment);
  };
  const padding = (declarations) => {
    const raw = finalValue(declarations, 'padding');
    assert.ok(raw, 'expected padding');
    const parts = splitTopLevel(raw, (ch) => /\s/.test(ch)).map((part) =>
      resolveExpression(part, properties, environment),
    );
    if (parts.length === 1) return { top: parts[0], right: parts[0], bottom: parts[0], left: parts[0] };
    if (parts.length === 2) return { top: parts[0], right: parts[1], bottom: parts[0], left: parts[1] };
    if (parts.length === 3) return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[1] };
    assert.equal(parts.length, 4);
    return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] };
  };

  const overlayPad = padding(declarationsFor(rules, '.overlay'));
  const panelDeclarations = declarationsFor(rules, '.panel');
  const panelPad = padding(panelDeclarations);
  const gap = length(panelDeclarations, 'gap');
  const borderWidth = Number.parseFloat(finalValue(panelDeclarations, 'border') || '1px');
  const panelWidth = finalValue(panelDeclarations, 'width') || '';
  assert.match(panelWidth, /min\(\s*100%\s*,/, 'panel width must stay within the stage');

  const fontSize = (selector) => {
    const declarations = declarationsFor(rules, selector);
    return resolveExpression(finalValue(declarations, 'font-size'), properties, environment);
  };
  const lineHeight = (selector, fallback) => {
    const value = finalValue(declarationsFor(rules, selector), 'line-height');
    if (!value) return fallback;
    if (value.endsWith('px')) return resolveExpression(value, properties, environment) / fontSize(selector);
    return Number.parseFloat(value);
  };

  const heading = fontSize('h1') * lineHeight('h1', 1);
  const tagline = fontSize('.tagline') * lineHeight('.tagline', 1.4) * 2;
  const reason = fontSize('.reason') * lineHeight('.reason', 1.4) * 2;
  const legend = fontSize('.legend-item') * 1.3;
  const buttonMin = Number.parseFloat(finalValue(declarationsFor(rules, '.button'), 'min-height') || '0');
  const buttonFont = fontSize('.button');
  const buttonPad = padding(declarationsFor(rules, '.button'));
  const buttonLine = lineHeight('.button', 1.1);
  const buttonContent =
    buttonFont * buttonLine + buttonPad.top + buttonPad.bottom + 2 * borderWidth;
  const button = Math.max(buttonMin, buttonContent);

  const chrome =
    overlayPad.top +
    overlayPad.bottom +
    panelPad.top +
    panelPad.bottom +
    2 * borderWidth +
    3 * gap;

  const startHeight = chrome + heading + tagline + legend + button;
  const endHeight = chrome + heading + reason + legend + button;
  assert.ok(
    startHeight <= 320,
    `start panel needs ${startHeight.toFixed(1)}px, which does not fit in a 320px stage`,
  );
  assert.ok(
    endHeight <= 320,
    `end panel needs ${endHeight.toFixed(1)}px, which does not fit in a 320px stage`,
  );

  assert.ok(panelPad.left + panelPad.right < stage.width, 'panel padding must leave room inside the stage');
});
