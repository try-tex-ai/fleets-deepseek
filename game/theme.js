/**
 * Visual theme for Fleets.
 *
 * Pure data shared by the canvas renderer and the browser page. Side 0 is the
 * person and side 1 is the rival. Ownership always reads by colour and shape:
 * sky blue circles for side 0, amber hexagons for side 1, and dashed grey
 * hollow bodies for neutral planets.
 */

export const BACKGROUND = '#050914';
export const BACKGROUND_GLOW = '#0d1830';
export const STAR_COLORS = ['#e2e8f0', '#ffffff', '#93c5fd', '#f8fafc'];

export const SIDE_NAMES = ['You', 'Rival'];

export const SIDE_COLORS = ['#38bdf8', '#f59e0b'];
export const SIDE_COLORS_LIGHT = ['#bae6fd', '#fde68a'];
export const SIDE_COLORS_DARK = ['#075985', '#7c2d12'];
export const SIDE_SHAPES = ['circle', 'hexagon'];

// One number for how much larger planets are drawn than their rule radii.
// Rules and planetAt() keep using planet.radius; flight keeps bodies outside
// planet.radius * PLANET_DRAW_SCALE.
export const PLANET_DRAW_SCALE = 1.7;

export const NEUTRAL = '#a7b4c8';
export const NEUTRAL_DARK = '#334155';

export const TEXT = '#f8fafc';
export const TEXT_MUTED = '#9aa8bd';
export const OUTLINE = '#040711';

export const BADGE_FILL = 'rgba(4, 8, 18, 0.90)';
export const SHIP_PLATE_FILL = 'rgba(4, 8, 18, 0.80)';
export const BADGE_STROKE = 'rgba(203, 213, 225, 0.34)';
export const DEFENSE_TRACK = 'rgba(203, 213, 225, 0.18)';

export const SOURCE_HIGHLIGHT = '#ffffff';
export const TARGET_HIGHLIGHT = '#fff4cc';
export const POINTER_LINE = '#f8fafc';

export const FONT_BADGE = '700 13px sans-serif';
export const FONT_BADGE_SMALL = '700 11px sans-serif';
