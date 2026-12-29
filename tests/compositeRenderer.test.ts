import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPOSITE_PREVIEW_OPTIONS,
  renderCompositeByMapping,
} from '../src/engine/compositeRenderer';
import { getPixel } from '../src/engine/pixelOps';
import {
  createProjectFromMyMeetsArchive,
  migrateLegacyRgb565Project,
} from '../src/engine/projectFactory';
import { parseMyMeetsZip } from '../src/parser/mymeets';

describe('Independent Sprite Indexing & Composite Mapping Renderer', () => {
  const samplePath = resolve(__dirname, 'fixtures/sample_pianitchi_260.zip');
  const nodeBuf = readFileSync(samplePath);
  const zipBuf = nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);

  it('maps independent B/M/A/K sprite indices (not B#i+M#i+A#i+K#i) and detects Red/Yellow/Blue anchors', async () => {
    const parsed = await parseMyMeetsZip(zipBuf, 'sample_pianitchi_260.zip');
    const { project } = createProjectFromMyMeetsArchive(parsed);
    const mappings = project.compositeMappings!;

    // Idle front: B[0] + M[0] + A[0] + K[0] with K in background (from Tbl_K)
    const idle = mappings.find((m) => m.id === 'state_front_idle')!;
    expect(idle.indices).toEqual({ B: 0, M: 0, A: 0, K: 0 });
    expect(idle.kPlacement).toBe('background');
    expect(idle.layerOrder).toEqual(['K', 'B', 'A', 'M']);

    // Full profile pose: B[8] + M[14] + A[6] + K[3] (distinct indices across all 4 categories!)
    const profile = mappings.find((m) => m.id === 'state_profile')!;
    expect(profile.indices).toEqual({ B: 8, M: 14, A: 6, K: 3 });

    // Sleeping pose: B[13] + M[18] + A[10] + K: null (K omitted cleanly!)
    const sleep = mappings.find((m) => m.id === 'state_sleep')!;
    expect(sleep.indices).toEqual({ B: 13, M: 18, A: 10, K: null });

    const idleRender = renderCompositeByMapping(
      project.workspaces,
      idle,
      DEFAULT_COMPOSITE_PREVIEW_OPTIONS
    );
    expect(idleRender.width).toBe(44);
    expect(idleRender.height).toBe(50);
    expect(idleRender.detectedAnchors.redHeadA).toEqual({ x: 22, y: 17 });
    expect(idleRender.detectedAnchors.yellowEyesM).toEqual({ x: 22, y: 29 });
    expect(idleRender.detectedAnchors.blueAccessoryK).toEqual({ x: 22, y: 37 });
    expect(idleRender.resolvedOffsets.M).toEqual({ x: 0, y: 20 });

    // Simulated runtime anchor replacement hides top-left (0~3,0) in preview without touching source pixels
    expect(getPixel(idleRender.pixels, idleRender.width, idleRender.height, 1, 0)[3]).toBe(0);
    expect(
      getPixel(
        project.workspaces.B.frames[0].layers[0].pixels,
        project.workspaces.B.frames[0].width,
        project.workspaces.B.frames[0].height,
        1,
        0
      )[3]
    ).toBe(255);

    // Sleeping pose renders 36x30 cleanly with M[18] aligned to Yellow(20,15) and zero missing-category errors
    const sleepRender = renderCompositeByMapping(
      project.workspaces,
      sleep,
      DEFAULT_COMPOSITE_PREVIEW_OPTIONS
    );
    expect(sleepRender.width).toBe(36);
    expect(sleepRender.height).toBe(30);
    expect(sleepRender.missingEnabledCategories).toEqual([]);
    expect(sleepRender.statuses.K.mappedIndex).toBeNull();
  });

  it('hides single category non-destructively during preview', async () => {
    const parsed = await parseMyMeetsZip(zipBuf, 'sample_pianitchi_260.zip');
    const { project } = createProjectFromMyMeetsArchive(parsed);
    const idle = project.compositeMappings![0];

    const withK = renderCompositeByMapping(
      project.workspaces,
      idle,
      DEFAULT_COMPOSITE_PREVIEW_OPTIONS
    );
    expect(getPixel(withK.pixels, withK.width, withK.height, 4, 15)[3]).toBe(255);

    const withoutK = renderCompositeByMapping(project.workspaces, idle, {
      ...DEFAULT_COMPOSITE_PREVIEW_OPTIONS,
      visibility: { ...DEFAULT_COMPOSITE_PREVIEW_OPTIONS.visibility, K: false },
    });
    expect(getPixel(withoutK.pixels, withoutK.width, withoutK.height, 4, 15)[3]).toBe(0);
    expect(
      getPixel(
        project.workspaces.K.frames[0].layers[0].pixels,
        project.workspaces.K.frames[0].width,
        project.workspaces.K.frames[0].height,
        4,
        15
      )[3]
    ).toBe(255);
  });

  it('auto-migrates legacy RGB565 IndexedDB projects so A and K anchors do not shift by +/-20px', async () => {
    const parsed = await parseMyMeetsZip(zipBuf, 'sample_pianitchi_260.zip');
    const { project } = createProjectFromMyMeetsArchive(parsed);

    // Simulate a legacy project saved before BGR565 & bodyMarkers update (no bodyMarkers, R <-> B swapped)
    const legacy = { ...project, colorFormatVersion: undefined };
    legacy.workspaces.B.frames[0].bodyMarkers = undefined;
    const bPixels = legacy.workspaces.B.frames[0].layers[0].pixels;
    // Place legacy swapped anchors (red at chin y=37, blue at head y=17)
    bPixels[(17 * 44 + 22) * 4] = 0;
    bPixels[(17 * 44 + 22) * 4 + 1] = 0;
    bPixels[(17 * 44 + 22) * 4 + 2] = 255;
    bPixels[(17 * 44 + 22) * 4 + 3] = 255;
    bPixels[(37 * 44 + 22) * 4] = 255;
    bPixels[(37 * 44 + 22) * 4 + 1] = 0;
    bPixels[(37 * 44 + 22) * 4 + 2] = 0;
    bPixels[(37 * 44 + 22) * 4 + 3] = 255;

    // After auto-migration, Red(22,17) & Blue(22,37) are restored and A/K align to (0,0)
    const migrated = migrateLegacyRgb565Project(legacy);
    const fixed = renderCompositeByMapping(
      migrated.workspaces,
      migrated.compositeMappings![0],
      DEFAULT_COMPOSITE_PREVIEW_OPTIONS
    );
    expect(fixed.resolvedOffsets.A).toEqual({ x: 0, y: 0 });
    expect(fixed.resolvedOffsets.K).toEqual({ x: 0, y: 0 });
    expect(fixed.resolvedOffsets.M).toEqual({ x: 0, y: 20 });
  });
});
