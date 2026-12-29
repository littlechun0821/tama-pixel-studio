import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { formatFramePoseLabel } from '../src/constants/posePresets';
import {
  INHERITABLE_SWATCHES,
  POSITIONING_SWATCHES,
  filterGeneralPalette,
} from '../src/constants/specialColors';
import {
  applySystemBodyMarkersForExport,
  createStandardBodyMarkers,
  restoreReservedTopLeftPixels,
} from '../src/engine/bodyMarkers';
import { analyzeSpriteCompliance, isFrameEmpty } from '../src/engine/drawingRules';
import { drawPixelLine, floodFill, getPixel, setPixel } from '../src/engine/pixelOps';
import {
  clearAllProjectCanvases,
  createBlankFrame,
  createBlankProject,
  createProjectFromMyMeetsArchive,
} from '../src/engine/projectFactory';
import {
  CATEGORY_KEYS,
  buildMyMeetsZip,
  encodeSpriteBlock,
  parseMyMeetsZip,
  runPreExportChecks,
} from '../src/parser/mymeets';

describe('Auto-Managed B Markers, Special Swatches, Rules, Clear-All & Export Pixel Verification', () => {
  const samplePath = resolve(__dirname, 'fixtures/sample_pianitchi_260.zip');
  const nodeBuf = readFileSync(samplePath);
  const sampleZipBuf = nodeBuf.buffer.slice(
    nodeBuf.byteOffset,
    nodeBuf.byteOffset + nodeBuf.byteLength
  );

  it('auto-configures reserved top-left (0~3,0) on new blank B canvas while keeping artwork area transparent', () => {
    expect(INHERITABLE_SWATCHES.map((s) => s.hex)).toEqual([
      '#DEDBC5',
      '#EFEFDE',
      '#ADAA94',
      '#000063',
    ]);
    expect(POSITIONING_SWATCHES.map((s) => ({ hex: s.hex, desc: s.description }))).toEqual([
      { hex: '#FF0000', desc: '眼睛位置' },
      { hex: '#FFFF00', desc: '頭部位置' },
      { hex: '#0000FF', desc: '背部位置' },
      { hex: '#00FF00', desc: '透明色' },
    ]);

    const blank = createBlankProject('空白測試');
    expect(filterGeneralPalette(blank.generalPalette ?? [])).toEqual(blank.generalPalette);
    for (const sw of [...INHERITABLE_SWATCHES, ...POSITIONING_SWATCHES]) {
      expect(blank.generalPalette).not.toContain(sw.hex);
    }

    // Blank B canvas auto-initializes verified bodyMarkers and reserved top-left 4px strip
    const b0 = blank.workspaces.B.frames[0];
    expect(b0.bodyMarkers?.verified).toBe(true);
    expect(b0.bodyMarkers?.red).toEqual({ x: 22, y: 17 });
    expect(b0.bodyMarkers?.yellow).toEqual({ x: 22, y: 29 });
    expect(b0.bodyMarkers?.blue).toEqual({ x: 22, y: 37 });

    // Reserved top-left strip: (0,0) transparent, (1..3,0) = #DEDBC5
    expect(getPixel(b0.layers[0].pixels, 44, 50, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(getPixel(b0.layers[0].pixels, 44, 50, 1, 0)).toEqual([0xde, 0xdb, 0xc5, 255]);
    expect(getPixel(b0.layers[0].pixels, 44, 50, 2, 0)).toEqual([0xde, 0xdb, 0xc5, 255]);
    expect(getPixel(b0.layers[0].pixels, 44, 50, 3, 0)).toEqual([0xde, 0xdb, 0xc5, 255]);

    // Character artwork area remains 100% transparent across all 4 categories
    for (const cat of CATEGORY_KEYS) {
      expect(isFrameEmpty(blank.workspaces[cat].frames[0], cat)).toBe(true);
    }
  });

  it('protects B top-left (0~3,0) from drawing, erasing, and flood-fill, and auto-injects exact export markers', () => {
    const blank = createBlankProject('自動標記測試');
    const b0 = blank.workspaces.B.frames[0];
    const origRef = new Uint8ClampedArray(b0.layers[0].pixels);

    // Attempt to paint over (0,0)~(3,0) with bright pink and erase them
    drawPixelLine(b0.layers[0].pixels, 44, 50, 0, 0, 3, 0, 1, [255, 115, 156, 255], false);
    restoreReservedTopLeftPixels(b0.layers[0].pixels, origRef, 44, 50, b0.bodyMarkers);

    expect(getPixel(b0.layers[0].pixels, 44, 50, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(getPixel(b0.layers[0].pixels, 44, 50, 1, 0)).toEqual([0xde, 0xdb, 0xc5, 255]);

    // Attempt flood-fill at (0,0) and verify restoration keeps reserved strip intact
    floodFill(b0.layers[0].pixels, 44, 50, 0, 0, '#FF739C', false);
    restoreReservedTopLeftPixels(b0.layers[0].pixels, origRef, 44, 50, b0.bodyMarkers);
    expect(getPixel(b0.layers[0].pixels, 44, 50, 0, 0)).toEqual([0, 0, 0, 0]);

    // User paints clean character pixels under the 3 anchor points (NEVER painting Red/Yellow/Blue!)
    const freshB = createBlankProject('純淨繪圖').workspaces.B.frames[0];
    setPixel(freshB.layers[0].pixels, 44, 50, 22, 17, [0xde, 0xdb, 0xc5, 255]); // body cream under Red
    setPixel(freshB.layers[0].pixels, 44, 50, 22, 29, [0xef, 0xef, 0xde, 255]); // highlight under Yellow
    setPixel(freshB.layers[0].pixels, 44, 50, 22, 37, [0x00, 0x00, 0x63, 255]); // dark-blue outline under Blue

    // Compliance check MUST pass without asking user to manually draw R/Y/B markers,
    // and must count ONLY the 3 user colors (not miscounting reserved strip or anchors as extra user colors)
    const comp = analyzeSpriteCompliance(freshB, 'B');
    expect(comp.hasBlockingErrors).toBe(false);
    expect(comp.opaqueColorCount).toBe(3);
    expect(comp.totalColorCount).toBe(7); // 3 user + 3 system anchors + 1 transparent

    // Verify actual exported pixel buffer matches Hexmate / MyMeets format pixel-for-pixel!
    const exportRgba = applySystemBodyMarkersForExport(
      freshB.layers[0].pixels,
      44,
      50,
      freshB.bodyMarkers!
    );
    // Top-left 4 pixels: (0,0)=transparent, (1,0)=cream, (2,0)=highlight, (3,0)=dark-blue
    expect(getPixel(exportRgba, 44, 50, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(getPixel(exportRgba, 44, 50, 1, 0)).toEqual([0xde, 0xdb, 0xc5, 255]);
    expect(getPixel(exportRgba, 44, 50, 2, 0)).toEqual([0xef, 0xef, 0xde, 255]);
    expect(getPixel(exportRgba, 44, 50, 3, 0)).toEqual([0x00, 0x00, 0x63, 255]);
    // Auto-injected Red, Yellow, Blue anchors at verified coordinates
    expect(getPixel(exportRgba, 44, 50, 22, 17)).toEqual([255, 0, 0, 255]);
    expect(getPixel(exportRgba, 44, 50, 22, 29)).toEqual([255, 255, 0, 255]);
    expect(getPixel(exportRgba, 44, 50, 22, 37)).toEqual([0, 0, 255, 255]);

    // Encode block & verify valid binary header + palette contains 0x07E0, 0x001F, 0x07FF, 0xF800
    const encoded = encodeSpriteBlock(freshB, 'B');
    expect(encoded.usedBgr565Palette).toContain(0x07e0);
    expect(encoded.usedBgr565Palette).toContain(0x001f);
    expect(encoded.usedBgr565Palette).toContain(0x07ff);
    expect(encoded.usedBgr565Palette).toContain(0xf800);
  });

  it('blocks non-standard unverified B dimensions instead of guessing, and enforces M forbidden gray & near-RGB', async () => {
    const parsed = await parseMyMeetsZip(sampleZipBuf, 'sample_pianitchi_260.zip');
    const { project, storedArchive } = createProjectFromMyMeetsArchive(parsed);

    // 1. M category forbidden inheritable gray blocks export
    const m0 = project.workspaces.M.frames[0];
    setPixel(m0.layers[0].pixels, m0.width, m0.height, 0, 0, [0xde, 0xdb, 0xc5, 255]);
    const mComp = analyzeSpriteCompliance(m0, 'M');
    expect(mComp.hasBlockingErrors).toBe(true);
    expect(mComp.issues.some((i) => i.code === 'M_FORBIDDEN_INHERITABLE_GRAY')).toBe(true);

    const preCheck = runPreExportChecks(project, storedArchive, {
      characterName: 'Pianitchi',
      characterId: '0260',
      folderName: 'Pianitchi260-MyMeets',
    });
    expect(preCheck.canExport).toBe(false);

    // 2. Non-standard unverified B size (50x50) triggers explicit unverified marker format error
    const weirdB = createBlankFrame(50, 50, 'B[weird]', undefined, '未知', createStandardBodyMarkers(50, 50));
    const weirdComp = analyzeSpriteCompliance(weirdB, 'B');
    expect(weirdComp.hasBlockingErrors).toBe(true);
    expect(weirdComp.issues.some((i) => i.code === 'B_UNVERIFIED_MARKER_FORMAT')).toBe(true);

    // 3. Near-RGB & bright yellow warnings on A
    const blankProj = createBlankProject('警告測試');
    const a0 = blankProj.workspaces.A.frames[0];
    setPixel(a0.layers[0].pixels, a0.width, a0.height, 1, 1, [120, 120, 180, 255]);
    setPixel(a0.layers[0].pixels, a0.width, a0.height, 2, 1, [128, 120, 180, 255]);
    setPixel(a0.layers[0].pixels, a0.width, a0.height, 3, 1, [247, 235, 24, 255]);
    const aComp = analyzeSpriteCompliance(a0, 'A');
    expect(aComp.issues.some((i) => i.code === 'NEAR_SIMILAR_RGB')).toBe(true);
    expect(aComp.issues.some((i) => i.code === 'BRIGHT_YELLOW_CAUTION')).toBe(true);
  });

  it('one-click clears all B/M/A/K character art while preserving fixed B reserved format & archive metadata', async () => {
    const parsed = await parseMyMeetsZip(sampleZipBuf, 'sample_pianitchi_260.zip');
    const { project } = createProjectFromMyMeetsArchive(parsed);
    project.generalPalette = ['#FFFFFF', '#FF739C', '#123456'];

    const cleared = clearAllProjectCanvases(project);

    for (const cat of CATEGORY_KEYS) {
      expect(cleared.workspaces[cat].frames).toHaveLength(1);
      expect(cleared.workspaces[cat].frames[0].layers).toHaveLength(1);
      expect(isFrameEmpty(cleared.workspaces[cat].frames[0], cat)).toBe(true);
    }

    // Cleared B frame still preserves its fixed reserved top-left strip and verified bodyMarkers!
    const clearedB = cleared.workspaces.B.frames[0];
    expect(clearedB.bodyMarkers?.verified).toBe(true);
    expect(getPixel(clearedB.layers[0].pixels, 44, 50, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(getPixel(clearedB.layers[0].pixels, 44, 50, 1, 0)).toEqual([0xde, 0xdb, 0xc5, 255]);

    expect(cleared.id).toBe(project.id);
    expect(cleared.hasSourceArchive).toBe(true);
    expect(cleared.generalPalette).toEqual(['#FFFFFF', '#FF739C', '#123456']);
  });

  it('keeps UI pose names internal and preserves 100% byte-for-byte ZIP output on Hexmate/Pianitchi sample', async () => {
    const parsed = await parseMyMeetsZip(sampleZipBuf, 'sample_pianitchi_260.zip');
    const { project, storedArchive } = createProjectFromMyMeetsArchive(parsed);

    expect(formatFramePoseLabel('B', 0, project.workspaces.B.frames[0].poseName)).toBe('#01｜站立');

    const baselineZip = await buildMyMeetsZip(project, storedArchive, {
      characterName: 'Piano Chi',
      characterId: '0260',
      folderName: 'Piano Chi260-MyMeets',
    });

    project.workspaces.B.frames[0].poseName = '我的自訂站立動作';
    project.workspaces.M.frames[2].poseName = '超級害羞';

    const renamedZip = await buildMyMeetsZip(project, storedArchive, {
      characterName: 'Piano Chi',
      characterId: '0260',
      folderName: 'Piano Chi260-MyMeets',
    });

    const z1 = await JSZip.loadAsync(baselineZip.arrayBuffer);
    const z2 = await JSZip.loadAsync(renamedZip.arrayBuffer);
    const names1 = Object.keys(z1.files).sort();
    expect(Object.keys(z2.files).sort()).toEqual(names1);

    for (const p of names1) {
      if (z1.files[p].dir) continue;
      const b1 = await z1.files[p].async('uint8array');
      const b2 = await z2.files[p].async('uint8array');
      expect(Buffer.compare(Buffer.from(b1), Buffer.from(b2)), `Diff in ${p}`).toBe(0);
    }
  });
});
