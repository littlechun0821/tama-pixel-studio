import {
  ANCHOR_BACK_K_BGR565,
  ANCHOR_EYES_M_BGR565,
  ANCHOR_HEAD_A_BGR565,
  CATEGORY_SLOT_SPECS,
  CHROMA_KEY_BGR565,
  INHERITABLE_GRAY_BGR565,
  decodeBgr565BE,
  encodeBgr565BE,
  type CategoryKey,
  type KLayerPlacement,
} from '../parser/mymeets';
import type { PixelFrame } from '../types/studio';
import {
  countSystemAnchorSlots,
  createStandardBodyMarkers,
  isReservedBodyTopLeftPixel,
} from './bodyMarkers';
import { compositeFrame } from './pixelOps';

export interface DrawingIssue {
  id: string;
  severity: 'error' | 'warning';
  code:
    | 'COLOR_LIMIT_EXCEEDED'
    | 'M_FORBIDDEN_INHERITABLE_GRAY'
    | 'B_UNVERIFIED_MARKER_FORMAT'
    | 'NEAR_SIMILAR_RGB'
    | 'BRIGHT_YELLOW_CAUTION';
  title: string;
  detail: string;
  suggestion: string;
}

export interface SpriteComplianceResult {
  category: CategoryKey;
  hasOpaquePixels: boolean;
  /** Number of distinct user-drawn opaque BGR565 colors (excluding system-reserved B markers) */
  opaqueColorCount: number;
  /** Total colors that will be written to MyMeets file (including transparent & system B markers) */
  totalColorCount: number;
  maxTotalColors: number;
  /** Max opaque colors available for user drawing (for B, excludes auto-injected anchor slots) */
  maxOpaqueColors: number;
  /** Number of system-managed anchor slots on B (0 for M/A/K) */
  systemReservedColorSlots: number;
  usedHexColors: string[];
  /** True when B has verified auto-managed marker config */
  bodyMarkersVerified: boolean;
  hasRedAnchor: boolean;
  hasYellowAnchor: boolean;
  hasBlueAnchor: boolean;
  detectedInheritableGrays: string[];
  similarColorPairs: Array<{ hexA: string; hexB: string; maxChannelDiff: number }>;
  brightYellowHexes: string[];
  issues: DrawingIssue[];
  hasBlockingErrors: boolean;
}

export interface CategoryGuidelineInfo {
  title: string;
  maxColorsText: string;
  bullets: string[];
  commonNotes: string[];
}

export function getCategoryGuidelines(
  category: CategoryKey,
  kPlacement?: KLayerPlacement
): CategoryGuidelineInfo {
  const commonNotes = [
    '避免使用 RGB 數值過於接近的相近色，以免遊戲機台辨識錯誤。',
    '部分高飽和鮮亮黃色在不同版本機台可能顯示異常，建議實機匯入測試。',
  ];

  if (category === 'B') {
    return {
      title: 'B 類｜身體素材規範',
      maxColorsText: '最多 16 色（含系統自動標記）',
      bullets: [
        '左上角 (0~3,0) 固定保留區與紅／黃／藍定位點已由系統自動配置與鎖定，繪圖時不需手動點繪標記色。',
        '畫布可使用最多 12 個角色繪圖色（系統自動保留 1 透明綠＋3 定位點，合計 ≤ 16 色；睡姿 36×30 為 13 繪圖色）。',
        '可使用「可遺傳色票」灰階色（#DEDBC5 / #EFEFDE / #ADAA94）實現基因變色，並用深藍色 #000063 繪製可換色輪廓線。',
      ],
      commonNotes,
    };
  }

  if (category === 'M') {
    return {
      title: 'M 類｜眼睛素材規範',
      maxColorsText: '最多 8 色（含透明色）',
      bullets: [
        '嚴禁使用任何「可遺傳灰階色票」（如 #DEDBC5 / #EFEFDE / #ADAA94）。',
        '眼白與高光建議使用純白色 #FFFFFF，避免被機台誤判為可遺傳灰階。',
      ],
      commonNotes,
    };
  }

  if (category === 'A') {
    return {
      title: 'A 類｜頭部素材規範',
      maxColorsText: '最多 12 色（含透明色）',
      bullets: [
        '繪製頭飾／髮型時可透過右上角 BMAK 預覽確認與身體的對齊位置。',
        '保留透明背景，擦除請使用左側橡皮擦工具。',
      ],
      commonNotes,
    };
  }

  const kPlaceLabel =
    kPlacement === 'foreground'
      ? '目前設定：正面／前景（位於 B 前方）'
      : kPlacement === 'background'
      ? '目前設定：背面／背景（位於 B 後方）'
      : '目前前後景狀態：待確認（可於總覽或 Tbl_K 設定）';

  return {
    title: 'K 類｜配件素材規範',
    maxColorsText: '最多 12 色（含透明色）',
    bullets: [
      `請留意配件的正面（前景）與背面（背景）設定（${kPlaceLabel}）。`,
      'K 類一般無橫躺睡覺素材，繪製時請確認與身體姿勢的遮擋層級。',
    ],
    commonNotes,
  };
}

/**
 * Checks whether the user-drawable artwork area of a frame is completely empty (transparent).
 * For B sprites, ignores the system-reserved top-left 4 pixels (0,0)~(3,0).
 */
export function isFrameEmpty(frame: PixelFrame, category?: CategoryKey): boolean {
  const composed = compositeFrame(frame);
  const skipTopLeft4 = category === 'B' || Boolean(frame.bodyMarkers);
  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      if (skipTopLeft4 && isReservedBodyTopLeftPixel(x, y)) continue;
      if (composed[(y * frame.width + x) * 4 + 3] !== 0) return false;
    }
  }
  return true;
}

/**
 * Analyzes a single sprite frame in real time against Tamagotchi Meets / MyMeets drawing rules.
 * For B category:
 * - System auto-manages top-left (0~3,0) and Red/Yellow/Blue anchor injection on export.
 * - Never counts reserved system marker pixels as extra user drawing colors.
 * - Never asks the user to manually paint Red/Yellow/Blue markers.
 */
export function analyzeSpriteCompliance(
  frame: PixelFrame,
  category: CategoryKey
): SpriteComplianceResult {
  const composed = compositeFrame(frame);
  const spec = CATEGORY_SLOT_SPECS[category];
  const maxTotalColors = spec.maxTotalColors;

  const bodyMarkers =
    category === 'B'
      ? frame.bodyMarkers ?? createStandardBodyMarkers(frame.width, frame.height)
      : null;

  const anchorSlots = bodyMarkers && bodyMarkers.verified ? countSystemAnchorSlots(bodyMarkers) : 0;
  const maxOpaqueColors = maxTotalColors - 1 - anchorSlots;

  const uniqueUserBgr565 = new Map<number, { r: number; g: number; b: number; hex: string }>();
  let hasOpaquePixels = false;
  const detectedGrays = new Set<string>();
  const brightYellows = new Set<string>();

  for (let y = 0; y < frame.height; y++) {
    for (let x = 0; x < frame.width; x++) {
      // Exclude system-reserved top-left 4px strip on B from user color counting & empty checks
      if (category === 'B' && isReservedBodyTopLeftPixel(x, y)) continue;

      const off = (y * frame.width + x) * 4;
      if (composed[off + 3] === 0) continue;
      hasOpaquePixels = true;

      const r = composed[off];
      const g = composed[off + 1];
      const b = composed[off + 2];
      const bgr565 = encodeBgr565BE(r, g, b);
      const safeCode = bgr565 === CHROMA_KEY_BGR565 ? 0x07e1 : bgr565;

      // On B, do not double-count raw anchor primaries if legacy pixels exist
      if (
        category === 'B' &&
        (bgr565 === ANCHOR_HEAD_A_BGR565 ||
          bgr565 === ANCHOR_EYES_M_BGR565 ||
          bgr565 === ANCHOR_BACK_K_BGR565)
      ) {
        continue;
      }

      if (!uniqueUserBgr565.has(safeCode)) {
        const dec = decodeBgr565BE(safeCode);
        uniqueUserBgr565.set(safeCode, dec);
      }

      if (INHERITABLE_GRAY_BGR565.has(bgr565)) {
        detectedGrays.add(decodeBgr565BE(bgr565).hex);
      }

      if (bgr565 !== ANCHOR_EYES_M_BGR565 && r >= 225 && g >= 210 && b <= 70) {
        brightYellows.add(decodeBgr565BE(bgr565).hex);
      }
    }
  }

  const colorList = Array.from(uniqueUserBgr565.values());
  const opaqueColorCount = colorList.length;
  // Total palette entries at export: user opaque colors + system anchor slots (B only) + 1 transparent
  const totalColorCount = opaqueColorCount + anchorSlots + 1;
  const usedHexColors = colorList.map((c) => c.hex);

  // Detect near-similar RGB color pairs
  const similarColorPairs: Array<{ hexA: string; hexB: string; maxChannelDiff: number }> = [];
  for (let i = 0; i < colorList.length; i++) {
    const a = colorList[i];
    for (let j = i + 1; j < colorList.length; j++) {
      const b = colorList[j];
      const maxDiff = Math.max(
        Math.abs(a.r - b.r),
        Math.abs(a.g - b.g),
        Math.abs(a.b - b.b)
      );
      if (maxDiff > 0 && maxDiff <= 14) {
        similarColorPairs.push({ hexA: a.hex, hexB: b.hex, maxChannelDiff: maxDiff });
      }
    }
  }

  const issues: DrawingIssue[] = [];

  // 1. B category unverified non-standard size check (never fabricate unverified marker positions)
  if (category === 'B' && bodyMarkers && !bodyMarkers.verified) {
    issues.push({
      id: 'err-b-unverified-format',
      severity: 'error',
      code: 'B_UNVERIFIED_MARKER_FORMAT',
      title: `無法確認 ${frame.width}×${frame.height} 尺寸的 B 類固定標記格式`,
      detail: '目前僅驗證官方標準 B 類尺寸（44×50、30×36、36×30）的標記格式，系統不會自行猜測非標準尺寸的標記排列。',
      suggestion: '請使用標準 B 類尺寸或匯入 MyMeets 範本 ZIP 以取得已驗證標記格式。',
    });
  }

  // 2. Color limit exceeded (blocking error)
  if (opaqueColorCount > maxOpaqueColors) {
    issues.push({
      id: 'err-color-limit',
      severity: 'error',
      code: 'COLOR_LIMIT_EXCEEDED',
      title: `角色繪圖色數超出 ${category} 類上限（繪圖色 ${opaqueColorCount} / ${maxOpaqueColors}，總計 ${totalColorCount} / ${maxTotalColors} 色）`,
      detail:
        category === 'B'
          ? `B 類總上限 16 色（系統保留 1 透明色與 ${anchorSlots} 個自動標記色，角色可繪製最多 ${maxOpaqueColors} 色）。`
          : `目前畫布使用 ${opaqueColorCount} 個不透明色（含透明色共 ${totalColorCount} 色），超過 ${category} 類最多 ${maxTotalColors} 色的限制。`,
      suggestion: `請減少至少 ${opaqueColorCount - maxOpaqueColors} 種顏色，或將相近色合併後再匯出。`,
    });
  }

  // 3. M category forbidden inheritable gray (blocking error)
  const grayArr = Array.from(detectedGrays);
  if (category === 'M' && grayArr.length > 0) {
    issues.push({
      id: 'err-m-gray',
      severity: 'error',
      code: 'M_FORBIDDEN_INHERITABLE_GRAY',
      title: `M 類眼睛素材使用了禁止的可遺傳灰色（${grayArr.join('、')}）`,
      detail: 'M 類眼睛不可使用可遺傳灰階色票，否則在機台遺傳配對時會造成眼部異常變色。',
      suggestion: '請將眼白與高光改用純白色 #FFFFFF，或替換為其他非灰階色票。',
    });
  }

  // 4. Near-similar RGB colors (warning)
  if (similarColorPairs.length > 0) {
    const preview = similarColorPairs
      .slice(0, 3)
      .map((p) => `${p.hexA} 與 ${p.hexB}（色差 ≤ ${p.maxChannelDiff}）`)
      .join('；');
    issues.push({
      id: 'warn-near-rgb',
      severity: 'warning',
      code: 'NEAR_SIMILAR_RGB',
      title: `偵測到 ${similarColorPairs.length} 組 RGB 過於接近的顏色`,
      detail: `相近色組：${preview}${similarColorPairs.length > 3 ? '…' : ''}。`,
      suggestion: '建議合併為同一色票或拉開明暗對比，避免遊戲轉換與辨識出現異常。',
    });
  }

  // 5. Bright yellow caution (warning)
  const yellowArr = Array.from(brightYellows);
  if (yellowArr.length > 0) {
    issues.push({
      id: 'warn-bright-yellow',
      severity: 'warning',
      code: 'BRIGHT_YELLOW_CAUTION',
      title: `偵測到高飽和鮮亮黃色（${yellowArr.join('、')}）`,
      detail: '部分鮮亮黃色在特定機台版本中可能無法正確辨識或顯示偏色。',
      suggestion: '建議匯入後於實際軟體或機台確認顯示效果，必要時微調飽和度。',
    });
  }

  return {
    category,
    hasOpaquePixels,
    opaqueColorCount,
    totalColorCount,
    maxTotalColors,
    maxOpaqueColors,
    systemReservedColorSlots: anchorSlots,
    usedHexColors,
    bodyMarkersVerified: bodyMarkers ? bodyMarkers.verified : true,
    hasRedAnchor: Boolean(bodyMarkers?.red),
    hasYellowAnchor: Boolean(bodyMarkers?.yellow),
    hasBlueAnchor: Boolean(bodyMarkers?.blue),
    detectedInheritableGrays: grayArr,
    similarColorPairs,
    brightYellowHexes: yellowArr,
    issues,
    hasBlockingErrors: issues.some((i) => i.severity === 'error'),
  };
}
