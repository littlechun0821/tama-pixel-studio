import {
  ANCHOR_BACK_K_BGR565,
  ANCHOR_EYES_M_BGR565,
  ANCHOR_HEAD_A_BGR565,
  CATEGORY_KEYS,
  encodeBgr565BE,
  type CategoryKey,
} from '../parser/mymeets';
import type { CategoryWorkspace, PixelFrame } from '../types/studio';
import { createStandardBodyMarkers } from './bodyMarkers';
import type { CategoryOffset, CompositeMappingState } from './compositeMapping';
import { compositeFrame, createEmptyPixels } from './pixelOps';

export type CompositeBackdrop = 'checker' | 'light' | 'dark';

export interface CompositePreviewOptions {
  visibility: Record<CategoryKey, boolean>;
  alignmentMode: 'anchor-auto' | 'manual';
  /**
   * Simulates Tamagotchi Meets runtime behavior: replaces Red/Yellow/Blue anchor dots on B
   * with the colors stored in top-left pixels (1,0), (2,0), (3,0), and hides (0,0)~(3,0).
   * Preview-only: NEVER modifies actual sprite pixels.
   */
  simulateAnchorFillInPreview: boolean;
  /** Draws visual crosshair guides over Red (A), Yellow (M), Blue (K) anchors */
  showAnchorGuides: boolean;
}

export interface DetectedBodyAnchors {
  /** Red (#FF0000 / 0x001F) -> Headgear (A) positioning point */
  redHeadA: { x: number; y: number } | null;
  /** Yellow (#FFFF00 / 0x07FF) -> Eyes (M) positioning point */
  yellowEyesM: { x: number; y: number } | null;
  /** Blue (#0000FF / 0xF800) -> Back/Accessory (K) positioning point */
  blueAccessoryK: { x: number; y: number } | null;
  /** Replacement RGBA colors sampled from top-left pixels (1,0), (2,0), (3,0) */
  topLeftFills: {
    forRed: [number, number, number, number] | null;
    forYellow: [number, number, number, number] | null;
    forBlue: [number, number, number, number] | null;
  };
}

export interface MappedCategoryStatus {
  category: CategoryKey;
  mappedIndex: number | null;
  exists: boolean;
  spriteCount: number;
  width: number | null;
  height: number | null;
  spriteName: string | null;
}

export interface CompositeRenderResult {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  statuses: Record<CategoryKey, MappedCategoryStatus>;
  resolvedOffsets: Record<CategoryKey, CategoryOffset>;
  detectedAnchors: DetectedBodyAnchors;
  missingEnabledCategories: CategoryKey[];
  layerOrder: CategoryKey[];
}

export const DEFAULT_COMPOSITE_PREVIEW_OPTIONS: CompositePreviewOptions = {
  visibility: { B: true, M: true, A: true, K: true },
  alignmentMode: 'anchor-auto',
  simulateAnchorFillInPreview: true,
  showAnchorGuides: false,
};

/**
 * Scans a composited B-layer RGBA buffer for the 3 verified Meets/ON anchor pixels:
 * - Red (#FF0000 / BGR565 0x001F): Headgear (A)
 * - Yellow (#FFFF00 / BGR565 0x07FF): Eyes (M)
 * - Blue (#0000FF / BGR565 0xF800): Back / Accessory (K)
 * And reads top-left pixels (1,0), (2,0), (3,0) as runtime anchor replacement fills.
 */
export function detectBodyAnchors(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): DetectedBodyAnchors {
  const reds: Array<{ x: number; y: number }> = [];
  const yellows: Array<{ x: number; y: number }> = [];
  const blues: Array<{ x: number; y: number }> = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (y === 0 && x < 4) continue;
      const idx = (y * width + x) * 4;
      if (rgba[idx + 3] === 0) continue;
      const code = encodeBgr565BE(rgba[idx], rgba[idx + 1], rgba[idx + 2]);
      if (code === ANCHOR_HEAD_A_BGR565) reds.push({ x, y });
      else if (code === ANCHOR_EYES_M_BGR565) yellows.push({ x, y });
      else if (code === ANCHOR_BACK_K_BGR565) blues.push({ x, y });
    }
  }

  const readFill = (x: number): [number, number, number, number] | null => {
    if (width <= x || height <= 0) return null;
    const i = x * 4;
    if (rgba[i + 3] === 0) return null;
    return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
  };

  return {
    redHeadA: reds.length === 1 ? reds[0] : null,
    yellowEyesM: yellows.length === 1 ? yellows[0] : null,
    blueAccessoryK: blues.length === 1 ? blues[0] : null,
    topLeftFills: {
      forRed: readFill(1),
      forYellow: readFill(2),
      forBlue: readFill(3),
    },
  };
}

function resolveMappedOffset(
  cat: CategoryKey,
  frame: PixelFrame,
  baseWidth: number,
  baseHeight: number,
  anchors: DetectedBodyAnchors,
  mapping: CompositeMappingState,
  alignmentMode: 'anchor-auto' | 'manual'
): CategoryOffset {
  const manual = mapping.offsets[cat] ?? { x: 0, y: 0 };
  if (alignmentMode === 'manual') {
    return manual;
  }

  if (cat === 'B') return { x: manual.x, y: manual.y };

  // Rotated sleeping layout (36x30 body + 26x30 head + 10x30 eyes)
  const isHorizontalSleep = baseWidth > baseHeight && frame.height >= frame.width;

  if (cat === 'M') {
    if (anchors.yellowEyesM) {
      if (isHorizontalSleep) {
        return {
          x: Math.round(anchors.yellowEyesM.x - Math.floor(frame.width / 2)) + manual.x,
          y: Math.round(anchors.yellowEyesM.y - Math.floor(frame.height / 2)) + manual.y,
        };
      }
      return {
        x: Math.round(anchors.yellowEyesM.x - frame.width / 2) + manual.x,
        y: Math.round(anchors.yellowEyesM.y - Math.floor(frame.height / 2) - 1) + manual.y,
      };
    }
    return {
      x: Math.floor((baseWidth - frame.width) / 2) + manual.x,
      y: Math.round(baseHeight * 0.4) + manual.y,
    };
  }

  if (cat === 'A') {
    if (anchors.redHeadA) {
      if (isHorizontalSleep) {
        const refRedX = 14;
        return {
          x: anchors.redHeadA.x - refRedX + manual.x,
          y: Math.round(anchors.redHeadA.y - frame.height / 2) + manual.y,
        };
      }
      const refRedY = baseHeight >= 48 ? 17 : 13;
      return {
        x: Math.round(anchors.redHeadA.x - frame.width / 2) + manual.x,
        y: anchors.redHeadA.y - refRedY + manual.y,
      };
    }
    return { x: Math.floor((baseWidth - frame.width) / 2) + manual.x, y: manual.y };
  }

  // K (Back / Accessory) — uses Blue anchor (0xF800) with fallback to Red head anchor
  if (anchors.blueAccessoryK) {
    const refBlueY = baseHeight >= 48 ? 37 : 27;
    return {
      x: Math.round(anchors.blueAccessoryK.x - frame.width / 2) + manual.x,
      y: anchors.blueAccessoryK.y - refBlueY + manual.y,
    };
  }
  if (anchors.redHeadA) {
    const refRedY = baseHeight >= 48 ? 17 : 13;
    return {
      x: Math.round(anchors.redHeadA.x - frame.width / 2) + manual.x,
      y: anchors.redHeadA.y - refRedY + manual.y,
    };
  }
  return { x: Math.floor((baseWidth - frame.width) / 2) + manual.x, y: manual.y };
}

/**
 * Pure, non-destructive Composite Renderer driven by explicit CompositeMappingState.
 * Never assumes B#i + M#i + A#i + K#i; resolves each category via its independent sprite index.
 */
export function renderCompositeByMapping(
  workspaces: Record<CategoryKey, CategoryWorkspace>,
  mapping: CompositeMappingState,
  options: CompositePreviewOptions
): CompositeRenderResult {
  const statuses = {} as Record<CategoryKey, MappedCategoryStatus>;
  const resolvedFrames: Partial<Record<CategoryKey, PixelFrame>> = {};

  for (const cat of CATEGORY_KEYS) {
    const ws = workspaces[cat];
    const mappedIndex = mapping.indices[cat];
    const frame =
      mappedIndex !== null && mappedIndex >= 0 && mappedIndex < ws.frames.length
        ? ws.frames[mappedIndex]
        : undefined;
    if (frame) resolvedFrames[cat] = frame;
    statuses[cat] = {
      category: cat,
      mappedIndex,
      exists: Boolean(frame),
      spriteCount: ws.frames.length,
      width: frame ? frame.width : null,
      height: frame ? frame.height : null,
      spriteName: frame ? frame.name : null,
    };
  }

  const missingEnabledCategories = CATEGORY_KEYS.filter(
    (cat) =>
      options.visibility[cat] &&
      mapping.indices[cat] !== null &&
      !statuses[cat].exists
  );

  const bFrame = resolvedFrames.B;
  const presentFrames = Object.values(resolvedFrames).filter((f): f is PixelFrame => Boolean(f));
  const baseWidth = bFrame
    ? bFrame.width
    : presentFrames.length > 0
    ? Math.max(...presentFrames.map((f) => f.width))
    : 44;
  const baseHeight = bFrame
    ? bFrame.height
    : presentFrames.length > 0
    ? Math.max(...presentFrames.map((f) => f.height))
    : 50;

  const frameBuffers: Partial<Record<CategoryKey, Uint8ClampedArray>> = {};
  for (const cat of CATEGORY_KEYS) {
    const f = resolvedFrames[cat];
    if (f) frameBuffers[cat] = compositeFrame(f);
  }

  let detectedAnchors: DetectedBodyAnchors;
  if (bFrame && frameBuffers.B) {
    const pixelScanned = detectBodyAnchors(frameBuffers.B, bFrame.width, bFrame.height);
    const meta = bFrame.bodyMarkers ?? createStandardBodyMarkers(bFrame.width, bFrame.height);
    detectedAnchors = {
      redHeadA: meta.red ?? pixelScanned.redHeadA,
      yellowEyesM: meta.yellow ?? pixelScanned.yellowEyesM,
      blueAccessoryK: meta.blue ?? pixelScanned.blueAccessoryK,
      topLeftFills: pixelScanned.topLeftFills,
    };
  } else {
    detectedAnchors = {
      redHeadA: null,
      yellowEyesM: null,
      blueAccessoryK: null,
      topLeftFills: { forRed: null, forYellow: null, forBlue: null },
    };
  }

  const resolvedOffsets = {} as Record<CategoryKey, CategoryOffset>;
  for (const cat of CATEGORY_KEYS) {
    const f = resolvedFrames[cat];
    resolvedOffsets[cat] = f
      ? resolveMappedOffset(
          cat,
          f,
          baseWidth,
          baseHeight,
          detectedAnchors,
          mapping,
          options.alignmentMode
        )
      : { x: 0, y: 0 };
  }

  const out = createEmptyPixels(baseWidth, baseHeight);

  for (const cat of mapping.layerOrder) {
    if (!options.visibility[cat]) continue;
    const frame = resolvedFrames[cat];
    const src = frameBuffers[cat];
    if (!frame || !src) continue;

    const { x: ox, y: oy } = resolvedOffsets[cat];

    for (let sy = 0; sy < frame.height; sy++) {
      const ty = sy + oy;
      if (ty < 0 || ty >= baseHeight) continue;

      for (let sx = 0; sx < frame.width; sx++) {
        const tx = sx + ox;
        if (tx < 0 || tx >= baseWidth) continue;

        const sIdx = (sy * frame.width + sx) * 4;
        let r = src[sIdx];
        let g = src[sIdx + 1];
        let b = src[sIdx + 2];
        let sa = src[sIdx + 3];
        if (sa === 0) continue;

        // Preview-only simulation of Tamagotchi Meets runtime anchor dot replacement
        if (cat === 'B' && options.simulateAnchorFillInPreview) {
          if (sy === 0 && sx < 4) continue;
          if (
            detectedAnchors.redHeadA &&
            sx === detectedAnchors.redHeadA.x &&
            sy === detectedAnchors.redHeadA.y &&
            detectedAnchors.topLeftFills.forRed
          ) {
            [r, g, b, sa] = detectedAnchors.topLeftFills.forRed;
          } else if (
            detectedAnchors.yellowEyesM &&
            sx === detectedAnchors.yellowEyesM.x &&
            sy === detectedAnchors.yellowEyesM.y &&
            detectedAnchors.topLeftFills.forYellow
          ) {
            [r, g, b, sa] = detectedAnchors.topLeftFills.forYellow;
          } else if (
            detectedAnchors.blueAccessoryK &&
            sx === detectedAnchors.blueAccessoryK.x &&
            sy === detectedAnchors.blueAccessoryK.y &&
            detectedAnchors.topLeftFills.forBlue
          ) {
            [r, g, b, sa] = detectedAnchors.topLeftFills.forBlue;
          }
        }

        const dIdx = (ty * baseWidth + tx) * 4;
        if (sa === 255) {
          out[dIdx] = r;
          out[dIdx + 1] = g;
          out[dIdx + 2] = b;
          out[dIdx + 3] = 255;
        } else {
          const alpha = sa / 255;
          const da = out[dIdx + 3] / 255;
          const outA = alpha + da * (1 - alpha);
          if (outA > 0) {
            out[dIdx] = Math.round((r * alpha + out[dIdx] * da * (1 - alpha)) / outA);
            out[dIdx + 1] = Math.round((g * alpha + out[dIdx + 1] * da * (1 - alpha)) / outA);
            out[dIdx + 2] = Math.round((b * alpha + out[dIdx + 2] * da * (1 - alpha)) / outA);
            out[dIdx + 3] = Math.round(outA * 255);
          }
        }
      }
    }
  }

  return {
    width: baseWidth,
    height: baseHeight,
    pixels: out,
    statuses,
    resolvedOffsets,
    detectedAnchors,
    missingEnabledCategories,
    layerOrder: mapping.layerOrder,
  };
}
