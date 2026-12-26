/**
 * Pure pointer-gesture state for the Fleets page.
 *
 * No DOM access: the page turns pointer events into logical canvas points,
 * planet hits and ownership, then feeds them here. The gesture object doubles
 * as the renderer view (the page adds `labelScale` at draw time).
 */

export const TOUCH_SAMPLE_STEP = 10;
export const HOLD_TICKS = 30;
export const HOLD_SLOP = 10;

export function createGesture() {
  return {
    dragging: false,
    pointerId: null,
    pointerType: null,
    pendingSource: null,
    sources: [],
    pointer: null,
    target: null,
    touch: false,
    hold: null,
    holdOrigin: null,
    holdTicks: 0,
    consumedPointerId: null,
  };
}

export function resetGesture(gesture) {
  gesture.dragging = false;
  gesture.pointerId = null;
  gesture.pointerType = null;
  gesture.pendingSource = null;
  gesture.sources = [];
  gesture.pointer = null;
  gesture.target = null;
  gesture.touch = false;
  gesture.hold = null;
  gesture.holdOrigin = null;
  gesture.holdTicks = 0;
  gesture.consumedPointerId = null;
}

export function canStartPointer(event) {
  if (!event) return false;
  if (event.pointerType === 'touch') return event.isPrimary !== false;
  if (event.pointerType === 'mouse') return event.button === 0;
  return false;
}

export function startGesture(gesture, { pointerId, pointerType, hit, point }) {
  gesture.dragging = true;
  gesture.pointerId = pointerId;
  gesture.pointerType = pointerType;
  gesture.pendingSource = null;
  gesture.sources = [hit];
  gesture.pointer = point;
  gesture.target = hit;
  gesture.touch = pointerType === 'touch';
  gesture.hold = null;
  gesture.holdOrigin = null;
  gesture.holdTicks = 0;
  gesture.consumedPointerId = null;
}

export function beginHold(gesture, planetId, point, canRaise) {
  gesture.hold = {
    planetId,
    progress: 0,
    canRaise: Boolean(canRaise),
  };
  gesture.holdOrigin = point ? { x: point.x, y: point.y } : null;
  gesture.holdTicks = 0;
}

export function clearHold(gesture) {
  gesture.hold = null;
  gesture.holdOrigin = null;
  gesture.holdTicks = 0;
}

export function holdMovedBeyondSlop(gesture, point, slop = HOLD_SLOP) {
  if (!gesture.hold) return false;
  if (!gesture.holdOrigin || !point) return true;
  const dx = point.x - gesture.holdOrigin.x;
  const dy = point.y - gesture.holdOrigin.y;
  return Math.hypot(dx, dy) > slop;
}

export function advanceHold(gesture, canRaise) {
  if (!gesture.hold || gesture.holdTicks >= HOLD_TICKS) return 'idle';
  gesture.holdTicks += 1;
  gesture.hold.progress = gesture.holdTicks / HOLD_TICKS;
  gesture.hold.canRaise = Boolean(canRaise);
  if (gesture.holdTicks < HOLD_TICKS) return 'holding';
  return gesture.hold.canRaise ? 'raise' : 'done';
}

export function consumeGesture(gesture) {
  const pointerId = gesture.pointerId;
  gesture.dragging = false;
  gesture.pointerId = null;
  gesture.pointerType = null;
  gesture.pendingSource = null;
  gesture.sources = [];
  gesture.pointer = null;
  gesture.target = null;
  clearHold(gesture);
  gesture.consumedPointerId = pointerId;
}

export function applyHit(gesture, hit, owned) {
  if (gesture.pendingSource !== null && gesture.pendingSource !== hit) {
    if (!gesture.sources.includes(gesture.pendingSource)) {
      gesture.sources.push(gesture.pendingSource);
    }
    gesture.pendingSource = null;
  }
  if (hit !== null && !gesture.sources.includes(hit) && owned) {
    gesture.pendingSource = hit;
  }
}

export function takeOrders(gesture) {
  if (gesture.target === null || gesture.sources.includes(gesture.target)) {
    return { target: null, sources: [] };
  }
  return { target: gesture.target, sources: gesture.sources.slice() };
}

export function sampleSegment(from, to, step = TOUCH_SAMPLE_STEP) {
  if (!from) return [to];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const count = Math.max(1, Math.ceil(distance / step));
  const points = [];
  for (let i = 1; i <= count; i += 1) {
    const t = i / count;
    points.push({ x: from.x + dx * t, y: from.y + dy * t });
  }
  return points;
}
