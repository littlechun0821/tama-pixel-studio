import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHROMA_KEY_BGR565,
  TBL_K_BACK_SIGNATURE,
  TBL_K_FRONT_SIGNATURE,
  decodeBgr565BE,
  detectKPlacementFromTblK,
  encodeMyMeetsZipPhase2,
  parseMyMeetsZip,
} from '../src/parser/mymeets';

describe('MyMeets Binary ZIP Parser (sample c0260 Pianitchi — BGR565 & Anchors)', () => {
  const samplePath = resolve(__dirname, 'fixtures/sample_pianitchi_260.zip');
  const nodeBuf = readFileSync(samplePath);
  const arrayBuffer = nodeBuf.buffer.slice(
    nodeBuf.byteOffset,
    nodeBuf.byteOffset + nodeBuf.byteLength
  );

  it('decodes all 51 independent sprites across B, M, A, K with fixed slot bases and Tbl_K back signature', async () => {
    const parsed = await parseMyMeetsZip(arrayBuffer, 'sample_pianitchi_260.zip');

    expect(parsed.characterCodePrefix).toBe('c0260');
    expect(parsed.report.totalEntries).toBe(12);
    expect(parsed.report.totalDecodedSprites).toBe(51);
    expect(parsed.report.fixedSlotBasesVerified).toBe(true);
    expect(parsed.report.colorFormat).toBe('BGR565_BE');
    expect(parsed.report.offsetContainsFgBgSegments).toBe(false);
    expect(parsed.report.kPlacementFromTblK).toBe('background');

    expect(parsed.categories.B.sprites).toHaveLength(14);
    expect(parsed.categories.M.sprites).toHaveLength(19);
    expect(parsed.categories.A.sprites).toHaveLength(11);
    expect(parsed.categories.K.sprites).toHaveLength(7);

    // Verify B[0] Red/Yellow/Blue anchor detection
    const b0 = parsed.categories.B.sprites[0];
    expect(b0.anchors.redHeadA).toMatchObject({ x: 22, y: 17, hex: '#FF0000' });
    expect(b0.anchors.yellowEyesM).toMatchObject({ x: 22, y: 29, hex: '#FFFF00' });
    expect(b0.anchors.blueAccessoryK).toMatchObject({ x: 22, y: 37, hex: '#0000FF' });

    // Verify sleeping B[13] has Red & Yellow anchors and NO Blue anchor
    const b13 = parsed.categories.B.sprites[13];
    expect(b13.anchors.redHeadA).toMatchObject({ x: 14, y: 15 });
    expect(b13.anchors.yellowEyesM).toMatchObject({ x: 20, y: 15 });
    expect(b13.anchors.blueAccessoryK).toBeNull();
  });

  it('verifies index 0 chroma-key green (0x07E0) decodes to alpha 0 across all 51 sprites', async () => {
    const parsed = await parseMyMeetsZip(arrayBuffer, 'sample_pianitchi_260.zip');
    for (const cat of ['B', 'M', 'A', 'K'] as const) {
      for (const sprite of parsed.categories[cat].sprites) {
        expect(sprite.palette[0].rawUint16BE).toBe(CHROMA_KEY_BGR565);
        expect(sprite.palette[0].isChromaTransparent).toBe(true);
        expect(sprite.palette[0].a).toBe(0);
        const maxIdx = Math.max(...sprite.indices);
        expect(maxIdx).toBeLessThan(sprite.palette.length);
      }
    }
  });

  it('detects Tbl_K background / foreground / unknown signatures honestly', () => {
    expect(detectKPlacementFromTblK(new Uint8Array(TBL_K_BACK_SIGNATURE)).placement).toBe(
      'background'
    );
    expect(detectKPlacementFromTblK(new Uint8Array(TBL_K_FRONT_SIGNATURE)).placement).toBe(
      'foreground'
    );
    expect(detectKPlacementFromTblK(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])).placement).toBe(
      'unknown'
    );
  });

  it('decodes Big-Endian BGR565 accurately matching Hex Mate 1.2 & Butterflytchi BMPs', () => {
    expect(decodeBgr565BE(0x07e0).hex).toBe('#00FF00'); // Transparent green
    expect(decodeBgr565BE(0x001f).hex).toBe('#FF0000'); // Red anchor (Head A)
    expect(decodeBgr565BE(0x07ff).hex).toBe('#FFFF00'); // Yellow anchor (Eyes M)
    expect(decodeBgr565BE(0xf800).hex).toBe('#0000FF'); // Blue anchor (Accessory K)
    expect(decodeBgr565BE(0x6000).hex).toBe('#000063'); // Dark blue changeable outline
    expect(decodeBgr565BE(0xffff).hex).toBe('#FFFFFF'); // White
  });

  it('preserves raw Tbl_* bytes and explicitly reports unverified fields', async () => {
    const parsed = await parseMyMeetsZip(arrayBuffer, 'sample_pianitchi_260.zip');
    expect(parsed.categories.B.rawTblBytes?.length).toBe(228);
    expect(parsed.categories.M.rawTblBytes?.length).toBe(4);
    expect(parsed.categories.A.rawTblBytes?.length).toBe(12);
    expect(parsed.categories.K.rawTblBytes?.length).toBe(8);
    expect(parsed.report.unknownItems.some((u) => u.id === 'unknown-tbl-B')).toBe(true);
    expect(
      parsed.report.unknownItems.some((u) => u.id === 'unknown-firmware-composite-mapping')
    ).toBe(true);
    await expect(encodeMyMeetsZipPhase2(parsed, [])).rejects.toThrow(/第二階段/);
  });
});
