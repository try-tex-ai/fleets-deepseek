/**
 * Pure pointer-gesture state for the Fleets page.
 *
 * No DOM access: the page turns pointer events into logical canvas points,
 * planet hits and ownership, then feeds them here. The gesture object doubles
 * as the renderer view (the page adds `labelScale` at draw time).
 */

export const TOUCH_SAMPLE_STEP = 10;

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
