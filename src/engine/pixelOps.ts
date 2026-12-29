import { hexToRgba, rgbToHex } from '../parser/mymeets';
import type { PixelFrame, PixelLayer, SelectionRect } from '../types/studio';

export function createEmptyPixels(width: number, height: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4);
}

export function clonePixels(pixels: Uint8ClampedArray): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels);
}

export function getPixel(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number
): [number, number, number, number] {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= width || iy >= height) return [0, 0, 0, 0];
  const idx = (iy * width + ix) * 4;
  return [pixels[idx], pixels[idx + 1], pixels[idx + 2], pixels[idx + 3]];
}

export function setPixel(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  rgba: [number, number, number, number]
): boolean {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= width || iy >= height) return false;
  const idx = (iy * width + ix) * 4;
  if (
    pixels[idx] === rgba[0] &&
    pixels[idx + 1] === rgba[1] &&
    pixels[idx + 2] === rgba[2] &&
    pixels[idx + 3] === rgba[3]
  ) {
    return false;
  }
  pixels[idx] = rgba[0];
  pixels[idx + 1] = rgba[1];
  pixels[idx + 2] = rgba[2];
  pixels[idx + 3] = rgba[3];
  return true;
}

export function drawBrushStamp(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  brushSize: number,
  rgba: [number, number, number, number],
  mirrorX: boolean
): boolean {
  const icx = Math.floor(cx);
  const icy = Math.floor(cy);
  const offsetStart = -Math.floor((brushSize - 1) / 2);
  const offsetEnd = offsetStart + brushSize - 1;
  let changed = false;

  for (let dy = offsetStart; dy <= offsetEnd; dy++) {
    for (let dx = offsetStart; dx <= offsetEnd; dx++) {
      const px = icx + dx;
      const py = icy + dy;
      if (setPixel(pixels, width, height, px, py, rgba)) changed = true;
      if (mirrorX) {
        const mx = width - 1 - px;
        if (setPixel(pixels, width, height, mx, py, rgba)) changed = true;
      }
    }
  }
  return changed;
}

/**
 * Integer Bresenham line interpolation so rapid Apple Pencil strokes
 * never leave gaps and never introduce anti-aliasing.
 */
export function drawPixelLine(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  brushSize: number,
  rgba: [number, number, number, number],
  mirrorX: boolean
): boolean {
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const tx = Math.floor(x1);
  const ty = Math.floor(y1);

  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;
  let changed = false;

  while (true) {
    if (drawBrushStamp(pixels, width, height, cx, cy, brushSize, rgba, mirrorX)) {
      changed = true;
    }
    if (cx === tx && cy === ty) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
  }

  return changed;
}

function floodFillSingle(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  fillRgba: [number, number, number, number]
): boolean {
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return false;

  const target = getPixel(pixels, width, height, sx, sy);
  if (
    target[0] === fillRgba[0] &&
    target[1] === fillRgba[1] &&
    target[2] === fillRgba[2] &&
    target[3] === fillRgba[3]
  ) {
    return false;
  }

  const visited = new Uint8Array(width * height);
  const stack: number[] = [sy * width + sx];
  let changed = false;

  while (stack.length > 0) {
    const pos = stack.pop()!;
    if (visited[pos]) continue;
    visited[pos] = 1;

    const idx = pos * 4;
    if (
      pixels[idx] !== target[0] ||
      pixels[idx + 1] !== target[1] ||
      pixels[idx + 2] !== target[2] ||
      pixels[idx + 3] !== target[3]
    ) {
      continue;
    }

    pixels[idx] = fillRgba[0];
    pixels[idx + 1] = fillRgba[1];
    pixels[idx + 2] = fillRgba[2];
    pixels[idx + 3] = fillRgba[3];
    changed = true;

    const x = pos % width;
    const y = (pos - x) / width;
    if (x > 0) stack.push(pos - 1);
    if (x < width - 1) stack.push(pos + 1);
    if (y > 0) stack.push(pos - width);
    if (y < height - 1) stack.push(pos + width);
  }

  return changed;
}

export function floodFill(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  fillHex: string,
  mirrorX: boolean
): boolean {
  const rgba = hexToRgba(fillHex);
  const c1 = floodFillSingle(pixels, width, height, startX, startY, rgba);
  if (!mirrorX) return c1;
  const mx = width - 1 - Math.floor(startX);
  const c2 = floodFillSingle(pixels, width, height, mx, startY, rgba);
  return c1 || c2;
}

/**
 * Composites visible layers bottom-to-top using crisp integer pixel blending.
 */
export function compositeLayers(
  layers: PixelLayer[],
  width: number,
  height: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const totalPixels = width * height;

  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const src = layer.pixels;
    const layerAlphaScale = Math.max(0, Math.min(1, layer.opacity));

    for (let p = 0; p < totalPixels; p++) {
      const idx = p * 4;
      const sa = (src[idx + 3] / 255) * layerAlphaScale;
      if (sa <= 0) continue;

      if (sa >= 0.999) {
        out[idx] = src[idx];
        out[idx + 1] = src[idx + 1];
        out[idx + 2] = src[idx + 2];
        out[idx + 3] = 255;
      } else {
        const da = out[idx + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA > 0) {
          out[idx] = Math.round((src[idx] * sa + out[idx] * da * (1 - sa)) / outA);
          out[idx + 1] = Math.round((src[idx + 1] * sa + out[idx + 1] * da * (1 - sa)) / outA);
          out[idx + 2] = Math.round((src[idx + 2] * sa + out[idx + 2] * da * (1 - sa)) / outA);
          out[idx + 3] = Math.round(outA * 255);
        }
      }
    }
  }

  return out;
}

export function compositeFrame(frame: PixelFrame): Uint8ClampedArray {
  return compositeLayers(frame.layers, frame.width, frame.height);
}

export function sampleHexFromFrame(frame: PixelFrame, x: number, y: number): string | null {
  const composed = compositeFrame(frame);
  const [r, g, b, a] = getPixel(composed, frame.width, frame.height, x, y);
  if (a === 0) return null;
  return rgbToHex(r, g, b);
}

export function extractSelectionPixels(
  layerPixels: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  rect: SelectionRect
): Uint8ClampedArray {
  const out = createEmptyPixels(rect.width, rect.height);
  for (let sy = 0; sy < rect.height; sy++) {
    for (let sx = 0; sx < rect.width; sx++) {
      const rgba = getPixel(layerPixels, canvasWidth, canvasHeight, rect.x + sx, rect.y + sy);
      setPixel(out, rect.width, rect.height, sx, sy, rgba);
    }
  }
  return out;
}

export function clearSelectionPixels(
  layerPixels: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  rect: SelectionRect
): void {
  for (let sy = 0; sy < rect.height; sy++) {
    for (let sx = 0; sx < rect.width; sx++) {
      setPixel(layerPixels, canvasWidth, canvasHeight, rect.x + sx, rect.y + sy, [0, 0, 0, 0]);
    }
  }
}

export function pasteSelectionPixels(
  layerPixels: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  selectionPixels: Uint8ClampedArray,
  rect: SelectionRect
): void {
  for (let sy = 0; sy < rect.height; sy++) {
    for (let sx = 0; sx < rect.width; sx++) {
      const rgba = getPixel(selectionPixels, rect.width, rect.height, sx, sy);
      if (rgba[3] === 0) continue;
      setPixel(layerPixels, canvasWidth, canvasHeight, rect.x + sx, rect.y + sy, rgba);
    }
  }
}

export function pixelsToOffscreenCanvas(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const imgData = new ImageData(new Uint8ClampedArray(pixels), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

export function exportFrameToPngDataUrl(frame: PixelFrame, scale = 1): string {
  const intScale = Math.max(1, Math.floor(scale));
  const composed = compositeFrame(frame);
  const srcCanvas = pixelsToOffscreenCanvas(composed, frame.width, frame.height);

  if (intScale === 1) {
    return srcCanvas.toDataURL('image/png');
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = frame.width * intScale;
  outCanvas.height = frame.height * intScale;
  const ctx = outCanvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(srcCanvas, 0, 0, outCanvas.width, outCanvas.height);
  return outCanvas.toDataURL('image/png');
}

export function exportCategorySheetToPngDataUrl(frames: PixelFrame[], scale = 1): string {
  if (frames.length === 0) return '';
  const intScale = Math.max(1, Math.floor(scale));
  const cols = Math.min(frames.length, 6);
  const rows = Math.ceil(frames.length / cols);
  const cellW = Math.max(...frames.map((f) => f.width));
  const cellH = Math.max(...frames.map((f) => f.height));
  const gap = 4;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = (cols * cellW + (cols + 1) * gap) * intScale;
  outCanvas.height = (rows * cellH + (rows + 1) * gap) * intScale;
  const ctx = outCanvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  frames.forEach((frame, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const composed = compositeFrame(frame);
    const src = pixelsToOffscreenCanvas(composed, frame.width, frame.height);
    const dx = (gap + col * (cellW + gap) + Math.floor((cellW - frame.width) / 2)) * intScale;
    const dy = (gap + row * (cellH + gap) + Math.floor((cellH - frame.height) / 2)) * intScale;
    ctx.drawImage(src, dx, dy, frame.width * intScale, frame.height * intScale);
  });

  return outCanvas.toDataURL('image/png');
}

export function countOpaqueUniqueColors(pixels: Uint8ClampedArray): number {
  const set = new Set<number>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) continue;
    set.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
  }
  return set.size;
}
