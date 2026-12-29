import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { setPixel } from '../src/engine/pixelOps';
import { createProjectFromMyMeetsArchive } from '../src/engine/projectFactory';
import {
  CATEGORY_KEYS,
  buildMyMeetsZip,
  parseMyMeetsZip,
  runPreExportChecks,
} from '../src/parser/mymeets';

describe('MyMeets Binary Encoder & Round-Trip ZIP Export (BGR565 + Fixed Slots)', () => {
  const samplePath = resolve(__dirname, 'fixtures/sample_pianitchi_260.zip');
  const nodeBuf = readFileSync(samplePath);
  const originalZipBuf = nodeBuf.buffer.slice(
    nodeBuf.byteOffset,
    nodeBuf.byteOffset + nodeBuf.byteLength
  );

  it('produces exact 12 binary files inside a single character folder preserving leading-zero ID', async () => {
    const parsed = await parseMyMeetsZip(originalZipBuf, 'sample_pianitchi_260.zip');
    const { project, storedArchive } = createProjectFromMyMeetsArchive(parsed, 'Piano Chi');

    const validation = runPreExportChecks(project, storedArchive, {
      characterName: 'Piano Chi',
      characterId: '0260',
      folderName: 'Piano Chi260-MyMeets',
    });
    expect(validation.canExport).toBe(true);

    const exported = await buildMyMeetsZip(project, storedArchive, {
      characterName: 'Piano Chi',
      characterId: '0260',
      folderName: 'Piano Chi260-MyMeets',
    });

    expect(exported.fileCount).toBe(12);
    expect(exported.zipFileName).toBe('Piano Chi260-MyMeets.zip');

    const unzipped = await JSZip.loadAsync(exported.arrayBuffer);
    const filePaths = Object.values(unzipped.files)
      .filter((f) => !f.dir)
      .map((f) => f.name)
      .sort();

    expect(filePaths).toEqual([
      'Piano Chi260-MyMeets/01c0260_Offset_B.txt',
      'Piano Chi260-MyMeets/02c0260_Offset_M.txt',
      'Piano Chi260-MyMeets/03c0260_Offset_A.txt',
      'Piano Chi260-MyMeets/04c0260_Offset_K.txt',
      'Piano Chi260-MyMeets/05c0260_Tbl_B.txt',
      'Piano Chi260-MyMeets/06c0260_Tbl_M.txt',
      'Piano Chi260-MyMeets/07c0260_Tbl_A.txt',
      'Piano Chi260-MyMeets/08c0260_Tbl_K.txt',
      'Piano Chi260-MyMeets/09c0260_Char_B.txt',
      'Piano Chi260-MyMeets/10c0260_Char_M.txt',
      'Piano Chi260-MyMeets/11c0260_Char_A.txt',
      'Piano Chi260-MyMeets/12c0260_Char_K.txt',
    ]);
  });

  it('achieves 100% byte-for-byte identical round-trip across all 12 binary files', async () => {
    const parsed = await parseMyMeetsZip(originalZipBuf, 'sample_pianitchi_260.zip');
    const { project, storedArchive } = createProjectFromMyMeetsArchive(parsed, 'Piano Chi');

    const exported = await buildMyMeetsZip(project, storedArchive, {
      characterName: 'Piano Chi',
      characterId: '0260',
      folderName: 'Piano Chi260-MyMeets',
    });

    const origZip = await JSZip.loadAsync(originalZipBuf);
    const newZip = await JSZip.loadAsync(exported.arrayBuffer);

    const origByBase = new Map<string, Uint8Array>();
    for (const [path, entry] of Object.entries(origZip.files)) {
      if (!entry.dir) origByBase.set(path.split('/').pop()!, await entry.async('uint8array'));
    }

    const newByBase = new Map<string, Uint8Array>();
    for (const [path, entry] of Object.entries(newZip.files)) {
      if (!entry.dir) newByBase.set(path.split('/').pop()!, await entry.async('uint8array'));
    }

    expect(newByBase.size).toBe(12);
    for (const [baseName, origBytes] of origByBase.entries()) {
      const reEncoded = newByBase.get(baseName);
      expect(reEncoded, `Missing ${baseName}`).toBeDefined();
      expect(reEncoded!.length, `Length mismatch for ${baseName}`).toBe(origBytes.length);
      expect(Buffer.compare(Buffer.from(reEncoded!), Buffer.from(origBytes)), `Byte diff in ${baseName}`).toBe(0);
    }
  });

  it('preserves user BGR565 pixel edits and new leading-zero character ID after re-import', async () => {
    const parsed = await parseMyMeetsZip(originalZipBuf, 'sample_pianitchi_260.zip');
    const { project, storedArchive } = createProjectFromMyMeetsArchive(parsed, 'EditedTama');

    // Paint pure red (#FF0000 -> BGR565 0x001F) on K[0] at (5, 5)
    const kFrame = project.workspaces.K.frames[0];
    setPixel(kFrame.layers[0].pixels, kFrame.width, kFrame.height, 5, 5, [255, 0, 0, 255]);

    const exported = await buildMyMeetsZip(project, storedArchive, {
      characterName: 'EditedTama',
      characterId: '0042',
      folderName: 'EditedTama42-MyMeets',
    });

    const reImported = await parseMyMeetsZip(exported.arrayBuffer, exported.zipFileName);
    expect(reImported.characterCodePrefix).toBe('c0042');
    expect(reImported.report.totalDecodedSprites).toBe(51);
    expect(reImported.report.fixedSlotBasesVerified).toBe(true);

    const kSprite = reImported.categories.K.sprites[0];
    const pOff = (5 * kSprite.header.width + 5) * 4;
    expect([
      kSprite.rgba[pOff],
      kSprite.rgba[pOff + 1],
      kSprite.rgba[pOff + 2],
      kSprite.rgba[pOff + 3],
    ]).toEqual([255, 0, 0, 255]);
  });

  it('enforces per-category color limit (M <= 7 opaque colors + transparent = 8 max) and ID check', async () => {
    const parsed = await parseMyMeetsZip(originalZipBuf, 'sample_pianitchi_260.zip');
    const { project, storedArchive } = createProjectFromMyMeetsArchive(parsed, 'ColorLimitTest');

    // Paint 8 distinct opaque BGR565 colors onto M[0] (exceeds M's limit of 7 opaque / 8 total!)
    const mFrame = project.workspaces.M.frames[0];
    for (let i = 0; i < 8; i++) {
      setPixel(mFrame.layers[0].pixels, mFrame.width, mFrame.height, i, 0, [
        i * 32,
        (7 - i) * 32,
        (i * 40) % 255,
        255,
      ]);
    }

    const report = runPreExportChecks(project, storedArchive, {
      characterName: 'ColorLimitTest',
      characterId: '26',
      folderName: 'Test-MyMeets',
    });

    expect(report.canExport).toBe(false);
    const colorCheck = report.checks.find((c) => c.id === 'check-colors');
    const nameCheck = report.checks.find((c) => c.id === 'check-naming');
    expect(colorCheck?.status).toBe('error');
    expect(colorCheck?.details?.[0]).toContain('M[0]');
    expect(nameCheck?.status).toBe('error');
    expect(CATEGORY_KEYS.every((c) => project.workspaces[c].frames.length > 0)).toBe(true);
  });
});
