import {
  applySystemBodyMarkersForExport,
  createStandardBodyMarkers,
} from '../../engine/bodyMarkers';
import { analyzeSpriteCompliance } from '../../engine/drawingRules';
import { compositeFrame } from '../../engine/pixelOps';
import type { PixelFrame, StoredRawArchive, TamaProject } from '../../types/studio';
import { CHROMA_KEY_BGR565, encodeBgr565BE } from './rgb565';
import { CATEGORY_KEYS, CATEGORY_SLOT_SPECS, type CategoryKey } from './types';

export interface MyMeetsExportOptions {
  characterName: string;
  /** String with leading zeros strictly preserved, e.g. "0260" */
  characterId: string;
  /** Folder name inside ZIP, e.g. "Piano Chi260-MyMeets" */
  folderName: string;
}

export interface ExportCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'error';
  message: string;
  details?: string[];
}

export interface PreExportValidationReport {
  canExport: boolean;
  hasWarnings: boolean;
  checks: ExportCheckItem[];
  expectedFiles: string[];
}

export interface EncodedBinaryFile {
  fileName: string;
  fullPath: string;
  category: CategoryKey;
  role: 'Offset' | 'Tbl' | 'Char';
  bytes: Uint8Array;
}

export interface EncodedMyMeetsResult {
  characterName: string;
  characterId: string;
  folderName: string;
  files: EncodedBinaryFile[];
  totalBytes: number;
  categorySummary: Record<
    CategoryKey,
    {
      frameCount: number;
      baseOffset: number;
      charByteLength: number;
      maxSlotByteLength: number;
      tblSource: 'preserved_source' | 'missing_template_empty_fallback';
    }
  >;
  unverifiedFieldsNotice: string[];
}

const OBSERVED_HEADER_EXTRA: [number, number, number] = [0x00, 0x01, 0xff];

const FILE_SLOT_INDEX: Record<`${'Offset' | 'Tbl' | 'Char'}_${CategoryKey}`, string> = {
  Offset_B: '01',
  Offset_M: '02',
  Offset_A: '03',
  Offset_K: '04',
  Tbl_B: '05',
  Tbl_M: '06',
  Tbl_A: '07',
  Tbl_K: '08',
  Char_B: '09',
  Char_M: '10',
  Char_A: '11',
  Char_K: '12',
};

export function normalizeCharacterId(raw: string): string {
  const digits = raw.replace(/\D+/g, '');
  if (!digits) return '0260';
  return digits.padStart(4, '0');
}

export function suggestFolderName(characterName: string, characterId: string): string {
  const cleanName = characterName.trim() || 'CustomTama';
  const shortId = characterId.replace(/^0+/, '') || characterId;
  return `${cleanName}${shortId}-MyMeets`;
}

export function buildMyMeetsFileName(
  role: 'Offset' | 'Tbl' | 'Char',
  category: CategoryKey,
  characterId: string
): string {
  const slot = FILE_SLOT_INDEX[`${role}_${category}`];
  return `${slot}c${characterId}_${role}_${category}.txt`;
}

function findStoredEntryBytes(
  storedArchive: StoredRawArchive | null,
  role: 'Offset' | 'Tbl' | 'Char',
  category: CategoryKey
): Uint8Array | null {
  if (!storedArchive) return null;
  const pattern = new RegExp(`(?:^|/)(?:\\d+[a-zA-Z]\\d+_)?${role}_${category}\\.txt$`, 'i');
  for (const [path, bytes] of Object.entries(storedArchive.rawEntries)) {
    if (pattern.test(path)) {
      return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    }
  }
  return null;
}

function getStoredCategoryBaseOffset(
  storedArchive: StoredRawArchive | null,
  category: CategoryKey
): number {
  const off = findStoredEntryBytes(storedArchive, 'Offset', category);
  if (off && off.length >= 4) {
    const view = new DataView(off.buffer, off.byteOffset, off.byteLength);
    return view.getUint32(0, true);
  }
  return CATEGORY_SLOT_SPECS[category].fixedBaseOffset;
}

/**
 * Encodes a single PixelFrame into the verified MyMeets 4bpp BGR565 sprite binary block:
 * - 6-byte header: [width, height, colorCount, b3, b4, b5]
 * - palette: colorCount * 2 bytes (Big-Endian BGR565; index 0 = 0x07E0 chroma green)
 * - pixel data: ceil(width * height / 2) bytes (4bpp LSB-first)
 * - 4-byte alignment zero padding (0 or 2 bytes)
 */
export function encodeSpriteBlock(
  frame: PixelFrame,
  category?: CategoryKey
): {
  bytes: Uint8Array;
  colorCount: number;
  usedBgr565Palette: number[];
} {
  const { width, height } = frame;
  if (width <= 0 || width > 255 || height <= 0 || height > 255) {
    throw new Error(`素材「${frame.name}」尺寸 ${width}×${height} 超出 uint8 上限 (1~255)`);
  }

  let composed = compositeFrame(frame);
  if (category === 'B') {
    const markers = frame.bodyMarkers ?? createStandardBodyMarkers(width, height);
    if (!markers.verified) {
      throw new Error(
        `B 類素材「${frame.name}」尺寸 ${width}×${height} 無法確認固定標記格式，已中止編碼（不猜測未驗證格式）`
      );
    }
    composed = applySystemBodyMarkersForExport(composed, width, height, markers);
  }
  const totalPixels = width * height;

  const pixelBgr565 = new Int32Array(totalPixels);
  const usedColorSet = new Set<number>();

  for (let p = 0; p < totalPixels; p++) {
    const off = p * 4;
    if (composed[off + 3] === 0) {
      pixelBgr565[p] = -1;
      continue;
    }
    const bgr565 = encodeBgr565BE(composed[off], composed[off + 1], composed[off + 2]);
    // Avoid colliding an opaque pixel with chroma-key green 0x07E0
    const safeBgr565 = bgr565 === CHROMA_KEY_BGR565 ? 0x07e1 : bgr565;
    pixelBgr565[p] = safeBgr565;
    usedColorSet.add(safeBgr565);
  }

  const palette: number[] = [CHROMA_KEY_BGR565];
  const colorToIndex = new Map<number, number>();

  if (frame.sourceMeta?.originalPalette) {
    for (const orig of frame.sourceMeta.originalPalette) {
      if (orig.index === 0) continue;
      if (usedColorSet.has(orig.rawUint16BE) && !colorToIndex.has(orig.rawUint16BE)) {
        colorToIndex.set(orig.rawUint16BE, palette.length);
        palette.push(orig.rawUint16BE);
      }
    }
  }

  for (let p = 0; p < totalPixels; p++) {
    const val = pixelBgr565[p];
    if (val < 0 || colorToIndex.has(val)) continue;
    colorToIndex.set(val, palette.length);
    palette.push(val);
  }

  const maxAllowed = category ? CATEGORY_SLOT_SPECS[category].maxTotalColors : 16;
  if (palette.length > maxAllowed) {
    throw new Error(
      `素材「${frame.name}」共 ${palette.length} 色（含透明色），超過 ${
        category ?? '4bpp'
      } 類上限 ${maxAllowed} 色`
    );
  }

  const pixelByteLen = Math.ceil(totalPixels / 2);
  const rawLen = 6 + palette.length * 2 + pixelByteLen;
  const alignedLen = Math.ceil(rawLen / 4) * 4;
  const out = new Uint8Array(alignedLen);

  const unknownBytes = frame.sourceMeta?.headerUnknownBytes ?? OBSERVED_HEADER_EXTRA;
  out[0] = width & 0xff;
  out[1] = height & 0xff;
  out[2] = palette.length & 0xff;
  out[3] = unknownBytes[0] & 0xff;
  out[4] = unknownBytes[1] & 0xff;
  out[5] = unknownBytes[2] & 0xff;

  for (let i = 0; i < palette.length; i++) {
    const v = palette[i];
    out[6 + i * 2] = (v >> 8) & 0xff;
    out[6 + i * 2 + 1] = v & 0xff;
  }

  const pixStart = 6 + palette.length * 2;
  for (let p = 0; p < totalPixels; p++) {
    const val = pixelBgr565[p];
    const idx = val < 0 ? 0 : colorToIndex.get(val) ?? 0;
    const bytePos = pixStart + (p >> 1);
    if ((p & 1) === 0) {
      out[bytePos] |= idx & 0x0f;
    } else {
      out[bytePos] |= (idx & 0x0f) << 4;
    }
  }

  return { bytes: out, colorCount: palette.length, usedBgr565Palette: palette };
}

function encodeUint32LEArray(values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < values.length; i++) {
    view.setUint32(i * 4, values[i] >>> 0, true);
  }
  return bytes;
}

/**
 * Runs all 9 pre-export automated checks required before generating a MyMeets ZIP,
 * enforcing per-category color limits (B<=16, M<=8, A<=12, K<=12) and fixed slot caps.
 */
export function runPreExportChecks(
  project: TamaProject,
  storedArchive: StoredRawArchive | null,
  options: MyMeetsExportOptions
): PreExportValidationReport {
  const checks: ExportCheckItem[] = [];
  const charId = options.characterId.trim();
  const folderName = options.folderName.trim().replace(/^\/+|\/+$/g, '');

  // 1. Required B/M/A/K data
  const emptyCats = CATEGORY_KEYS.filter((c) => (project.workspaces[c]?.frames.length ?? 0) === 0);
  checks.push({
    id: 'check-bmak-present',
    label: '1. B / M / A / K 必要資源檢查',
    status: emptyCats.length === 0 ? 'pass' : 'error',
    message:
      emptyCats.length === 0
        ? `四分類均具備獨立素材（B:${project.workspaces.B.frames.length}, M:${project.workspaces.M.frames.length}, A:${project.workspaces.A.frames.length}, K:${project.workspaces.K.frames.length}）`
        : `缺少分類素材：${emptyCats.join(', ')}`,
  });

  // 2. Sprite count completeness vs Meets standard (B:14, M:19, A:11, K:7)
  const countDiffs: string[] = [];
  for (const cat of CATEGORY_KEYS) {
    const spec = CATEGORY_SLOT_SPECS[cat];
    const curCount = project.workspaces[cat].frames.length;
    if (curCount !== spec.expectedSpriteCount) {
      countDiffs.push(`${cat} 目前 ${curCount} 張（Meets 標準為 ${spec.expectedSpriteCount} 張）`);
    }
  }
  checks.push({
    id: 'check-frames-complete',
    label: '2. 各分類獨立素材數量檢查（B:14 / M:19 / A:11 / K:7）',
    status: countDiffs.length === 0 ? 'pass' : 'warn',
    message:
      countDiffs.length === 0
        ? '四分類素材數均符合 Tamagotchi Meets / ON 標準配置（14 / 19 / 11 / 7）'
        : '部分分類素材數量與 Meets 標準不同，可能導致機台缺圖或位移錯位',
    details: countDiffs,
  });

  // 3. Image dimensions check
  const dimErrors: string[] = [];
  const dimWarns: string[] = [];
  for (const cat of CATEGORY_KEYS) {
    project.workspaces[cat].frames.forEach((f, idx) => {
      if (f.width <= 0 || f.width > 255 || f.height <= 0 || f.height > 255) {
        dimErrors.push(`${cat}[${idx}]：尺寸 ${f.width}×${f.height} 超出 1~255`);
      } else if ((f.width * f.height) % 2 !== 0) {
        dimWarns.push(`${cat}[${idx}]：總像素數 ${f.width * f.height} 為奇數`);
      }
    });
  }
  checks.push({
    id: 'check-dimensions',
    label: '3. 圖片尺寸格式檢查',
    status: dimErrors.length > 0 ? 'error' : dimWarns.length > 0 ? 'warn' : 'pass',
    message:
      dimErrors.length > 0
        ? `發現 ${dimErrors.length} 個無效尺寸素材`
        : dimWarns.length > 0
        ? `尺寸有效，但有 ${dimWarns.length} 張為奇數像素數`
        : '全部素材尺寸皆符合 uint8 與 4bpp 格式限制',
    details: [...dimErrors, ...dimWarns],
  });

  // 4. Per-category BGR565 color limits + M forbidden gray + B required anchors + near-RGB warnings
  const colorErrors: string[] = [];
  const ruleBlockErrors: string[] = [];
  const ruleWarns: string[] = [];
  for (const cat of CATEGORY_KEYS) {
    project.workspaces[cat].frames.forEach((f, idx) => {
      const comp = analyzeSpriteCompliance(f, cat);
      for (const issue of comp.issues) {
        const tag = `${cat}[${idx}]（${f.name}）：${issue.title}`;
        if (issue.code === 'COLOR_LIMIT_EXCEEDED') {
          colorErrors.push(tag);
        } else if (issue.severity === 'error') {
          ruleBlockErrors.push(tag);
        } else {
          ruleWarns.push(tag);
        }
      }
    });
  }
  checks.push({
    id: 'check-colors',
    label: '4. 分類繪圖規範與色彩上限檢查（B≤16 / M≤8 / A≤12 / K≤12）',
    status:
      colorErrors.length > 0 || ruleBlockErrors.length > 0
        ? 'error'
        : ruleWarns.length > 0
        ? 'warn'
        : 'pass',
    message:
      colorErrors.length > 0 || ruleBlockErrors.length > 0
        ? `發現 ${colorErrors.length + ruleBlockErrors.length} 項必要繪圖規範錯誤（超色／M 類禁用灰階／B 類缺定位點），已阻止匯出`
        : ruleWarns.length > 0
        ? `色彩上限與必要規則皆通過，另有 ${ruleWarns.length} 項相近色或鮮亮黃色提醒`
        : '所有素材皆符合各分類調色盤上限、定位點與 M 類禁灰規則',
    details: [...colorErrors, ...ruleBlockErrors, ...ruleWarns.slice(0, 6)],
  });

  // 5 & 7. Trial encode Char & Offset against fixed slot limits
  let trialError: string | null = null;
  const slotWarns: string[] = [];
  if (dimErrors.length === 0 && colorErrors.length === 0 && emptyCats.length === 0) {
    try {
      const encoded = encodeMyMeetsArchive(project, storedArchive, {
        ...options,
        characterId: charId || '0260',
        folderName: folderName || 'CustomTama-MyMeets',
      });
      for (const cat of CATEGORY_KEYS) {
        const sum = encoded.categorySummary[cat];
        if (sum.charByteLength > sum.maxSlotByteLength) {
          slotWarns.push(
            `Char_${cat} 為 ${sum.charByteLength} bytes，超出固定槽位上限 ${sum.maxSlotByteLength} bytes`
          );
        }
      }
    } catch (err) {
      trialError = err instanceof Error ? err.message : String(err);
    }
  }

  checks.push({
    id: 'check-offsets',
    label: '5. Offset 固定槽位與位移表檢查（0x0400 / 0x3850 / 0x5300 / 0x7200）',
    status: trialError ? 'error' : slotWarns.length > 0 ? 'warn' : 'pass',
    message: trialError
      ? `位移表試算失敗：${trialError}`
      : slotWarns.length > 0
      ? '位移表已產生，但有分類超出固定記憶體槽位容量'
      : 'B(0x0400)、M(0x3850)、A(0x5300)、K(0x7200) 固定槽位位移全數正常',
    details: slotWarns,
  });

  // 6. Tbl preservation check
  const missingTbls = CATEGORY_KEYS.filter((c) => !findStoredEntryBytes(storedArchive, 'Tbl', c));
  checks.push({
    id: 'check-tbl',
    label: '6. Tbl 中繼資料表（含 K 前後景設定）檢查',
    status: 'warn',
    message:
      missingTbls.length === 0
        ? '已原樣沿用匯入 ZIP 的 Tbl_B/M/A/K 二進位資料（保留原檔基因與 K 前後景屬性，未自行猜測改寫未知欄位）'
        : `目前無原始範本 Tbl 檔案（缺少：${missingTbls.join(', ')}），將輸出 0-byte 佔位檔；強烈建議先匯入基底 ZIP 或套用社群範本`,
  });

  // 7. Char binary check
  checks.push({
    id: 'check-char',
    label: '7. Char 精靈 BGR565 + 4bpp 二進位資料檢查',
    status: trialError ? 'error' : slotWarns.length > 0 ? 'warn' : 'pass',
    message: trialError
      ? `Char 編碼失敗：${trialError}`
      : slotWarns.length > 0
      ? 'Char 編碼完成，但部分分類超出常見固定槽位大小'
      : '四分類 Char 以 Big-Endian BGR565 與 4bpp LSB-first 編碼完成',
    details: slotWarns,
  });

  // 8. Naming check
  const idValid = /^\d{4}$/.test(charId);
  const folderValid =
    folderName.length > 0 && !/[\\:*?"<>|]/.test(folderName) && !folderName.includes('/');
  const namingErrors: string[] = [];
  if (!idValid) namingErrors.push('人物 ID 須為 4 位數字（含前導零，例如 0260）');
  if (!folderValid) namingErrors.push('匯出資料夾名稱不可空白，且不可包含 / \\ : * ? " < > |');

  checks.push({
    id: 'check-naming',
    label: '8. 人物 ID（前導零）與檔案命名規則檢查',
    status: namingErrors.length === 0 ? 'pass' : 'error',
    message:
      namingErrors.length === 0
        ? `資料夾「${folderName}/」與 12 個 01c${charId}_* ~ 12c${charId}_* 檔案命名正確`
        : namingErrors.join('；'),
  });

  // 9. Overall validity summary
  const errorChecks = checks.filter((c) => c.status === 'error');
  const warnChecks = checks.filter((c) => c.status === 'warn');
  checks.push({
    id: 'check-overall',
    label: '9. 缺失與無效資料總檢',
    status: errorChecks.length > 0 ? 'error' : warnChecks.length > 0 ? 'warn' : 'pass',
    message:
      errorChecks.length > 0
        ? `尚有 ${errorChecks.length} 項必要錯誤須修正後才能匯出`
        : warnChecks.length > 0
        ? `所有必要結構檢查通過，另有 ${warnChecks.length} 項提醒供實機測試參考`
        : '全部 9 項檢查通過，可安全產生 12 個二進位檔案',
  });

  const safeId = idValid ? charId : normalizeCharacterId(charId);
  const expectedFiles: string[] = [
    ...CATEGORY_KEYS.map((c) => buildMyMeetsFileName('Offset', c, safeId)),
    ...CATEGORY_KEYS.map((c) => buildMyMeetsFileName('Tbl', c, safeId)),
    ...CATEGORY_KEYS.map((c) => buildMyMeetsFileName('Char', c, safeId)),
  ];

  return {
    canExport: errorChecks.length === 0,
    hasWarnings: warnChecks.length > 0,
    checks,
    expectedFiles,
  };
}

/**
 * Encodes a TamaProject into the 12 raw binary Uint8Array files required by MyMeets.
 * Uses verified fixed memory slot bases (B=0x0400, M=0x3850, A=0x5300, K=0x7200) and Big-Endian BGR565.
 */
export function encodeMyMeetsArchive(
  project: TamaProject,
  storedArchive: StoredRawArchive | null,
  options: MyMeetsExportOptions
): EncodedMyMeetsResult {
  const characterName = options.characterName.trim() || project.name || 'CustomTama';
  const characterId = options.characterId.trim();
  const folderName = options.folderName.trim().replace(/^\/+|\/+$/g, '');

  if (!/^\d{4}$/.test(characterId)) {
    throw new Error(`人物 ID「${characterId}」必須為 4 位數字（保留前導零，例如 0260）`);
  }
  if (!folderName) {
    throw new Error('匯出資料夾名稱不可為空');
  }

  const offsetFiles: EncodedBinaryFile[] = [];
  const tblFiles: EncodedBinaryFile[] = [];
  const charFiles: EncodedBinaryFile[] = [];
  const categorySummary = {} as EncodedMyMeetsResult['categorySummary'];

  for (const cat of CATEGORY_KEYS) {
    const frames = project.workspaces[cat].frames;
    if (frames.length === 0) {
      throw new Error(`分類 ${cat} 沒有任何素材，無法編碼`);
    }

    const baseOffset = getStoredCategoryBaseOffset(storedArchive, cat);
    const slotSpec = CATEGORY_SLOT_SPECS[cat];

    const encodedBlocks: Uint8Array[] = [];
    const globalOffsets: number[] = [];
    let relCursor = 0;

    for (const frame of frames) {
      const { bytes } = encodeSpriteBlock(frame, cat);
      globalOffsets.push(baseOffset + relCursor);
      encodedBlocks.push(bytes);
      relCursor += bytes.length;
    }

    // Preserve original Char_X file length via zero padding if encoded payload fits (lossless round-trip)
    const origChar = findStoredEntryBytes(storedArchive, 'Char', cat);
    const targetCharLen =
      origChar && relCursor <= origChar.length
        ? origChar.length
        : Math.ceil(relCursor / 4) * 4;

    const charBytes = new Uint8Array(targetCharLen);
    let writePos = 0;
    for (const block of encodedBlocks) {
      charBytes.set(block, writePos);
      writePos += block.length;
    }

    const offsetBytes = encodeUint32LEArray(globalOffsets);
    const origTbl = findStoredEntryBytes(storedArchive, 'Tbl', cat);
    const tblBytes = origTbl ? new Uint8Array(origTbl) : new Uint8Array(0);

    const offName = buildMyMeetsFileName('Offset', cat, characterId);
    const tblName = buildMyMeetsFileName('Tbl', cat, characterId);
    const chrName = buildMyMeetsFileName('Char', cat, characterId);

    offsetFiles.push({
      fileName: offName,
      fullPath: `${folderName}/${offName}`,
      category: cat,
      role: 'Offset',
      bytes: offsetBytes,
    });
    tblFiles.push({
      fileName: tblName,
      fullPath: `${folderName}/${tblName}`,
      category: cat,
      role: 'Tbl',
      bytes: tblBytes,
    });
    charFiles.push({
      fileName: chrName,
      fullPath: `${folderName}/${chrName}`,
      category: cat,
      role: 'Char',
      bytes: charBytes,
    });

    categorySummary[cat] = {
      frameCount: frames.length,
      baseOffset,
      charByteLength: charBytes.length,
      maxSlotByteLength: slotSpec.maxCharByteLength,
      tblSource: origTbl ? 'preserved_source' : 'missing_template_empty_fallback',
    };
  }

  const files = [...offsetFiles, ...tblFiles, ...charFiles];
  const totalBytes = files.reduce((sum, f) => sum + f.bytes.length, 0);

  return {
    characterName,
    characterId,
    folderName,
    files,
    totalBytes,
    categorySummary,
    unverifiedFieldsNotice: [
      'Tbl_B / Tbl_M / Tbl_A / Tbl_K：原樣保留匯入二進位資料（Tbl_K 保留原檔前後景特徵，其餘未知位元組未自行猜測改寫）。',
      '精靈標頭 Byte[3..5]：沿用原檔值（樣本固定 00 01 FF），確切旗標意義待官方規格確認。',
      '色彩格式已依社群 Hex Mate 1.2 與官方 BMP 驗證為 Big-Endian BGR565（紅 0x001F / 黃 0x07FF / 藍 0xF800 定位點原樣保留）。',
    ],
  };
}
