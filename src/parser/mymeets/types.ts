export type CategoryKey = 'B' | 'M' | 'A' | 'K';

export const CATEGORY_KEYS: readonly CategoryKey[] = ['B', 'M', 'A', 'K'] as const;

export type KLayerPlacement = 'background' | 'foreground' | 'unknown';

export interface CategorySlotSpec {
  category: CategoryKey;
  fixedBaseOffset: number;
  maxCharByteLength: number;
  /** Total palette slots including transparent index 0 (verified from Hex Mate PDF & Usagi c0233) */
  maxTotalColors: number;
  expectedSpriteCount: number;
}

export const CATEGORY_SLOT_SPECS: Record<CategoryKey, CategorySlotSpec> = {
  B: {
    category: 'B',
    fixedBaseOffset: 0x0400,
    maxCharByteLength: 0x3450, // 13,392 bytes
    maxTotalColors: 16,
    expectedSpriteCount: 14,
  },
  M: {
    category: 'M',
    fixedBaseOffset: 0x3850,
    maxCharByteLength: 0x1ab0, // 6,832 bytes
    maxTotalColors: 8,
    expectedSpriteCount: 19,
  },
  A: {
    category: 'A',
    fixedBaseOffset: 0x5300,
    maxCharByteLength: 0x1f00, // 7,936 bytes
    maxTotalColors: 12,
    expectedSpriteCount: 11,
  },
  K: {
    category: 'K',
    fixedBaseOffset: 0x7200,
    maxCharByteLength: 0x0e00, // 3,584 bytes
    maxTotalColors: 12,
    expectedSpriteCount: 7,
  },
};

export interface Bgr565Color {
  index: number;
  rawUint16BE: number;
  r: number;
  g: number;
  b: number;
  a: number;
  hex: string;
  isChromaTransparent: boolean;
  isAnchorColor?: 'red-head-A' | 'yellow-eyes-M' | 'blue-accessory-K';
  isInheritableGray?: boolean;
  isChangeableOutline?: boolean;
}

/** Backward-compatible alias */
export type Rgb565Color = Bgr565Color;

export interface SpriteHeaderInfo {
  width: number;
  height: number;
  colorCount: number;
  /**
   * Bytes 3..5 of the 6-byte sprite header.
   * Observed as [0x00, 0x01, 0xFF] across Pianitchi (c0260), Usagi (c0233), and Butterflytchi (c0051).
   * Exact bit/flag semantics remain unverified and are preserved verbatim.
   */
  unknownHeaderBytes: [number, number, number];
}

export interface AnchorCoordinate {
  x: number;
  y: number;
  colorIndex: number;
  hex: string;
}

export interface SpriteAnchorInfo {
  /** Red (#FF0000 / 0x001F): Headgear (A) positioning anchor */
  redHeadA: AnchorCoordinate | null;
  /** Yellow (#FFFF00 / 0x07FF): Eyes (M) positioning anchor */
  yellowEyesM: AnchorCoordinate | null;
  /** Blue (#0000FF / 0xF800): Back / Accessory (K) positioning anchor */
  blueAccessoryK: AnchorCoordinate | null;
  /** Top-left pixels (0,0)~(3,0): transparent + runtime replacement fill colors for R/Y/B anchors */
  topLeftFillPixels: Array<{ x: number; colorIndex: number; hex: string; isTransparent: boolean }>;
}

export interface SpriteMarkerObservation {
  kind: 'anchor_points_detected' | 'top_left_anchor_fill_pixels';
  description: string;
  coordinates: AnchorCoordinate[];
}

export interface DecodedSprite {
  category: CategoryKey;
  /** Independent 0-based sprite index within this category's sprites[] array */
  spriteIndex: number;
  /** Alias for spriteIndex (preserved for backward compatibility) */
  frameIndex: number;
  globalOffset: number;
  relativeOffset: number;
  byteLength: number;
  header: SpriteHeaderInfo;
  palette: Bgr565Color[];
  /** Raw 4bpp palette indices (length = width * height), values 0..15 */
  indices: Uint8Array;
  /** Editable RGBA8888 pixel buffer (length = width * height * 4), index 0 -> transparent */
  rgba: Uint8ClampedArray;
  /** Detected Red/Yellow/Blue anchor points & top-left fill pixels */
  anchors: SpriteAnchorInfo;
  /** Alignment padding bytes immediately following pixel data before next offset */
  trailingAlignmentPadding: Uint8Array;
  /** Unmodified slice from Char_X for lossless preservation */
  rawBytes: Uint8Array;
  warnings: string[];
  observations: SpriteMarkerObservation[];
}

export interface UnknownFieldRecord {
  id: string;
  scope: CategoryKey | 'ARCHIVE';
  fileName: string;
  fieldName: string;
  byteOffset?: number;
  byteLength: number;
  hexPreview: string;
  status: 'unverified_observed' | 'unknown_binary' | 'needs_more_samples';
  reason: string;
}

export interface ParsedFieldRecord {
  id: string;
  scope: CategoryKey | 'ARCHIVE';
  fileName: string;
  summary: string;
  details: string;
}

export interface ParsedCategoryData {
  category: CategoryKey;
  offsetFileName: string | null;
  tblFileName: string | null;
  tblEnFileName: string | null;
  charFileName: string | null;
  rawOffsetBytes: Uint8Array | null;
  rawTblBytes: Uint8Array | null;
  rawTblEnBytes: Uint8Array | null;
  rawCharBytes: Uint8Array | null;
  globalBaseOffset: number | null;
  globalOffsets: number[];
  sprites: DecodedSprite[];
  /** Trailing bytes after the final sprite inside Char_X */
  trailingCharPadding: Uint8Array;
  trailingCharPaddingAllZero: boolean;
  uniqueDimensions: Array<{ width: number; height: number; count: number }>;
  warnings: string[];
}

export interface MyMeetsParseReport {
  archiveName: string;
  characterCodePrefix: string | null;
  totalEntries: number;
  totalDecodedSprites: number;
  /** True when B/M/A/K base offsets match fixed slots 0x0400, 0x3850, 0x5300, 0x7200 */
  fixedSlotBasesVerified: boolean;
  /** Preserved alias for compatibility */
  crossCategoryOffsetsContiguous: boolean;
  /** Verified: Offset tables contain monotonic pointers only, no FG/BG segments */
  offsetContainsFgBgSegments: false;
  /** K Foreground/Background status detected from 8-byte Tbl_K signature */
  kPlacementFromTblK: KLayerPlacement;
  kPlacementReason: string;
  colorFormat: 'BGR565_BE';
  parsedItems: ParsedFieldRecord[];
  unknownItems: UnknownFieldRecord[];
  unrecognizedFiles: Array<{ path: string; byteLength: number }>;
  warnings: string[];
}

export interface ParsedMyMeetsArchive {
  archiveName: string;
  characterCodePrefix: string | null;
  /** Raw unmodified ZIP file bytes preserved for lossless re-encoding */
  rawZipBuffer: ArrayBuffer;
  /** Every file in the ZIP stored as raw Uint8Array (never decoded as text) */
  rawEntries: Record<string, Uint8Array>;
  categories: Record<CategoryKey, ParsedCategoryData>;
  report: MyMeetsParseReport;
}
