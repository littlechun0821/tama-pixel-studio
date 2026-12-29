import {
  ANCHOR_BACK_K_BGR565,
  ANCHOR_EYES_M_BGR565,
  ANCHOR_HEAD_A_BGR565,
  decodePaletteColor,
} from './rgb565';
import type {
  AnchorCoordinate,
  Bgr565Color,
  CategoryKey,
  DecodedSprite,
  SpriteAnchorInfo,
  SpriteHeaderInfo,
  SpriteMarkerObservation,
} from './types';

const SPRITE_HEADER_BYTES = 6;
const OBSERVED_HEADER_EXTRA: readonly [number, number, number] = [0x00, 0x01, 0xff];

/**
 * Decodes one sprite block from a MyMeets `Char_<B|M|A|K>.txt` binary buffer.
 *
 * Verified binary layout (confirmed across Pianitchi c0260, Usagi c0233, Butterflytchi c0051):
 * - [0] width (uint8)
 * - [1] height (uint8)
 * - [2] colorCount (uint8, <= 16 for 4bpp; B<=16, M<=8, A<=12, K<=12)
 * - [3..5] unknownHeaderBytes (observed constant: 00 01 FF)
 * - [6 .. 6 + colorCount*2 - 1] palette (uint16 Big-Endian BGR565; index 0 = 0x07E0 chroma key)
 * - [6 + colorCount*2 .. +ceil(width*height/2)-1] 4bpp pixel indices, LOW nibble first
 *   (even pixel index -> byte & 0x0F, odd pixel index -> (byte >> 4) & 0x0F)
 * - trailing 0 or 2 zero bytes to align the next sprite to a 4-byte boundary.
 */
export function decodeSpriteBlock(params: {
  category: CategoryKey;
  frameIndex: number;
  charBytes: Uint8Array;
  relativeOffset: number;
  blockLength: number;
  globalOffset: number;
}): DecodedSprite {
  const { category, frameIndex, charBytes, relativeOffset, blockLength, globalOffset } = params;
  const warnings: string[] = [];
  const observations: SpriteMarkerObservation[] = [];

  if (relativeOffset < 0 || relativeOffset + SPRITE_HEADER_BYTES > charBytes.length) {
    throw new Error(
      `${category}[${frameIndex}]: offset 0x${relativeOffset.toString(16)} out of bounds (len=${charBytes.length})`
    );
  }

  const safeEnd = Math.min(charBytes.length, relativeOffset + blockLength);
  const rawBytes = charBytes.slice(relativeOffset, safeEnd);

  const width = rawBytes[0];
  const height = rawBytes[1];
  const colorCount = rawBytes[2];
  const unknownHeaderBytes: [number, number, number] = [rawBytes[3], rawBytes[4], rawBytes[5]];

  const header: SpriteHeaderInfo = {
    width,
    height,
    colorCount,
    unknownHeaderBytes,
  };

  if (
    unknownHeaderBytes[0] !== OBSERVED_HEADER_EXTRA[0] ||
    unknownHeaderBytes[1] !== OBSERVED_HEADER_EXTRA[1] ||
    unknownHeaderBytes[2] !== OBSERVED_HEADER_EXTRA[2]
  ) {
    warnings.push(
      `標頭位元組 [3..5] 為 ${unknownHeaderBytes
        .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
        .join(' ')}（與常見值 00 01 FF 不同）`
    );
  }

  if (colorCount > 16) {
    warnings.push(`調色盤顏色數為 ${colorCount}（超過 4bpp 上限 16，可能屬於不同色彩格式）`);
  }

  const paletteStart = SPRITE_HEADER_BYTES;
  const paletteByteLength = colorCount * 2;
  const pixelStart = paletteStart + paletteByteLength;
  const totalPixels = width * height;
  const pixelByteLength = Math.ceil(totalPixels / 2);
  const pixelEnd = pixelStart + pixelByteLength;

  if (pixelEnd > rawBytes.length) {
    warnings.push(
      `預期像素資料結束位置 ${pixelEnd} 超過區塊長度 ${rawBytes.length}（已截斷保護）`
    );
  }

  // Decode Big-Endian BGR565 palette
  const palette: Bgr565Color[] = [];
  for (let i = 0; i < colorCount; i++) {
    const pos = paletteStart + i * 2;
    if (pos + 1 >= rawBytes.length) break;
    palette.push(decodePaletteColor(i, rawBytes[pos], rawBytes[pos + 1]));
  }

  if (palette.length > 0 && !palette[0].isChromaTransparent) {
    warnings.push(
      `調色盤索引 0 為 0x${palette[0].rawUint16BE.toString(16).padStart(4, '0').toUpperCase()}（非預期透明色 0x07E0）`
    );
  }

  // Decode 4bpp LSB-first pixels and detect R/Y/B anchor pixels
  const indices = new Uint8Array(totalPixels);
  const rgba = new Uint8ClampedArray(totalPixels * 4);
  let outOfRangePaletteCount = 0;

  const redHits: AnchorCoordinate[] = [];
  const yellowHits: AnchorCoordinate[] = [];
  const blueHits: AnchorCoordinate[] = [];

  for (let p = 0; p < totalPixels; p++) {
    const bytePos = pixelStart + (p >> 1);
    const byteVal = bytePos < rawBytes.length ? rawBytes[bytePos] : 0;
    const colorIndex = (p & 1) === 0 ? byteVal & 0x0f : (byteVal >> 4) & 0x0f;
    indices[p] = colorIndex;

    const rgbaPos = p * 4;
    const color = palette[colorIndex];
    if (!color) {
      outOfRangePaletteCount++;
      rgba[rgbaPos] = 255;
      rgba[rgbaPos + 1] = 0;
      rgba[rgbaPos + 2] = 255;
      rgba[rgbaPos + 3] = 255;
      continue;
    }

    if (color.isChromaTransparent) {
      rgba[rgbaPos] = 0;
      rgba[rgbaPos + 1] = 0;
      rgba[rgbaPos + 2] = 0;
      rgba[rgbaPos + 3] = 0;
    } else {
      rgba[rgbaPos] = color.r;
      rgba[rgbaPos + 1] = color.g;
      rgba[rgbaPos + 2] = color.b;
      rgba[rgbaPos + 3] = 255;

      const x = p % width;
      const y = Math.floor(p / width);
      if (y > 0 || x >= 4) {
        if (color.rawUint16BE === ANCHOR_HEAD_A_BGR565) {
          redHits.push({ x, y, colorIndex, hex: color.hex });
        } else if (color.rawUint16BE === ANCHOR_EYES_M_BGR565) {
          yellowHits.push({ x, y, colorIndex, hex: color.hex });
        } else if (color.rawUint16BE === ANCHOR_BACK_K_BGR565) {
          blueHits.push({ x, y, colorIndex, hex: color.hex });
        }
      }
    }
  }

  if (outOfRangePaletteCount > 0) {
    warnings.push(`有 ${outOfRangePaletteCount} 個像素索引超出調色盤長度 ${palette.length}`);
  }

  // Top-left 4 pixels (0,0)~(3,0): transparent + replacement fill colors for R/Y/B anchor dots
  const topLeftFillPixels: SpriteAnchorInfo['topLeftFillPixels'] = [];
  if (category === 'B' && width >= 4) {
    for (let x = 0; x < 4; x++) {
      const idx = indices[x];
      const pal = palette[idx];
      topLeftFillPixels.push({
        x,
        colorIndex: idx,
        hex: pal ? pal.hex : '#000000',
        isTransparent: !pal || pal.isChromaTransparent,
      });
    }
  }

  const anchors: SpriteAnchorInfo = {
    redHeadA: redHits.length === 1 ? redHits[0] : null,
    yellowEyesM: yellowHits.length === 1 ? yellowHits[0] : null,
    blueAccessoryK: blueHits.length === 1 ? blueHits[0] : null,
    topLeftFillPixels,
  };

  const detectedAnchorList = [
    anchors.redHeadA,
    anchors.yellowEyesM,
    anchors.blueAccessoryK,
  ].filter((a): a is AnchorCoordinate => a !== null);

  if (detectedAnchorList.length > 0) {
    observations.push({
      kind: 'anchor_points_detected',
      description:
        '已偵測 Meets 定位點像素：紅 (#FF0000 / 0x001F) = 頭飾 A、黃 (#FFFF00 / 0x07FF) = 眼睛 M、藍 (#0000FF / 0xF800) = 配件 K',
      coordinates: detectedAnchorList,
    });
  }

  if (topLeftFillPixels.some((p) => !p.isTransparent)) {
    observations.push({
      kind: 'top_left_anchor_fill_pixels',
      description:
        '左上角 (0,0)~(3,0) 記錄透明色與紅／黃／藍定位點的機台執行期替換填色（已完整保留原始像素）',
      coordinates: topLeftFillPixels
        .filter((p) => !p.isTransparent)
        .map((p) => ({ x: p.x, y: 0, colorIndex: p.colorIndex, hex: p.hex })),
    });
  }

  const trailingAlignmentPadding =
    pixelEnd < rawBytes.length ? rawBytes.slice(pixelEnd) : new Uint8Array(0);

  return {
    category,
    spriteIndex: frameIndex,
    frameIndex,
    globalOffset,
    relativeOffset,
    byteLength: rawBytes.length,
    header,
    palette,
    indices,
    rgba,
    anchors,
    trailingAlignmentPadding,
    rawBytes,
    warnings,
    observations,
  };
}
