export interface FixedColorSwatch {
  id: string;
  name: string;
  hex: string;
  description: string;
  isTransparentMarker?: boolean;
}

/**
 * Fixed Inheritable Swatches (可遺傳色票)
 * System-level special colors: immutable, never affected by general swatch add/edit/delete,
 * and always preserved when switching B / M / A / K.
 */
export const INHERITABLE_SWATCHES: readonly FixedColorSwatch[] = [
  {
    id: 'inh-main',
    name: '主色',
    hex: '#DEDBC5',
    description: '可遺傳灰階主色（BGR565 0xC6DB）',
  },
  {
    id: 'inh-highlight',
    name: '亮面',
    hex: '#EFEFDE',
    description: '可遺傳灰階亮面（BGR565 0xDF7D）',
  },
  {
    id: 'inh-shadow',
    name: '陰影',
    hex: '#ADAA94',
    description: '可遺傳灰階陰影（BGR565 0x9555）',
  },
  {
    id: 'inh-outline',
    name: '深藍輪廓線',
    hex: '#000063',
    description: '可遺傳換色輪廓線（BGR565 0x6000）',
  },
] as const;

/**
 * Fixed Positioning Marker Swatches (定位標記色票)
 * Separated strictly from general drawing swatches.
 */
export const POSITIONING_SWATCHES: readonly FixedColorSwatch[] = [
  {
    id: 'pos-red',
    name: '紅色',
    hex: '#FF0000',
    description: '眼睛位置',
  },
  {
    id: 'pos-yellow',
    name: '黃色',
    hex: '#FFFF00',
    description: '頭部位置',
  },
  {
    id: 'pos-blue',
    name: '藍色',
    hex: '#0000FF',
    description: '背部位置',
  },
  {
    id: 'pos-green',
    name: '綠色',
    hex: '#00FF00',
    description: '透明色',
    isTransparentMarker: true,
  },
] as const;

export const SPECIAL_COLOR_HEX_SET = new Set<string>([
  ...INHERITABLE_SWATCHES.map((s) => s.hex.toUpperCase()),
  ...POSITIONING_SWATCHES.map((s) => s.hex.toUpperCase()),
]);

export const INHERITABLE_GRAY_HEX_SET = new Set<string>([
  '#DEDBC5',
  '#EFEFDE',
  '#ADAA94',
]);

/** Default general drawing swatches (strictly excluding all fixed special colors) */
export const DEFAULT_GENERAL_PALETTE: readonly string[] = [
  '#FFFFFF',
  '#FF739C',
  '#FFAAD6',
  '#FF51AD',
  '#63C5FF',
  '#7BE0B8',
  '#FFE28A',
  '#FF9B7A',
  '#B58BFF',
  '#333344',
] as const;

export function isSpecialColorHex(hex: string): boolean {
  return SPECIAL_COLOR_HEX_SET.has(hex.trim().toUpperCase());
}

export function filterGeneralPalette(palette: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of palette) {
    const upper = raw.trim().toUpperCase();
    if (!upper || SPECIAL_COLOR_HEX_SET.has(upper) || seen.has(upper)) continue;
    seen.add(upper);
    out.push(upper);
  }
  return out;
}
