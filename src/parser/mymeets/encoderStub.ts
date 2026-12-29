import type { CategoryKey, ParsedMyMeetsArchive } from './types';

export interface EditableSpriteInput {
  category: CategoryKey;
  frameIndex: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  originalHeaderExtra?: [number, number, number];
}

export interface Phase2ValidationResult {
  readyForPhase2: boolean;
  spriteChecks: Array<{
    category: CategoryKey;
    frameIndex: number;
    uniqueOpaqueColors: number;
    exceeds4bppLimit: boolean;
    width: number;
    height: number;
  }>;
  blockingNotes: string[];
}

/**
 * Validates edited pixel frames against the verified constraints of the MyMeets 4bpp sprite format
 * (max 15 opaque colors + 1 chroma-key transparent color at index 0 = 16 total).
 */
export function validateFramesForMyMeetsFormat(
  frames: EditableSpriteInput[]
): Phase2ValidationResult {
  const spriteChecks = frames.map((f) => {
    const colorSet = new Set<number>();
    for (let i = 0; i < f.rgba.length; i += 4) {
      if (f.rgba[i + 3] === 0) continue;
      const key = (f.rgba[i] << 16) | (f.rgba[i + 1] << 8) | f.rgba[i + 2];
      colorSet.add(key);
    }
    return {
      category: f.category,
      frameIndex: f.frameIndex,
      uniqueOpaqueColors: colorSet.size,
      exceeds4bppLimit: colorSet.size > 15,
      width: f.width,
      height: f.height,
    };
  });

  const blockingNotes = [
    '第一階段僅完成二進位解碼與原檔保留，尚未啟用 MyMeets ZIP 重新編碼器。',
    '待第二階段補齊多組角色樣本驗證 Tbl_B/M/A/K、Header Byte[3..5]、檔尾預留空間與定位標記點後再實作安全回寫。',
  ];

  const exceeded = spriteChecks.filter((c) => c.exceeds4bppLimit);
  if (exceeded.length > 0) {
    blockingNotes.push(
      `另有 ${exceeded.length} 個影格超過 4bpp 單張 15 個不透明色的上限（含透明色共 16 色）。`
    );
  }

  return {
    readyForPhase2: false,
    spriteChecks,
    blockingNotes,
  };
}

/**
 * Reserved Phase 2 binary re-encoder contract.
 * Intentionally unimplemented in Phase 1 so unverified binary fields are never fabricated.
 */
export function encodeMyMeetsZipPhase2(
  _sourceArchive: ParsedMyMeetsArchive,
  _editedSprites: EditableSpriteInput[]
): Promise<Blob> {
  return Promise.reject(
    new Error(
      'MyMeets 二進位重新編碼與 ZIP 匯出預留於第二階段實作（第一階段不產生未經實機驗證的二進位檔案）。'
    )
  );
}
