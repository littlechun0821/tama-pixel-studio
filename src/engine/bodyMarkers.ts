import { hexToRgba, rgbToHex } from '../parser/mymeets';

export interface AnchorPoint {
  x: number;
  y: number;
}

/**
 * Verified B-category system-managed marker configuration.
 *
 * Confirmed across 70 real B sprites (Pianitchi c0260, Usagi c0233, Hexmate charb.txt,
 * Butterflytchi c0051, Arabian Melody c0069):
 * 1. Top-left 4 reserved pixels (0,0)~(3,0):
 *    - (0,0): Transparent chroma green (index 0 = 0x07E0)
 *    - (1,0): Runtime replacement fill color for Red anchor pixel
 *    - (2,0): Runtime replacement fill color for Yellow anchor pixel
 *    - (3,0): Runtime replacement fill color for Blue anchor pixel (or transparent on 36x30 sleep)
 * 2. Positioning anchor pixels written automatically at export:
 *    - Red   (#FF0000 / BGR565 0x001F)
 *    - Yellow(#FFFF00 / BGR565 0x07FF)
 *    - Blue  (#0000FF / BGR565 0xF800) (absent on 36x30 sleeping pose)
 */
export interface BodyMarkerConfig {
  /** True when coordinates come from a verified sample/standard size; false for unverified custom sizes */
  verified: boolean;
  /** Red anchor (#FF0000 / 0x001F) coordinate */
  red: AnchorPoint | null;
  /** Yellow anchor (#FFFF00 / 0x07FF) coordinate */
  yellow: AnchorPoint | null;
  /** Blue anchor (#0000FF / 0xF800) coordinate (null on 36x30 sleeping pose) */
  blue: AnchorPoint | null;
  /**
   * Preserved explicit fill colors for (1,0), (2,0), (3,0) when imported from an existing MyMeets ZIP
   * (e.g. when a character intentionally uses #000063 outline color at (3,0) on 30x36).
   * Null entries automatically sample the user's painted pixel underneath each anchor (fallback #DEDBC5).
   */
  preservedTopLeftFills: {
    red: string | null; // null -> auto-sample or fallback #DEDBC5
    yellow: string | null;
    blue: string | 'TRANSPARENT' | null;
  };
  /** True if anchors were imported from an existing sprite rather than generated from standard defaults */
  fromSourceArchive: boolean;
}

export const DEFAULT_ANCHOR_FILL_HEX = '#DEDBC5';

/**
 * Checks whether (x, y) is inside the locked B-category top-left 4-pixel reserved strip (0,0)~(3,0).
 */
export function isReservedBodyTopLeftPixel(x: number, y: number): boolean {
  return y === 0 && x >= 0 && x < 4;
}

/**
 * Returns verified default B-category anchor coordinates for official Tamagotchi Meets / Hexmate sizes.
 * If width x height does not match any verified Meets B dimensions, returns verified=false instead of guessing.
 */
export function createStandardBodyMarkers(width: number, height: number): BodyMarkerConfig {
  if (width === 44 && height === 50) {
    return {
      verified: true,
      red: { x: 22, y: 17 },
      yellow: { x: 22, y: 29 },
      blue: { x: 22, y: 37 },
      preservedTopLeftFills: { red: null, yellow: null, blue: null },
      fromSourceArchive: false,
    };
  }
  if (width === 30 && height === 36) {
    return {
      verified: true,
      red: { x: 15, y: 13 },
      yellow: { x: 15, y: 21 },
      blue: { x: 15, y: 27 },
      preservedTopLeftFills: { red: null, yellow: null, blue: null },
      fromSourceArchive: false,
    };
  }
  if (width === 36 && height === 30) {
    return {
      verified: true,
      red: { x: 14, y: 15 },
      yellow: { x: 20, y: 15 },
      blue: null,
      preservedTopLeftFills: { red: null, yellow: null, blue: 'TRANSPARENT' },
      fromSourceArchive: false,
    };
  }

  return {
    verified: false,
    red: null,
    yellow: null,
    blue: null,
    preservedTopLeftFills: { red: null, yellow: null, blue: null },
    fromSourceArchive: false,
  };
}

function readRgbaAt(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  pt: AnchorPoint | null
): [number, number, number, number] | null {
  if (!pt || pt.x < 0 || pt.y < 0 || pt.x >= width || pt.y >= height) return null;
  const idx = (pt.y * width + pt.x) * 4;
  if (pixels[idx + 3] === 0) return null;
  return [pixels[idx], pixels[idx + 1], pixels[idx + 2], pixels[idx + 3]];
}

/**
 * Resolves the exact 4 reserved top-left pixels (0,0)~(3,0) for a B sprite:
 * - (0,0): always transparent [0,0,0,0] (encodes as 0x07E0 chroma green)
 * - (1,0): fill color for Red anchor (sampled from painted pixel under Red anchor, or preserved, or #DEDBC5)
 * - (2,0): fill color for Yellow anchor
 * - (3,0): fill color for Blue anchor (transparent on 36x30 sleep when blue===null and preserved is TRANSPARENT)
 */
export function resolveBodyTopLeftStripRgba(
  composedArtwork: Uint8ClampedArray,
  width: number,
  height: number,
  markers: BodyMarkerConfig
): [[number, number, number, number], [number, number, number, number], [number, number, number, number], [number, number, number, number]] {
  const transparent: [number, number, number, number] = [0, 0, 0, 0];
  const fallback = hexToRgba(DEFAULT_ANCHOR_FILL_HEX);

  const resolveSlot = (
    anchor: AnchorPoint | null,
    preserved: string | 'TRANSPARENT' | null
  ): [number, number, number, number] => {
    const painted = readRgbaAt(composedArtwork, width, height, anchor);
    if (painted) {
      // Avoid writing raw anchor primary colors into the top-left fill strip
      const hex = rgbToHex(painted[0], painted[1], painted[2]);
      if (hex !== '#FF0000' && hex !== '#FFFF00' && hex !== '#0000FF') {
        return painted;
      }
    }
    if (preserved === 'TRANSPARENT') return transparent;
    if (preserved) return hexToRgba(preserved);
    return anchor ? fallback : transparent;
  };

  const p1 = markers.preservedTopLeftFills.red && markers.fromSourceArchive
    ? hexToRgba(markers.preservedTopLeftFills.red)
    : resolveSlot(markers.red, markers.preservedTopLeftFills.red);
  const p2 = markers.preservedTopLeftFills.yellow && markers.fromSourceArchive
    ? hexToRgba(markers.preservedTopLeftFills.yellow)
    : resolveSlot(markers.yellow, markers.preservedTopLeftFills.yellow);
  const p3 =
    markers.preservedTopLeftFills.blue === 'TRANSPARENT'
      ? transparent
      : markers.preservedTopLeftFills.blue && markers.fromSourceArchive
      ? hexToRgba(markers.preservedTopLeftFills.blue)
      : resolveSlot(markers.blue, markers.preservedTopLeftFills.blue);

  // If user actually painted a new color underneath an anchor on an imported sprite, track the user's new color!
  const finalP1 = (() => {
    const painted = readRgbaAt(composedArtwork, width, height, markers.red);
    if (painted) {
      const hex = rgbToHex(painted[0], painted[1], painted[2]);
      if (hex !== '#FF0000' && hex !== '#FFFF00' && hex !== '#0000FF') {
        return painted;
      }
    }
    return p1;
  })();

  const finalP2 = (() => {
    const painted = readRgbaAt(composedArtwork, width, height, markers.yellow);
    if (painted) {
      const hex = rgbToHex(painted[0], painted[1], painted[2]);
      if (hex !== '#FF0000' && hex !== '#FFFF00' && hex !== '#0000FF') {
        return painted;
      }
    }
    return p2;
  })();

  const finalP3 = (() => {
    if (!markers.blue) return p3;
    const painted = readRgbaAt(composedArtwork, width, height, markers.blue);
    if (painted) {
      const hex = rgbToHex(painted[0], painted[1], painted[2]);
      if (hex !== '#FF0000' && hex !== '#FFFF00' && hex !== '#0000FF') {
        // On 30x36 imported sprites where preserved fill is #000063 and painted equals preserved or body, respect preserved if unchanged
        if (markers.preservedTopLeftFills.blue && markers.fromSourceArchive) {
          return p3;
        }
        return painted;
      }
    }
    return p3;
  })();

  return [transparent, finalP1, finalP2, finalP3];
}

/**
 * Writes the 4 reserved top-left pixels (0,0)~(3,0) onto a B layer pixel buffer.
 */
export function stampReservedTopLeftStrip(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  markers: BodyMarkerConfig
): void {
  if (width < 4 || height < 1) return;
  const strip = resolveBodyTopLeftStripRgba(pixels, width, height, markers);
  for (let x = 0; x < 4; x++) {
    const idx = x * 4;
    pixels[idx] = strip[x][0];
    pixels[idx + 1] = strip[x][1];
    pixels[idx + 2] = strip[x][2];
    pixels[idx + 3] = strip[x][3];
  }
}

/**
 * Restores the 4 reserved top-left pixels (0,0)~(3,0) from previous buffer or system markers
 * so normal drawing, erasing, flood-fill, selection clear, or paste NEVER corrupts them.
 */
export function restoreReservedTopLeftPixels(
  targetPixels: Uint8ClampedArray,
  referencePixels: Uint8ClampedArray,
  width: number,
  height: number,
  markers?: BodyMarkerConfig
): void {
  if (width < 4 || height < 1) return;
  if (markers) {
    stampReservedTopLeftStrip(targetPixels, width, height, markers);
    return;
  }
  for (let x = 0; x < 4; x++) {
    const idx = x * 4;
    targetPixels[idx] = referencePixels[idx];
    targetPixels[idx + 1] = referencePixels[idx + 1];
    targetPixels[idx + 2] = referencePixels[idx + 2];
    targetPixels[idx + 3] = referencePixels[idx + 3];
  }
}

/**
 * Prepares the final B-category export RGBA buffer by automatically stamping:
 * 1. Top-left 4 reserved pixels (0,0)~(3,0)
 * 2. Red (#FF0000), Yellow (#FFFF00), Blue (#0000FF) anchor pixels at verified coordinates
 */
export function applySystemBodyMarkersForExport(
  composedArtwork: Uint8ClampedArray,
  width: number,
  height: number,
  markers: BodyMarkerConfig
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(composedArtwork);

  // 1. Stamp top-left (0,0)~(3,0) first (sampled from user artwork underneath anchors!)
  if (width >= 4 && height >= 1) {
    const strip = resolveBodyTopLeftStripRgba(composedArtwork, width, height, markers);
    for (let x = 0; x < 4; x++) {
      const idx = x * 4;
      out[idx] = strip[x][0];
      out[idx + 1] = strip[x][1];
      out[idx + 2] = strip[x][2];
      out[idx + 3] = strip[x][3];
    }
  }

  // 2. Stamp positioning anchor pixels (Red, Yellow, Blue) at verified coordinates
  const writeAnchor = (pt: AnchorPoint | null, rgba: [number, number, number, number]) => {
    if (!pt || pt.x < 0 || pt.y < 0 || pt.x >= width || pt.y >= height) return;
    const idx = (pt.y * width + pt.x) * 4;
    out[idx] = rgba[0];
    out[idx + 1] = rgba[1];
    out[idx + 2] = rgba[2];
    out[idx + 3] = rgba[3];
  };

  writeAnchor(markers.red, [255, 0, 0, 255]);
  writeAnchor(markers.yellow, [255, 255, 0, 255]);
  writeAnchor(markers.blue, [0, 0, 255, 255]);

  return out;
}

/**
 * Counts how many anchor color slots the system will auto-inject on export (2 or 3).
 */
export function countSystemAnchorSlots(markers: BodyMarkerConfig): number {
  let count = 0;
  if (markers.red) count++;
  if (markers.yellow) count++;
  if (markers.blue) count++;
  return count;
}
