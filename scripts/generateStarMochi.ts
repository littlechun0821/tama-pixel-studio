import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_COMPOSITE_PREVIEW_OPTIONS,
  renderCompositeByMapping,
} from '../src/engine/compositeRenderer';
import { createEmptyPixels, setPixel } from '../src/engine/pixelOps';
import {
  createBlankFrame,
  createBlankProject,
  createId,
} from '../src/engine/projectFactory';
import {
  buildMyMeetsZip,
  hexToRgba,
  parseMyMeetsZip,
  runPreExportChecks,
} from '../src/parser/mymeets';
import type { PixelFrame, StoredRawArchive } from '../src/types/studio';

// Verified Meets/ON BGR565-safe colors
const COL = {
  OUTLINE: '#000063', // 0x6000 changeable dark-blue outline
  BODY: '#DEDBC5', // 0xC6DB inheritable cream body
  BODY_HI: '#EFEFDE', // 0xDF7D inheritable highlight
  BODY_SH: '#ADAA94', // 0x9555 inheritable shadow
  RED_A: '#FF0000', // 0x001F Head A anchor
  YEL_M: '#FFFF00', // 0x07FF Eyes M anchor
  BLU_K: '#0000FF', // 0xF800 Accessory K anchor
  WHITE: '#FFFFFF',
  PINK: '#FF739C',
  MINT: '#6BE6C2',
  MINT_DK: '#28A88C',
  SKY: '#73C2FF',
  SKY_DK: '#387CE6',
  GOLD: '#FFD64A',
  GOLD_DK: '#E69820',
  TEAR: '#5CE6FF',
};

function px(buf: Uint8ClampedArray, w: number, h: number, x: number, y: number, hex: string) {
  setPixel(buf, w, h, Math.round(x), Math.round(y), hexToRgba(hex));
}

function fillEllipse(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fillHex: string,
  outlineHex?: string
) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 1.0) {
        px(buf, w, h, x, y, fillHex);
      }
    }
  }
  if (outlineHex) {
    // Crisp 1px outline around filled pixels
    const copy = new Uint8ClampedArray(buf);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        if (copy[idx + 3] === 0) continue;
        const isEdge =
          x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          copy[(y * w + (x - 1)) * 4 + 3] === 0 ||
          copy[(y * w + (x + 1)) * 4 + 3] === 0 ||
          copy[((y - 1) * w + x) * 4 + 3] === 0 ||
          copy[((y + 1) * w + x) * 4 + 3] === 0;
        if (isEdge) {
          px(buf, w, h, x, y, outlineHex);
        }
      }
    }
  }
}

function drawStar(buf: Uint8ClampedArray, w: number, h: number, cx: number, cy: number, color: string, outline?: string) {
  const pts = [
    [0, -2],
    [-1, -1], [0, -1], [1, -1],
    [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0],
    [-1, 1], [0, 1], [1, 1],
    [-1, 2], [1, 2],
  ];
  if (outline) {
    for (const [dx, dy] of pts) {
      for (const [ox, oy] of [[-1,0],[1,0],[0,-1],[0,1]]) {
        px(buf, w, h, cx + dx + ox, cy + dy + oy, outline);
      }
    }
  }
  for (const [dx, dy] of pts) {
    px(buf, w, h, cx + dx, cy + dy, color);
  }
}

function makeFrame(name: string, w: number, h: number, draw: (buf: Uint8ClampedArray) => void): PixelFrame {
  const buf = createEmptyPixels(w, h);
  draw(buf);
  const f = createBlankFrame(w, h, name, buf);
  f.id = createId('sm_f');
  return f;
}

// =========================================================
// 1. Draw B (Body — 14 sprites: 9x 44x50, 4x 30x36, 1x 36x30)
// =========================================================
function buildBodySprites(): PixelFrame[] {
  const sprites: PixelFrame[] = [];

  // B[0..8]: 44x50
  for (let i = 0; i < 9; i++) {
    sprites.push(
      makeFrame(`B[${i}]`, 44, 50, (buf) => {
        const bounce = i === 4 ? 1 : i === 6 || i === 7 ? 2 : 0;
        const shiftX = i === 8 ? -2 : i >= 4 && i <= 7 ? -1 : 0;
        const cx = 22 + shiftX;

        // Round mochi head
        fillEllipse(buf, 44, 50, cx, 26 + bounce, 14, 11.5, COL.BODY);
        // Highlight crescent on forehead
        fillEllipse(buf, 44, 50, cx - 3, 20 + bounce, 6, 3, COL.BODY_HI);

        // Chubby body & mint scarf tunic
        fillEllipse(buf, 44, 50, cx, 42 + bounce, 8.5, 6.5, COL.MINT);
        // Gold star emblem on chest
        px(buf, 44, 50, cx, 41 + bounce, COL.GOLD);
        px(buf, 44, 50, cx - 1, 42 + bounce, COL.GOLD);
        px(buf, 44, 50, cx, 42 + bounce, COL.GOLD);
        px(buf, 44, 50, cx + 1, 42 + bounce, COL.GOLD);
        px(buf, 44, 50, cx, 43 + bounce, COL.GOLD);

        // Little arms (raise arms on happy/cry poses i=1,3)
        const armY = i === 1 || i === 3 ? 38 + bounce : 42 + bounce;
        fillEllipse(buf, 44, 50, cx - 10, armY, 3, 2.2, COL.BODY);
        if (i !== 8) {
          fillEllipse(buf, 44, 50, cx + 10, armY, 3, 2.2, COL.BODY);
        }

        // Little feet
        const footL = i === 1 || i === 5 ? 46 : 47;
        const footR = i === 4 ? 46 : 47;
        fillEllipse(buf, 44, 50, cx - 4, footL, 2.5, 2, COL.BODY_SH);
        fillEllipse(buf, 44, 50, cx + 4, footR, 2.5, 2, COL.BODY_SH);

        // 1px dark-blue changeable outline around whole silhouette
        const snap = new Uint8ClampedArray(buf);
        for (let y = 1; y < 49; y++) {
          for (let x = 1; x < 43; x++) {
            if (snap[(y * 44 + x) * 4 + 3] === 0) continue;
            const edge =
              snap[(y * 44 + (x - 1)) * 4 + 3] === 0 ||
              snap[(y * 44 + (x + 1)) * 4 + 3] === 0 ||
              snap[((y - 1) * 44 + x) * 4 + 3] === 0 ||
              snap[((y + 1) * 44 + x) * 4 + 3] === 0;
            if (edge) px(buf, 44, 50, x, y, COL.OUTLINE);
          }
        }

        // Cute mouth variations
        const my = 33 + bounce;
        const mx = i === 8 ? cx - 6 : cx;
        if (i === 1 || i === 5) {
          // Happy open smile
          for (let dx = -2; dx <= 2; dx++) px(buf, 44, 50, mx + dx, my, COL.OUTLINE);
          for (let dx = -1; dx <= 1; dx++) px(buf, 44, 50, mx + dx, my + 1, COL.PINK);
          px(buf, 44, 50, mx, my + 2, COL.OUTLINE);
        } else if (i === 2) {
          // Sad frown
          px(buf, 44, 50, mx - 2, my + 1, COL.OUTLINE);
          px(buf, 44, 50, mx - 1, my, COL.OUTLINE);
          px(buf, 44, 50, mx, my, COL.OUTLINE);
          px(buf, 44, 50, mx + 1, my, COL.OUTLINE);
          px(buf, 44, 50, mx + 2, my + 1, COL.OUTLINE);
        } else if (i === 3 || i === 6) {
          // Surprised O mouth
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              px(buf, 44, 50, mx + dx, my + dy, dx === 0 && dy === 0 ? COL.PINK : COL.OUTLINE);
            }
          }
        } else {
          // Gentle smile ◡
          px(buf, 44, 50, mx - 2, my, COL.OUTLINE);
          px(buf, 44, 50, mx - 1, my + 1, COL.OUTLINE);
          px(buf, 44, 50, mx, my + 1, COL.OUTLINE);
          px(buf, 44, 50, mx + 1, my + 1, COL.OUTLINE);
          px(buf, 44, 50, mx + 2, my, COL.OUTLINE);
        }

        // Top-left anchor fill colors (0,0)=transparent, (1..3,0)=body fill
        px(buf, 44, 50, 1, 0, COL.BODY);
        px(buf, 44, 50, 2, 0, COL.BODY);
        px(buf, 44, 50, 3, 0, COL.BODY);

        // Exact Red (A), Yellow (M), Blue (K) anchor pixels
        px(buf, 44, 50, 22, 17 + bounce, COL.RED_A);
        px(buf, 44, 50, 22, 29 + bounce, COL.YEL_M);
        px(buf, 44, 50, 22, 37 + bounce, COL.BLU_K);
      })
    );
  }

  // B[9..12]: 30x36 medium poses
  for (let i = 9; i <= 12; i++) {
    sprites.push(
      makeFrame(`B[${i}]`, 30, 36, (buf) => {
        const cx = 15;
        fillEllipse(buf, 30, 36, cx, 19, 9.5, 8, COL.BODY);
        fillEllipse(buf, 30, 36, cx - 2, 15, 4, 2, COL.BODY_HI);
        fillEllipse(buf, 30, 36, cx, 30, 6, 4.5, COL.MINT);
        px(buf, 30, 36, cx, 30, COL.GOLD);
        const snap = new Uint8ClampedArray(buf);
        for (let y = 1; y < 35; y++) {
          for (let x = 1; x < 29; x++) {
            if (snap[(y * 30 + x) * 4 + 3] === 0) continue;
            const edge =
              snap[(y * 30 + (x - 1)) * 4 + 3] === 0 ||
              snap[(y * 30 + (x + 1)) * 4 + 3] === 0 ||
              snap[((y - 1) * 30 + x) * 4 + 3] === 0 ||
              snap[((y + 1) * 30 + x) * 4 + 3] === 0;
            if (edge) px(buf, 30, 36, x, y, COL.OUTLINE);
          }
        }
        // Smile
        px(buf, 30, 36, 14, 24, COL.OUTLINE);
        px(buf, 30, 36, 15, 24, COL.OUTLINE);
        px(buf, 30, 36, 16, 24, COL.OUTLINE);
        // Top-left fills + anchors
        px(buf, 30, 36, 1, 0, COL.BODY);
        px(buf, 30, 36, 2, 0, COL.BODY);
        px(buf, 30, 36, 3, 0, COL.BODY);
        px(buf, 30, 36, 15, 13, COL.RED_A);
        px(buf, 30, 36, 15, 21, COL.YEL_M);
        px(buf, 30, 36, 15, 27, COL.BLU_K);
      })
    );
  }

  // B[13]: 36x30 sleeping lying down (Red + Yellow anchors only)
  sprites.push(
    makeFrame('B[13]', 36, 30, (buf) => {
      fillEllipse(buf, 36, 30, 19, 16, 8, 8.5, COL.BODY);
      fillEllipse(buf, 36, 30, 29, 16, 5, 5, COL.MINT);
      const snap = new Uint8ClampedArray(buf);
      for (let y = 1; y < 29; y++) {
        for (let x = 1; x < 35; x++) {
          if (snap[(y * 36 + x) * 4 + 3] === 0) continue;
          const edge =
            snap[(y * 36 + (x - 1)) * 4 + 3] === 0 ||
            snap[(y * 36 + (x + 1)) * 4 + 3] === 0 ||
            snap[((y - 1) * 36 + x) * 4 + 3] === 0 ||
            snap[((y + 1) * 36 + x) * 4 + 3] === 0;
          if (edge) px(buf, 36, 30, x, y, COL.OUTLINE);
        }
      }
      px(buf, 36, 30, 1, 0, COL.BODY);
      px(buf, 36, 30, 2, 0, COL.BODY);
      px(buf, 36, 30, 3, 0, COL.BODY);
      px(buf, 36, 30, 14, 15, COL.RED_A);
      px(buf, 36, 30, 20, 15, COL.YEL_M);
    })
  );

  return sprites;
}

// =========================================================
// 2. Draw M (Eyes — 19 sprites: 15x 44x16, 3x 30x10, 1x 10x30, <=8 colors, NO grays!)
// =========================================================
function buildEyeSprites(): PixelFrame[] {
  const sprites: PixelFrame[] = [];

  const drawEyePair = (
    buf: Uint8ClampedArray,
    w: number,
    h: number,
    lx: number,
    rx: number,
    cy: number,
    style: string
  ) => {
    const eyes = style === 'profile' ? [lx] : [lx, rx];
    for (const ex of eyes) {
      if (style === 'blink' || style === 'calm') {
        for (let dx = -2; dx <= 2; dx++) px(buf, w, h, ex + dx, cy + (Math.abs(dx) === 2 ? 1 : 0), COL.OUTLINE);
      } else if (style === 'happy-arc') {
        for (let dx = -2; dx <= 2; dx++) px(buf, w, h, ex + dx, cy + (Math.abs(dx) === 2 ? 1 : -1), COL.OUTLINE);
      } else if (style === 'star') {
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (Math.abs(dx) + Math.abs(dy) <= 3) px(buf, w, h, ex + dx, cy + dy, COL.OUTLINE);
          }
        }
        px(buf, w, h, ex, cy - 1, COL.GOLD);
        px(buf, w, h, ex - 1, cy, COL.GOLD);
        px(buf, w, h, ex, cy, COL.WHITE);
        px(buf, w, h, ex + 1, cy, COL.GOLD);
        px(buf, w, h, ex, cy + 1, COL.GOLD);
      } else if (style === 'dizzy') {
        for (let dx = -2; dx <= 2; dx++) px(buf, w, h, ex + dx, cy - 2, COL.OUTLINE);
        for (let dx = -2; dx <= 2; dx++) px(buf, w, h, ex + dx, cy + 2, COL.OUTLINE);
        for (let dy = -1; dy <= 1; dy++) px(buf, w, h, ex - 2, cy + dy, COL.OUTLINE);
        for (let dy = -1; dy <= 1; dy++) px(buf, w, h, ex + 2, cy + dy, COL.OUTLINE);
        px(buf, w, h, ex, cy, COL.OUTLINE);
      } else {
        // Classic cute sparkling round Tamagotchi eye
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (Math.abs(dx) === 2 && Math.abs(dy) === 2) continue;
            px(buf, w, h, ex + dx, cy + dy, COL.OUTLINE);
          }
        }
        px(buf, w, h, ex - 1, cy - 1, COL.WHITE);
        px(buf, w, h, ex + 1, cy + 1, COL.WHITE);
        if (style === 'sad') {
          px(buf, w, h, ex, cy + 3, COL.TEAR);
        }
      }
      // Rosy pink cheeks
      px(buf, w, h, ex - 1, cy + 4, COL.PINK);
      px(buf, w, h, ex, cy + 4, COL.PINK);
      px(buf, w, h, ex + 1, cy + 4, COL.PINK);
    }
    if (style === 'blush') {
      for (let x = lx + 3; x <= rx - 3; x += 2) {
        px(buf, w, h, x, cy + 2, COL.PINK);
      }
    }
  };

  const styles = [
    'normal', 'blink', 'blush', 'star', 'sad',
    'calm', 'happy-arc', 'normal', 'dizzy', 'sad',
    'normal', 'normal', 'blink', 'happy-arc', 'profile',
  ];

  for (let i = 0; i < 15; i++) {
    const isSide = i >= 11 && i <= 13;
    const lx = i === 14 ? 13 : isSide ? 13 : 15;
    const rx = isSide ? 26 : 29;
    sprites.push(
      makeFrame(`M[${i}]`, 44, 16, (buf) => {
        drawEyePair(buf, 44, 16, lx, rx, 8, styles[i]);
      })
    );
  }

  // M[15..17]: 30x10 medium eyes
  for (let i = 15; i <= 17; i++) {
    sprites.push(
      makeFrame(`M[${i}]`, 30, 10, (buf) => {
        const shift = i === 17 ? -1 : 0;
        for (const ex of [10 + shift, 20 + shift]) {
          px(buf, 30, 10, ex, 4, COL.OUTLINE);
          px(buf, 30, 10, ex + 1, 4, COL.OUTLINE);
          px(buf, 30, 10, ex, 5, COL.OUTLINE);
          px(buf, 30, 10, ex + 1, 5, COL.WHITE);
          px(buf, 30, 10, ex, 7, COL.PINK);
          px(buf, 30, 10, ex + 1, 7, COL.PINK);
        }
      })
    );
  }

  // M[18]: 10x30 sleeping eye
  sprites.push(
    makeFrame('M[18]', 10, 30, (buf) => {
      for (let dy = -1; dy <= 1; dy++) px(buf, 10, 30, 5, 16 + dy, COL.OUTLINE);
      px(buf, 10, 30, 6, 16, COL.PINK);
    })
  );

  return sprites;
}

// =========================================================
// 3. Draw A (Headgear — 11 sprites: 7x 44x38, 3x 30x26, 1x 26x30, <=12 colors)
//    Cute sky-blue star beret with golden star badge & tiny pom-pom!
// =========================================================
function buildHeadSprites(): PixelFrame[] {
  const sprites: PixelFrame[] = [];

  for (let i = 0; i < 7; i++) {
    sprites.push(
      makeFrame(`A[${i}]`, 44, 38, (buf) => {
        const shiftX = i === 6 ? -2 : i >= 4 ? -1 : 0;
        const cx = 22 + shiftX;
        const yOff = i === 2 ? 2 : i === 3 ? -1 : 0;

        // Sky-blue beret dome sitting cleanly over B's forehead (y=8..18)
        fillEllipse(buf, 44, 38, cx, 13 + yOff, 14, 5.5, COL.SKY, COL.OUTLINE);
        // Little beret stem & golden pom-pom on top
        fillEllipse(buf, 44, 38, cx, 6 + yOff, 3, 2.5, COL.GOLD, COL.OUTLINE);
        // Darker blue ribbon band along bottom edge
        for (let x = cx - 12; x <= cx + 12; x++) {
          px(buf, 44, 38, x, 17 + yOff, COL.SKY_DK);
          px(buf, 44, 38, x, 18 + yOff, COL.OUTLINE);
        }
        // Golden star badge on right side of beret
        drawStar(buf, 44, 38, cx + 6, 12 + yOff, COL.GOLD, COL.OUTLINE);

        // Extra happy floating sparkles on A[1] and A[6]
        if (i === 1 || i === 6) {
          drawStar(buf, 44, 38, 8, 7, COL.GOLD, COL.OUTLINE);
          drawStar(buf, 44, 38, 36, 7, COL.PINK, COL.OUTLINE);
        }
      })
    );
  }

  // A[7..9]: 30x26 medium beret
  for (let i = 7; i <= 9; i++) {
    sprites.push(
      makeFrame(`A[${i}]`, 30, 26, (buf) => {
        fillEllipse(buf, 30, 26, 15, 9, 9, 3.8, COL.SKY, COL.OUTLINE);
        fillEllipse(buf, 30, 26, 15, 4, 2, 1.8, COL.GOLD, COL.OUTLINE);
        px(buf, 30, 26, 19, 9, COL.GOLD);
      })
    );
  }

  // A[10]: 26x30 sleeping beret (rotated on left side of head)
  sprites.push(
    makeFrame('A[10]', 26, 30, (buf) => {
      fillEllipse(buf, 26, 30, 10, 16, 4.5, 9, COL.SKY, COL.OUTLINE);
      fillEllipse(buf, 26, 30, 5, 16, 2, 2.5, COL.GOLD, COL.OUTLINE);
    })
  );

  return sprites;
}

// =========================================================
// 4. Draw K (Back / Accessory — 7 sprites: 4x 44x26, 3x 30x18, <=12 colors)
//    Floating pastel angel-cloud wings + twinkling stars on both sides!
// =========================================================
function buildAccessorySprites(): PixelFrame[] {
  const sprites: PixelFrame[] = [];

  for (let i = 0; i < 4; i++) {
    sprites.push(
      makeFrame(`K[${i}]`, 44, 26, (buf) => {
        const dy = i % 2 === 1 ? -1 : 0;
        // Left & right cute pastel mint/white mini wings + stars
        fillEllipse(buf, 44, 26, 6, 18 + dy, 4.5, 3, COL.WHITE, COL.OUTLINE);
        fillEllipse(buf, 44, 26, 38, 18 + dy, 4.5, 3, COL.WHITE, COL.OUTLINE);
        drawStar(buf, 44, 26, 5, 10 - dy, COL.GOLD, COL.OUTLINE);
        drawStar(buf, 44, 26, 39, 10 - dy, COL.PINK, COL.OUTLINE);
      })
    );
  }

  for (let i = 4; i <= 6; i++) {
    sprites.push(
      makeFrame(`K[${i}]`, 30, 18, (buf) => {
        fillEllipse(buf, 30, 18, 4, 12, 3, 2, COL.WHITE, COL.OUTLINE);
        fillEllipse(buf, 30, 18, 26, 12, 3, 2, COL.WHITE, COL.OUTLINE);
        px(buf, 30, 18, 4, 7, COL.GOLD);
        px(buf, 30, 18, 26, 7, COL.PINK);
      })
    );
  }

  return sprites;
}

async function main() {
  // Load universal Tbl_B/M/A/K templates from verified sample_pianitchi_260.zip
  const sampleBuf = readFileSync(resolve('tests/fixtures/sample_pianitchi_260.zip'));
  const sampleArr = sampleBuf.buffer.slice(
    sampleBuf.byteOffset,
    sampleBuf.byteOffset + sampleBuf.byteLength
  );
  const parsedTemplate = await parseMyMeetsZip(sampleArr, 'template.zip');

  const project = createBlankProject('StarMochi');
  project.hasSourceArchive = true;
  project.kPlacement = 'background';
  project.workspaces.B.frames = buildBodySprites();
  project.workspaces.M.frames = buildEyeSprites();
  project.workspaces.A.frames = buildHeadSprites();
  project.workspaces.K.frames = buildAccessorySprites();

  const storedArchive: StoredRawArchive = {
    projectId: project.id,
    archiveName: 'template.zip',
    characterCodePrefix: 'c0248',
    importedAt: Date.now(),
    rawZipBuffer: parsedTemplate.rawZipBuffer,
    rawEntries: parsedTemplate.rawEntries,
    report: parsedTemplate.report,
  };

  const options = {
    characterName: 'StarMochi',
    characterId: '0248',
    folderName: 'StarMochi248-MyMeets',
  };

  const checks = runPreExportChecks(project, storedArchive, options);
  console.log('Pre-export canExport:', checks.canExport);
  for (const c of checks.checks) {
    console.log(`  [${c.status.toUpperCase()}] ${c.label}: ${c.message}`);
    if (c.details?.length) console.log('    details:', c.details.join(' | '));
  }
  if (!checks.canExport) {
    throw new Error('Pre-export checks failed!');
  }

  const exported = await buildMyMeetsZip(project, storedArchive, options);
  const reDecoded = await parseMyMeetsZip(exported.arrayBuffer, exported.zipFileName);
  console.log('Round-trip decoded sprites:', reDecoded.report.totalDecodedSprites);
  console.log('Fixed slots verified:', reDecoded.report.fixedSlotBasesVerified);
  console.log('K placement from Tbl_K:', reDecoded.report.kPlacementFromTblK);

  // Verify composite preview renders cleanly
  const comp = renderCompositeByMapping(
    project.workspaces,
    project.compositeMappings![0],
    DEFAULT_COMPOSITE_PREVIEW_OPTIONS
  );
  console.log('Composite idle:', comp.width, 'x', comp.height, 'anchors:', comp.detectedAnchors);

  // Save to public/samples/ AND scratch for user download
  mkdirSync(resolve('public/samples'), { recursive: true });
  const outPublic = resolve('public/samples/StarMochi248-MyMeets.zip');
  writeFileSync(outPublic, Buffer.from(exported.arrayBuffer));
  console.log('Wrote:', outPublic, exported.zipByteSize, 'bytes');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
