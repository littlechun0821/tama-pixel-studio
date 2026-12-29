import type { Bgr565Color } from './types';

/**
 * Verified Tamagotchi Meets / ON color constants in Big-Endian BGR565 (B5 G6 R5).
 * Confirmed via Butterflytchi (c0051) official BMPs + Hex Mate 1.2 color reference chart.
 */
export const CHROMA_KEY_BGR565 = 0x07e0; // #00FF00 Pure Green (transparent at index 0)
export const ANCHOR_HEAD_A_BGR565 = 0x001f; // #FF0000 Pure Red -> Headgear (A) anchor
export const ANCHOR_EYES_M_BGR565 = 0x07ff; // #FFFF00 Pure Yellow -> Eyes (M) anchor
export const ANCHOR_BACK_K_BGR565 = 0xf800; // #0000FF Pure Blue -> Back/Accessory (K) anchor
export const CHANGEABLE_OUTLINE_BGR565 = 0x6000; // #000063 Dark Blue changeable outline

/** Known inheritable gray-tone BGR565 codes documented in Hex Mate 1.2 */
export const INHERITABLE_GRAY_BGR565 = new Set<number>([
  0xc6db,
  0xdf7d,
  0x9555,
  0x63ae,
  0x21a6,
  0x08e3,
]);

/** Backward-compatible alias */
export const CHROMA_KEY_RGB565 = CHROMA_KEY_BGR565;

/**
 * Decodes a Big-Endian uint16 BGR565 value (bits 15..11 = Blue, 10..5 = Green, 4..0 = Red)
 * to 8-bit RGB + uppercase hex string.
 */
export function decodeBgr565BE(rawUint16BE: number): { r: number; g: number; b: number; hex: string } {
  const b5 = (rawUint16BE >> 11) & 0x1f;
  const g6 = (rawUint16BE >> 5) & 0x3f;
  const r5 = rawUint16BE & 0x1f;

  const r = Math.round((r5 * 255) / 31);
  const g = Math.round((g6 * 255) / 63);
  const b = Math.round((b5 * 255) / 31);

  return { r, g, b, hex: rgbToHex(r, g, b) };
}

/**
 * Encodes 8-bit RGB to a Big-Endian uint16 BGR565 value (B5 G6 R5).
 */
export function encodeBgr565BE(r: number, g: number, b: number): number {
  const b5 = Math.round((clampByte(b) * 31) / 255) & 0x1f;
  const g6 = Math.round((clampByte(g) * 63) / 255) & 0x3f;
  const r5 = Math.round((clampByte(r) * 31) / 255) & 0x1f;
  return (b5 << 11) | (g6 << 5) | r5;
}

/** Preserved aliases so existing imports continue working with true BGR565 math */
export const decodeRgb565BE = decodeBgr565BE;
export const encodeRgb565BE = encodeBgr565BE;

export function decodePaletteColor(index: number, highByte: number, lowByte: number): Bgr565Color {
  const rawUint16BE = ((highByte & 0xff) << 8) | (lowByte & 0xff);
  const { r, g, b, hex } = decodeBgr565BE(rawUint16BE);
  const isChromaTransparent = index === 0 && rawUint16BE === CHROMA_KEY_BGR565;

  let isAnchorColor: Bgr565Color['isAnchorColor'];
  if (rawUint16BE === ANCHOR_HEAD_A_BGR565) isAnchorColor = 'red-head-A';
  else if (rawUint16BE === ANCHOR_EYES_M_BGR565) isAnchorColor = 'yellow-eyes-M';
  else if (rawUint16BE === ANCHOR_BACK_K_BGR565) isAnchorColor = 'blue-accessory-K';

  return {
    index,
    rawUint16BE,
    r,
    g,
    b,
    a: isChromaTransparent ? 0 : 255,
    hex,
    isChromaTransparent,
    isAnchorColor,
    isInheritableGray: INHERITABLE_GRAY_BGR565.has(rawUint16BE),
    isChangeableOutline: rawUint16BE === CHANGEABLE_OUTLINE_BGR565,
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgba(hex: string): [number, number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b, 255];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [r, g, b, 255];
  }
  return [0, 0, 0, 255];
}

export function quantizeHexToBgr565Hex(hex: string): string {
  const [r, g, b] = hexToRgba(hex);
  const encoded = encodeBgr565BE(r, g, b);
  return decodeBgr565BE(encoded).hex;
}

export const quantizeHexToRgb565Hex = quantizeHexToBgr565Hex;

export function bytesToHexPreview(bytes: Uint8Array, maxBytes = 24): string {
  const slice = bytes.slice(0, maxBytes);
  const hex = Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
  return bytes.length > maxBytes ? `${hex} ... (+${bytes.length - maxBytes} bytes)` : hex;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}
