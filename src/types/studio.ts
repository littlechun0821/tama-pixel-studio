import type { BodyMarkerConfig } from '../engine/bodyMarkers';
import type { CompositeMappingState } from '../engine/compositeMapping';
import type {
  Bgr565Color,
  CategoryKey,
  KLayerPlacement,
  MyMeetsParseReport,
} from '../parser/mymeets';

export type DrawingTool = 'pencil' | 'eraser' | 'fill' | 'eyedropper' | 'select' | 'pan';

export interface RgbaTuple {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface PixelLayer {
  id: string;
  name: string;
  visible: boolean;
  opacity: number;
  /** Integer pixel RGBA buffer (length = width * height * 4) */
  pixels: Uint8ClampedArray;
}

export interface FrameSourceMeta {
  globalOffset: number;
  relativeOffset: number;
  headerUnknownBytes: [number, number, number];
  originalPalette: Bgr565Color[];
  trailingAlignmentPadding: Uint8Array;
}

export interface PixelFrame {
  id: string;
  name: string;
  /** UI-only pose label displayed alongside frame number (e.g. "站立", "走路 1"). Never written to exported ZIP. */
  poseName?: string;
  width: number;
  height: number;
  layers: PixelLayer[];
  activeLayerId: string;
  /** System-managed B-category marker configuration (auto-protected top-left 4px + auto-injected R/Y/B anchors) */
  bodyMarkers?: BodyMarkerConfig;
  sourceMeta?: FrameSourceMeta;
}

export interface WorkspaceViewState {
  zoom: number;
  panX: number;
  panY: number;
}

export interface CategoryWorkspace {
  category: CategoryKey;
  /** Independent sprites[] array for this category (each category may have different counts & sizes) */
  frames: PixelFrame[];
  activeFrameIndex: number;
  palette: string[];
  viewState: WorkspaceViewState;
  onionSkin: boolean;
  fps: number;
}

export interface StoredRawArchive {
  projectId: string;
  archiveName: string;
  characterCodePrefix: string | null;
  importedAt: number;
  rawZipBuffer: ArrayBuffer;
  rawEntries: Record<string, Uint8Array>;
  report: MyMeetsParseReport;
}

export interface TamaProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeCategory: CategoryKey;
  workspaces: Record<CategoryKey, CategoryWorkspace>;
  /** Independent Composite Mapping states (replaces fixed B#i+M#i+A#i+K#i assumption) */
  compositeMappings?: CompositeMappingState[];
  /** K foreground/background detected from Tbl_K (or user adjusted) */
  kPlacement?: KLayerPlacement;
  /** Marks projects decoded with verified Big-Endian BGR565 so legacy RGB565 IndexedDB projects auto-migrate */
  colorFormatVersion?: 'BGR565_BE';
  /** Shared custom general drawing swatches (strictly separated from fixed special swatches) */
  generalPalette?: string[];
  hasSourceArchive: boolean;
  sourceArchiveName?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  activeCategory: CategoryKey;
  hasSourceArchive: boolean;
  sourceArchiveName?: string;
  frameCounts: Record<CategoryKey, number>;
}

export interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingSelection {
  rect: SelectionRect;
  pixels: Uint8ClampedArray;
  originRect: SelectionRect;
}

export interface PointerTelemetry {
  pointerType: string;
  pixelX: number | null;
  pixelY: number | null;
  pressure: number | null;
  activeTouches: number;
}

export interface CategoryMeta {
  key: CategoryKey;
  title: string;
  observedRole: string;
  accentColor: string;
  defaultWidth: number;
  defaultHeight: number;
  maxTotalColors: number;
}

/**
 * Category metadata grounded in verified Pianitchi c0260, Usagi c0233, and Hex Mate 1.2 docs.
 */
export const CATEGORY_META: Record<CategoryKey, CategoryMeta> = {
  B: {
    key: 'B',
    title: 'B 本體',
    observedRole: '主體姿勢（標準 14 張：44×50×9 / 30×36×4 / 36×30×1，上限 16 色）',
    accentColor: '#ff8fb1',
    defaultWidth: 44,
    defaultHeight: 50,
    maxTotalColors: 16,
  },
  M: {
    key: 'M',
    title: 'M 眼睛',
    observedRole: '獨立眼部表情（標準 19 張：44×16×15 / 30×10×3 / 10×30×1，上限 8 色）',
    accentColor: '#6ec5ff',
    defaultWidth: 44,
    defaultHeight: 16,
    maxTotalColors: 8,
  },
  A: {
    key: 'A',
    title: 'A 頭飾',
    observedRole: '獨立頭飾／髮型（標準 11 張：44×38×7 / 30×26×3 / 26×30×1，上限 12 色）',
    accentColor: '#98e6be',
    defaultWidth: 44,
    defaultHeight: 38,
    maxTotalColors: 12,
  },
  K: {
    key: 'K',
    title: 'K 配件',
    observedRole: '前後景配件（標準 7 張：44×26×4 / 30×18×3，上限 12 色；前後景由 Tbl_K 決定）',
    accentColor: '#ffd27d',
    defaultWidth: 44,
    defaultHeight: 26,
    maxTotalColors: 12,
  },
};
