import { describe, expect, it } from 'vitest';
import {
  compositeLayers,
  createEmptyPixels,
  drawPixelLine,
  floodFill,
  getPixel,
} from '../src/engine/pixelOps';

describe('Integer Pixel Engine', () => {
  it('draws gap-free integer lines with optional horizontal mirroring and zero anti-aliasing', () => {
    const w = 10;
    const h = 10;
    const pixels = createEmptyPixels(w, h);
    drawPixelLine(pixels, w, h, 1, 1, 3, 3, 1, [255, 0, 128, 255], true);

    // Left stroke (1,1), (2,2), (3,3)
    expect(getPixel(pixels, w, h, 1, 1)).toEqual([255, 0, 128, 255]);
    expect(getPixel(pixels, w, h, 2, 2)).toEqual([255, 0, 128, 255]);
    expect(getPixel(pixels, w, h, 3, 3)).toEqual([255, 0, 128, 255]);

    // Mirrored stroke (8,1), (7,2), (6,3)
    expect(getPixel(pixels, w, h, 8, 1)).toEqual([255, 0, 128, 255]);
    expect(getPixel(pixels, w, h, 7, 2)).toEqual([255, 0, 128, 255]);
    expect(getPixel(pixels, w, h, 6, 3)).toEqual([255, 0, 128, 255]);

    // Adjacent pixel remains completely transparent (no anti-aliasing bleed)
    expect(getPixel(pixels, w, h, 2, 1)).toEqual([0, 0, 0, 0]);
  });

  it('performs bounded 4-way flood fill on integer grid', () => {
    const w = 6;
    const h = 6;
    const pixels = createEmptyPixels(w, h);
    // Draw a vertical divider at x = 3
    drawPixelLine(pixels, w, h, 3, 0, 3, 5, 1, [99, 0, 0, 255], false);

    floodFill(pixels, w, h, 1, 1, '#00FFFF', false);
    expect(getPixel(pixels, w, h, 0, 0)).toEqual([0, 255, 255, 255]);
    expect(getPixel(pixels, w, h, 2, 5)).toEqual([0, 255, 255, 255]);
    // Right side of divider stays transparent
    expect(getPixel(pixels, w, h, 4, 2)).toEqual([0, 0, 0, 0]);
  });

  it('composites visible layers in bottom-to-top order while respecting visibility', () => {
    const w = 4;
    const h = 4;
    const bottom = createEmptyPixels(w, h);
    const top = createEmptyPixels(w, h);
    drawPixelLine(bottom, w, h, 0, 0, 0, 0, 1, [255, 0, 0, 255], false);
    drawPixelLine(top, w, h, 0, 0, 0, 0, 1, [0, 0, 255, 255], false);

    const visibleOut = compositeLayers(
      [
        { id: '1', name: 'Bottom', visible: true, opacity: 1, pixels: bottom },
        { id: '2', name: 'Top', visible: true, opacity: 1, pixels: top },
      ],
      w,
      h
    );
    expect(getPixel(visibleOut, w, h, 0, 0)).toEqual([0, 0, 255, 255]);

    const hiddenTopOut = compositeLayers(
      [
        { id: '1', name: 'Bottom', visible: true, opacity: 1, pixels: bottom },
        { id: '2', name: 'Top', visible: false, opacity: 1, pixels: top },
      ],
      w,
      h
    );
    expect(getPixel(hiddenTopOut, w, h, 0, 0)).toEqual([255, 0, 0, 255]);
  });
});
