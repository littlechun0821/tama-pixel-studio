import JSZip from 'jszip';
import { bytesToHexPreview } from './rgb565';
import { decodeSpriteBlock } from './spriteDecoder';
import {
  CATEGORY_KEYS,
  CATEGORY_SLOT_SPECS,
  type CategoryKey,
  type DecodedSprite,
  type KLayerPlacement,
  type MyMeetsParseReport,
  type ParsedCategoryData,
  type ParsedFieldRecord,
  type ParsedMyMeetsArchive,
  type UnknownFieldRecord,
} from './types';

type FileRole = 'Offset' | 'Tbl' | 'TblEn' | 'Char';

interface MatchedFile {
  path: string;
  baseName: string;
  role: FileRole;
  category: CategoryKey;
  codePrefix: string | null;
  bytes: Uint8Array;
}

const FILE_PATTERN = /^(?:(\d+[a-zA-Z]\d+)_)?(Offset|Tbl|Char)_([BMAK])(_en)?\.txt$/i;

/**
 * Verified 8-byte Tbl_K signatures from Hex Mate 1.2 official templates:
 * - 08c0xxx_TBL_K.txt.(back)  -> 00 00 CD 00 03 03 00 00 (K renders BEHIND B)
 * - 08c0xxx_Tbl_K.txt.(front) -> 11 00 21 00 00 03 01 00 (K renders IN FRONT of B)
 */
export const TBL_K_BACK_SIGNATURE = [0x00, 0x00, 0xcd, 0x00, 0x03, 0x03, 0x00, 0x00] as const;
export const TBL_K_FRONT_SIGNATURE = [0x11, 0x00, 0x21, 0x00, 0x00, 0x03, 0x01, 0x00] as const;

function bytesEqual(a: Uint8Array, expected: readonly number[]): boolean {
  if (a.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (a[i] !== expected[i]) return false;
  }
  return true;
}

export function detectKPlacementFromTblK(tblKBytes: Uint8Array | null): {
  placement: KLayerPlacement;
  reason: string;
} {
  if (!tblKBytes || tblKBytes.length === 0) {
    return {
      placement: 'unknown',
      reason: '未找到 Tbl_K.txt，無法判斷 K 類前後景屬性（不自行猜測）。',
    };
  }
  if (bytesEqual(tblKBytes, TBL_K_BACK_SIGNATURE)) {
    return {
      placement: 'background',
      reason:
        'Tbl_K 完整吻合社群範本 08c0xxx_TBL_K.(back)（00 00 CD 00 03 03 00 00）→ K 預設為背景層（位於 B 本體後方）。',
    };
  }
  if (bytesEqual(tblKBytes, TBL_K_FRONT_SIGNATURE)) {
    return {
      placement: 'foreground',
      reason:
        'Tbl_K 完整吻合社群範本 08c0xxx_Tbl_K.(front)（11 00 21 00 00 03 01 00）→ K 預設為前景層（位於 B 本體前方）。',
    };
  }
  return {
    placement: 'unknown',
    reason: `Tbl_K（${bytesToHexPreview(
      tblKBytes,
      8
    )}）與已知 (back)/(front) 範本特徵不完全相同，單一位元語意尚未確認，不自行推測前後景。`,
  };
}

function baseNameOf(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

function parseUint32LEArray(bytes: Uint8Array): number[] {
  const count = Math.floor(bytes.length / 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    result.push(view.getUint32(i * 4, true));
  }
  return result;
}

function summarizeDimensions(
  sprites: DecodedSprite[]
): Array<{ width: number; height: number; count: number }> {
  const counts = new Map<string, { width: number; height: number; count: number }>();
  for (const s of sprites) {
    const key = `${s.header.width}x${s.header.height}`;
    const existing = counts.get(key);
    if (existing) {
      existing.count++;
    } else {
      counts.set(key, { width: s.header.width, height: s.header.height, count: 1 });
    }
  }
  return Array.from(counts.values());
}

/**
 * Parses a MyMeets character resource ZIP directly from raw binary bytes.
 * Never reads `.txt` entries as UTF-8 text; every entry is preserved as Uint8Array.
 */
export async function parseMyMeetsZip(
  zipBuffer: ArrayBuffer,
  archiveName = 'character.zip'
): Promise<ParsedMyMeetsArchive> {
  const preservedBuffer = zipBuffer.slice(0);
  const zip = await JSZip.loadAsync(preservedBuffer);

  const rawEntries: Record<string, Uint8Array> = {};
  const matched: Record<CategoryKey, Partial<Record<FileRole, MatchedFile>>> = {
    B: {},
    M: {},
    A: {},
    K: {},
  };
  const unrecognizedFiles: Array<{ path: string; byteLength: number }> = [];
  const detectedPrefixes = new Set<string>();

  const entryPaths = Object.keys(zip.files).sort();
  for (const path of entryPaths) {
    const entry = zip.files[path];
    if (entry.dir) continue;

    const bytes = await entry.async('uint8array');
    rawEntries[path] = bytes;

    const baseName = baseNameOf(path);
    const match = FILE_PATTERN.exec(baseName);
    if (!match) {
      unrecognizedFiles.push({ path, byteLength: bytes.length });
      continue;
    }

    const codePrefix = match[1] ? match[1] : null;
    const roleRaw = match[2].toLowerCase();
    const isEnSuffix = Boolean(match[4]);
    const role: FileRole =
      roleRaw === 'offset'
        ? 'Offset'
        : roleRaw === 'char'
        ? 'Char'
        : isEnSuffix
        ? 'TblEn'
        : 'Tbl';
    const category = match[3].toUpperCase() as CategoryKey;

    if (codePrefix) {
      const idMatch = /[a-zA-Z]\d+/.exec(codePrefix);
      detectedPrefixes.add(idMatch ? idMatch[0] : codePrefix);
    }

    matched[category][role] = {
      path,
      baseName,
      role,
      category,
      codePrefix,
      bytes,
    };
  }

  const parsedItems: ParsedFieldRecord[] = [];
  const unknownItems: UnknownFieldRecord[] = [];
  const warnings: string[] = [];

  const categories = {} as Record<CategoryKey, ParsedCategoryData>;

  for (const category of CATEGORY_KEYS) {
    const offsetFile = matched[category].Offset ?? null;
    const tblFile = matched[category].Tbl ?? null;
    const tblEnFile = matched[category].TblEn ?? null;
    const charFile = matched[category].Char ?? null;
    const catWarnings: string[] = [];

    if (!offsetFile) catWarnings.push(`缺少 Offset_${category} 檔案`);
    if (!tblFile) catWarnings.push(`缺少 Tbl_${category} 檔案`);
    if (!charFile) catWarnings.push(`缺少 Char_${category} 檔案`);

    const globalOffsets = offsetFile ? parseUint32LEArray(offsetFile.bytes) : [];
    if (offsetFile && offsetFile.bytes.length % 4 !== 0) {
      catWarnings.push(
        `${offsetFile.baseName} 長度 ${offsetFile.bytes.length} 非 4 的倍數，末尾餘數未解析`
      );
    }

    const globalBaseOffset = globalOffsets.length > 0 ? globalOffsets[0] : null;
    const sprites: DecodedSprite[] = [];
    let trailingCharPadding = new Uint8Array(0);
    let trailingCharPaddingAllZero = true;

    if (charFile && globalBaseOffset !== null && globalOffsets.length > 0) {
      const charBytes = charFile.bytes;

      for (let i = 0; i < globalOffsets.length; i++) {
        const rel = globalOffsets[i] - globalBaseOffset;
        const nextRel =
          i < globalOffsets.length - 1
            ? globalOffsets[i + 1] - globalBaseOffset
            : charBytes.length;

        if (rel < 0 || rel >= charBytes.length || nextRel < rel) {
          catWarnings.push(
            `${category}[${i}] 位移異常 (global=0x${globalOffsets[i].toString(16)}, rel=${rel})`
          );
          continue;
        }

        let blockLength = nextRel - rel;
        if (i === globalOffsets.length - 1 && rel + 6 <= charBytes.length) {
          const w = charBytes[rel];
          const h = charBytes[rel + 1];
          const nCol = charBytes[rel + 2];
          const rawSpriteLen = 6 + nCol * 2 + Math.ceil((w * h) / 2);
          const alignedLen = Math.ceil(rawSpriteLen / 4) * 4;
          if (rel + alignedLen <= charBytes.length) {
            blockLength = alignedLen;
            trailingCharPadding = charBytes.slice(rel + alignedLen);
            trailingCharPaddingAllZero = trailingCharPadding.every((b) => b === 0);
          }
        }

        try {
          const sprite = decodeSpriteBlock({
            category,
            frameIndex: i,
            charBytes,
            relativeOffset: rel,
            blockLength,
            globalOffset: globalOffsets[i],
          });
          sprites.push(sprite);
          if (sprite.warnings.length > 0) {
            catWarnings.push(...sprite.warnings.map((w) => `${category}[${i}]: ${w}`));
          }
        } catch (err) {
          catWarnings.push(err instanceof Error ? err.message : String(err));
        }
      }
    }

    const uniqueDimensions = summarizeDimensions(sprites);
    const slotSpec = CATEGORY_SLOT_SPECS[category];

    // Record successfully parsed Offset
    if (offsetFile && globalBaseOffset !== null) {
      const matchesFixed = globalBaseOffset === slotSpec.fixedBaseOffset;
      parsedItems.push({
        id: `parsed-offset-${category}`,
        scope: category,
        fileName: offsetFile.baseName,
        summary: `uint32 LE 獨立素材位移表：共 ${globalOffsets.length} 張素材（不含前景／背景分段旗標）`,
        details: `起始位址 0x${globalBaseOffset
          .toString(16)
          .toUpperCase()
          .padStart(4, '0')}${
          matchesFixed ? '（吻合固定槽位）' : `（與常見槽位 0x${slotSpec.fixedBaseOffset.toString(16).toUpperCase()} 不同）`
        }，大小 ${offsetFile.bytes.length} bytes`,
      });
    }

    // Record successfully parsed Char sprites
    if (charFile && sprites.length > 0) {
      const dimText = uniqueDimensions
        .map((d) => `${d.width}×${d.height} (${d.count} 張)`)
        .join('、');
      parsedItems.push({
        id: `parsed-char-${category}`,
        scope: category,
        fileName: charFile.baseName,
        summary: `已解碼 ${sprites.length} 張 4bpp 索引像素圖（Big-Endian BGR565 調色盤，index 0 = 0x07E0 透明，上限 ${slotSpec.maxTotalColors} 色）`,
        details: `尺寸分布：${dimText}；Char 長度 ${charFile.bytes.length} / 槽位上限 ${slotSpec.maxCharByteLength} bytes；像素封裝：低半位元組優先（LSB-first）`,
      });

      // Document detected R/Y/B anchor coordinates for B
      if (category === 'B') {
        const anchorSummaries = sprites.map((s) => {
          const parts: string[] = [];
          if (s.anchors.redHeadA) parts.push(`紅A(${s.anchors.redHeadA.x},${s.anchors.redHeadA.y})`);
          if (s.anchors.yellowEyesM)
            parts.push(`黃M(${s.anchors.yellowEyesM.x},${s.anchors.yellowEyesM.y})`);
          if (s.anchors.blueAccessoryK)
            parts.push(`藍K(${s.anchors.blueAccessoryK.x},${s.anchors.blueAccessoryK.y})`);
          return `B[${s.spriteIndex}]: ${parts.length > 0 ? parts.join(' ') : '無'}`;
        });
        parsedItems.push({
          id: `parsed-anchors-B`,
          scope: 'B',
          fileName: charFile.baseName,
          summary: `已偵測 B 類定位點（紅=頭飾A、黃=眼睛M、藍=配件K）與左上角替換色像素`,
          details: anchorSummaries.join('；'),
        });
      }

      // Unknown sprite header bytes [3..5]
      const uniqueExtras = Array.from(
        new Set(
          sprites.map((s) =>
            s.header.unknownHeaderBytes
              .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
              .join(' ')
          )
        )
      );
      unknownItems.push({
        id: `unknown-header-${category}`,
        scope: category,
        fileName: charFile.baseName,
        fieldName: '精靈標頭 Byte[3..5]',
        byteOffset: 3,
        byteLength: 3,
        hexPreview: uniqueExtras.join(' / '),
        status: 'unverified_observed',
        reason:
          '在鋼琴吉 (c0260)、Usagi (c0233)、Butterflytchi (c0051) 均固定為 00 01 FF，確切旗標意義尚未有官方文件確認，已原樣保留。',
      });

      if (trailingCharPadding.length > 0 && !trailingCharPaddingAllZero) {
        unknownItems.push({
          id: `unknown-char-tail-${category}`,
          scope: category,
          fileName: charFile.baseName,
          fieldName: 'Char 檔尾非零資料',
          byteOffset: charFile.bytes.length - trailingCharPadding.length,
          byteLength: trailingCharPadding.length,
          hexPreview: bytesToHexPreview(trailingCharPadding, 16),
          status: 'unknown_binary',
          reason: `檔尾共有 ${trailingCharPadding.length} bytes 包含非零資料，結構尚未解析；已原樣保留。`,
        });
      }
    }

    // Tbl analysis
    if (tblFile) {
      if (category === 'K') {
        const kCheck = detectKPlacementFromTblK(tblFile.bytes);
        if (kCheck.placement !== 'unknown') {
          parsedItems.push({
            id: 'parsed-tbl-K-placement',
            scope: 'K',
            fileName: tblFile.baseName,
            summary: `前後景屬性：${kCheck.placement === 'background' ? '背景層（位於 B 後方）' : '前景層（位於 B 前方）'}`,
            details: kCheck.reason,
          });
        }
        unknownItems.push({
          id: 'unknown-tbl-K',
          scope: 'K',
          fileName: tblFile.baseName,
          fieldName: 'Tbl_K 逐位元欄位定義',
          byteOffset: 0,
          byteLength: tblFile.bytes.length,
          hexPreview: bytesToHexPreview(tblFile.bytes, 8),
          status: 'unverified_observed',
          reason:
            '已透過 (back)/(front) 兩組社群範本確認整檔 8-byte 特徵，但差異的 4 個位元組各自對應哪些旗標尚未逐一驗證，故採原樣保留。',
        });
      } else {
        unknownItems.push({
          id: `unknown-tbl-${category}`,
          scope: category,
          fileName: tblFile.baseName,
          fieldName: `Tbl_${category} 二進位中繼資料表`,
          byteOffset: 0,
          byteLength: tblFile.bytes.length,
          hexPreview: bytesToHexPreview(tblFile.bytes, 24),
          status: 'unknown_binary',
          reason:
            category === 'B'
              ? '社群文件指出 Tbl_B 含角色對話（JP/EN 差異自 byte 29 起）、遺傳與喜好設定，完整欄位定義尚未全部反推，已原樣保留。'
              : `Tbl_${category} 與遺傳／屬性設定相關（鋼琴吉與 Usagi 皆採通用範本），逐位元組語意尚未完全確認，已原樣保留。`,
        });
      }
    }

    warnings.push(...catWarnings);
    categories[category] = {
      category,
      offsetFileName: offsetFile?.baseName ?? null,
      tblFileName: tblFile?.baseName ?? null,
      tblEnFileName: tblEnFile?.baseName ?? null,
      charFileName: charFile?.baseName ?? null,
      rawOffsetBytes: offsetFile?.bytes ?? null,
      rawTblBytes: tblFile?.bytes ?? null,
      rawTblEnBytes: tblEnFile?.bytes ?? null,
      rawCharBytes: charFile?.bytes ?? null,
      globalBaseOffset,
      globalOffsets,
      sprites,
      trailingCharPadding,
      trailingCharPaddingAllZero,
      uniqueDimensions,
      warnings: catWarnings,
    };
  }

  // Verify fixed slot base offsets (B=0x0400, M=0x3850, A=0x5300, K=0x7200)
  const fixedSlotBasesVerified = CATEGORY_KEYS.every(
    (k) => categories[k].globalBaseOffset === CATEGORY_SLOT_SPECS[k].fixedBaseOffset
  );

  // Check if B->M->A->K base offsets fit within fixed slots without overlapping
  let crossCategoryOffsetsContiguous = fixedSlotBasesVerified;
  const slotDetails = CATEGORY_KEYS.map((k) => {
    const c = categories[k];
    const spec = CATEGORY_SLOT_SPECS[k];
    const baseStr =
      c.globalBaseOffset !== null
        ? `0x${c.globalBaseOffset.toString(16).toUpperCase()}`
        : 'N/A';
    const len = c.rawCharBytes?.length ?? 0;
    if (len > spec.maxCharByteLength) crossCategoryOffsetsContiguous = false;
    return `${k}(${baseStr}, ${len}/${spec.maxCharByteLength}B)`;
  });

  parsedItems.unshift({
    id: 'parsed-archive-layout',
    scope: 'ARCHIVE',
    fileName: archiveName,
    summary: fixedSlotBasesVerified
      ? '固定記憶體槽位驗證通過（BGR565 BE 色彩，Offset 無前後景分段）'
      : '部分分類起始位址與常見固定槽位不同（已依個別相對位移解碼）',
    details: slotDetails.join(' | '),
  });

  // Explicitly document that the firmware pose-to-sprite mapping table is NOT inside the 12 ZIP files
  unknownItems.unshift({
    id: 'unknown-firmware-composite-mapping',
    scope: 'ARCHIVE',
    fileName: archiveName,
    fieldName: 'B / M / A / K 動作狀態對應表（Composite Mapping）',
    byteLength: 0,
    hexPreview: '不在 12 個角色檔案中（位於機台韌體狀態機）',
    status: 'unverified_observed',
    reason:
      'B(14)、M(19)、A(11)、K(7) 各自擁有獨立素材索引且數量不同，無法以 B#i+M#i+A#i+K#i 對應；12 檔中不含動作狀態表，總覽採社群精靈排列觀察之可編輯 Composite Mapping，並標示供使用者自由調整。',
  });

  const kCheck = detectKPlacementFromTblK(categories.K.rawTblBytes);
  const totalDecodedSprites = CATEGORY_KEYS.reduce(
    (sum, k) => sum + categories[k].sprites.length,
    0
  );
  const characterCodePrefix =
    detectedPrefixes.size === 1 ? Array.from(detectedPrefixes)[0] : null;

  const report: MyMeetsParseReport = {
    archiveName,
    characterCodePrefix,
    totalEntries: Object.keys(rawEntries).length,
    totalDecodedSprites,
    fixedSlotBasesVerified,
    crossCategoryOffsetsContiguous,
    offsetContainsFgBgSegments: false,
    kPlacementFromTblK: kCheck.placement,
    kPlacementReason: kCheck.reason,
    colorFormat: 'BGR565_BE',
    parsedItems,
    unknownItems,
    unrecognizedFiles,
    warnings,
  };

  return {
    archiveName,
    characterCodePrefix,
    rawZipBuffer: preservedBuffer,
    rawEntries,
    categories,
    report,
  };
}
