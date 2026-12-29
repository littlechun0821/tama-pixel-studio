import { getDefaultPoseName } from '../constants/posePresets';
import {
  DEFAULT_GENERAL_PALETTE,
  filterGeneralPalette,
} from '../constants/specialColors';
import {
  CATEGORY_KEYS,
  hexToRgba,
  rgbToHex,
  type CategoryKey,
  type ParsedMyMeetsArchive,
} from '../parser/mymeets';
import {
  CATEGORY_META,
  type CategoryWorkspace,
  type PixelFrame,
  type PixelLayer,
  type StoredRawArchive,
  type TamaProject,
} from '../types/studio';
import {
  createStandardBodyMarkers,
  stampReservedTopLeftStrip,
  type BodyMarkerConfig,
} from './bodyMarkers';
import { createDefaultCompositeMappings } from './compositeMapping';
import { clonePixels, createEmptyPixels } from './pixelOps';

/** General drawing swatches only (special inheritable & marker colors live in dedicated fixed zones) */
export const DEFAULT_STUDIO_PALETTE = [...DEFAULT_GENERAL_PALETTE];

export function createId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createBlankLayer(width: number, height: number, name = '圖層 1'): PixelLayer {
  return {
    id: createId('layer'),
    name,
    visible: true,
    opacity: 1,
    pixels: createEmptyPixels(width, height),
  };
}

export function createBlankFrame(
  width: number,
  height: number,
  name = '素材 [0]',
  initialPixels?: Uint8ClampedArray,
  poseName?: string,
  bodyMarkers?: BodyMarkerConfig
): PixelFrame {
  const layer = createBlankLayer(width, height, '底圖層');
  if (initialPixels) {
    layer.pixels = clonePixels(initialPixels);
  }
  if (bodyMarkers) {
    stampReservedTopLeftStrip(layer.pixels, width, height, bodyMarkers);
  }
  return {
    id: createId('frame'),
    name,
    poseName,
    width,
    height,
    layers: [layer],
    activeLayerId: layer.id,
    bodyMarkers: bodyMarkers
      ? {
          ...bodyMarkers,
          red: bodyMarkers.red ? { ...bodyMarkers.red } : null,
          yellow: bodyMarkers.yellow ? { ...bodyMarkers.yellow } : null,
          blue: bodyMarkers.blue ? { ...bodyMarkers.blue } : null,
          preservedTopLeftFills: { ...bodyMarkers.preservedTopLeftFills },
        }
      : undefined,
  };
}

export function cloneFrame(frame: PixelFrame, newName?: string, newPoseName?: string): PixelFrame {
  const clonedLayers: PixelLayer[] = frame.layers.map((layer) => ({
    ...layer,
    id: createId('layer'),
    pixels: clonePixels(layer.pixels),
  }));
  const activeIdx = Math.max(
    0,
    frame.layers.findIndex((l) => l.id === frame.activeLayerId)
  );
  return {
    id: createId('frame'),
    name: newName ?? `${frame.name} 複製`,
    poseName: newPoseName ?? (frame.poseName ? `${frame.poseName} 複製` : undefined),
    width: frame.width,
    height: frame.height,
    layers: clonedLayers,
    activeLayerId: clonedLayers[activeIdx]?.id ?? clonedLayers[0].id,
    bodyMarkers: frame.bodyMarkers
      ? {
          ...frame.bodyMarkers,
          red: frame.bodyMarkers.red ? { ...frame.bodyMarkers.red } : null,
          yellow: frame.bodyMarkers.yellow ? { ...frame.bodyMarkers.yellow } : null,
          blue: frame.bodyMarkers.blue ? { ...frame.bodyMarkers.blue } : null,
          preservedTopLeftFills: { ...frame.bodyMarkers.preservedTopLeftFills },
        }
      : undefined,
    sourceMeta: frame.sourceMeta
      ? {
          ...frame.sourceMeta,
          originalPalette: frame.sourceMeta.originalPalette.map((c) => ({ ...c })),
          trailingAlignmentPadding: new Uint8Array(frame.sourceMeta.trailingAlignmentPadding),
        }
      : undefined,
  };
}

export function createBlankWorkspace(
  category: CategoryKey,
  paletteOverride?: string[]
): CategoryWorkspace {
  const meta = CATEGORY_META[category];
  const bodyMarkers =
    category === 'B' ? createStandardBodyMarkers(meta.defaultWidth, meta.defaultHeight) : undefined;
  const frame = createBlankFrame(
    meta.defaultWidth,
    meta.defaultHeight,
    `${category}[0]`,
    undefined,
    getDefaultPoseName(category, 0),
    bodyMarkers
  );
  const general = filterGeneralPalette(paletteOverride ?? DEFAULT_STUDIO_PALETTE);
  return {
    category,
    frames: [frame],
    activeFrameIndex: 0,
    palette: general.length > 0 ? general : [...DEFAULT_STUDIO_PALETTE],
    viewState: {
      zoom: 10,
      panX: 0,
      panY: 0,
    },
    onionSkin: false,
    fps: 4,
  };
}

export function createBlankProject(name = '新角色專案'): TamaProject {
  const now = Date.now();
  const generalPalette = [...DEFAULT_STUDIO_PALETTE];
  const workspaces: Record<CategoryKey, CategoryWorkspace> = {
    B: createBlankWorkspace('B', generalPalette),
    M: createBlankWorkspace('M', generalPalette),
    A: createBlankWorkspace('A', generalPalette),
    K: createBlankWorkspace('K', generalPalette),
  };
  return {
    id: createId('proj'),
    name,
    createdAt: now,
    updatedAt: now,
    activeCategory: 'B',
    workspaces,
    generalPalette,
    compositeMappings: createDefaultCompositeMappings(workspaces, 'background'),
    kPlacement: 'unknown',
    colorFormatVersion: 'BGR565_BE',
    hasSourceArchive: false,
  };
}

/**
 * One-click clear ALL B / M / A / K canvases, layers, and frames in the current project,
 * restoring them to blank transparent canvases ready for fresh drawing.
 * Preserves project identity, imported ZIP reference, custom general palette, and fixed swatches.
 */
export function clearAllProjectCanvases(project: TamaProject): TamaProject {
  const preservedGeneral = filterGeneralPalette(
    project.generalPalette ?? project.workspaces[project.activeCategory]?.palette ?? DEFAULT_STUDIO_PALETTE
  );
  const finalGeneral = preservedGeneral.length > 0 ? preservedGeneral : [...DEFAULT_STUDIO_PALETTE];

  const workspaces = {} as Record<CategoryKey, CategoryWorkspace>;
  for (const cat of CATEGORY_KEYS) {
    const prevWs = project.workspaces[cat];
    const blankWs = createBlankWorkspace(cat, finalGeneral);
    workspaces[cat] = {
      ...blankWs,
      viewState: prevWs ? { ...prevWs.viewState } : blankWs.viewState,
      onionSkin: prevWs?.onionSkin ?? false,
      fps: prevWs?.fps ?? 4,
    };
  }

  return {
    ...project,
    updatedAt: Date.now(),
    workspaces,
    generalPalette: finalGeneral,
    compositeMappings: createDefaultCompositeMappings(
      workspaces,
      project.kPlacement ?? 'background'
    ),
  };
}

/**
 * Converts a decoded MyMeets archive into an editable TamaProject with independent
 * B[], M[], A[], K[] sprite arrays, default UI pose names, separated general palette,
 * and curated Composite Mapping states.
 */
export function createProjectFromMyMeetsArchive(
  parsed: ParsedMyMeetsArchive,
  projectName?: string
): { project: TamaProject; storedArchive: StoredRawArchive } {
  const now = Date.now();
  const projectId = createId('proj');
  const cleanName =
    projectName ||
    parsed.archiveName.replace(/\.zip$/i, '') ||
    (parsed.characterCodePrefix ? `MyMeets ${parsed.characterCodePrefix}` : '匯入角色');

  const workspaces = {} as Record<CategoryKey, CategoryWorkspace>;
  const combinedGeneralColors: string[] = [];

  for (const cat of CATEGORY_KEYS) {
    const catData = parsed.categories[cat];
    const rawCatPalette: string[] = [];

    const frames: PixelFrame[] = catData.sprites.map((sprite, idx) => {
      for (const c of sprite.palette) {
        if (!c.isChromaTransparent) {
          rawCatPalette.push(c.hex);
          combinedGeneralColors.push(c.hex);
        }
      }
      const editablePixels = clonePixels(sprite.rgba);
      let bodyMarkers: BodyMarkerConfig | undefined;

      if (cat === 'B') {
        const tl = sprite.anchors.topLeftFillPixels;
        const fillRed = tl[1] && !tl[1].isTransparent ? tl[1].hex : null;
        const fillYellow = tl[2] && !tl[2].isTransparent ? tl[2].hex : null;
        const fillBlue: string | 'TRANSPARENT' | null = tl[3]
          ? tl[3].isTransparent
            ? 'TRANSPARENT'
            : tl[3].hex
          : null;

        const std = createStandardBodyMarkers(sprite.header.width, sprite.header.height);
        const hasImportedAnchors = Boolean(
          sprite.anchors.redHeadA || sprite.anchors.yellowEyesM || sprite.anchors.blueAccessoryK
        );

        bodyMarkers = {
          verified: hasImportedAnchors || std.verified,
          red: sprite.anchors.redHeadA
            ? { x: sprite.anchors.redHeadA.x, y: sprite.anchors.redHeadA.y }
            : std.red,
          yellow: sprite.anchors.yellowEyesM
            ? { x: sprite.anchors.yellowEyesM.x, y: sprite.anchors.yellowEyesM.y }
            : std.yellow,
          blue: sprite.anchors.blueAccessoryK
            ? { x: sprite.anchors.blueAccessoryK.x, y: sprite.anchors.blueAccessoryK.y }
            : sprite.header.width === 36 && sprite.header.height === 30
            ? null
            : std.blue,
          preservedTopLeftFills: {
            red: fillRed,
            yellow: fillYellow,
            blue: fillBlue,
          },
          fromSourceArchive: hasImportedAnchors,
        };

        // Lift visual Red/Yellow/Blue anchor dots out of editable character canvas
        // by replacing them with their (1~3,0) fill color so the artist sees clean character art!
        // The encoder automatically re-injects them on export for 100% lossless round-trip.
        const replaceDot = (
          pt: { x: number; y: number } | null,
          fillHex: string | 'TRANSPARENT' | null
        ) => {
          if (!pt || !fillHex || fillHex === 'TRANSPARENT') return;
          const [r, g, b, a] = hexToRgba(fillHex);
          const off = (pt.y * sprite.header.width + pt.x) * 4;
          editablePixels[off] = r;
          editablePixels[off + 1] = g;
          editablePixels[off + 2] = b;
          editablePixels[off + 3] = a;
        };
        replaceDot(sprite.anchors.redHeadA, fillRed);
        replaceDot(sprite.anchors.yellowEyesM, fillYellow);
        replaceDot(sprite.anchors.blueAccessoryK, fillBlue);
      }

      const baseLayer: PixelLayer = {
        id: createId('layer'),
        name: '原檔像素層',
        visible: true,
        opacity: 1,
        pixels: editablePixels,
      };
      return {
        id: createId('frame'),
        name: `${cat}[${idx}]`,
        poseName: getDefaultPoseName(cat, idx),
        width: sprite.header.width,
        height: sprite.header.height,
        layers: [baseLayer],
        activeLayerId: baseLayer.id,
        bodyMarkers,
        sourceMeta: {
          globalOffset: sprite.globalOffset,
          relativeOffset: sprite.relativeOffset,
          headerUnknownBytes: [...sprite.header.unknownHeaderBytes],
          originalPalette: sprite.palette.map((c) => ({ ...c })),
          trailingAlignmentPadding: new Uint8Array(sprite.trailingAlignmentPadding),
        },
      };
    });

    const meta = CATEGORY_META[cat];
    const finalFrames =
      frames.length > 0
        ? frames
        : [
            createBlankFrame(
              meta.defaultWidth,
              meta.defaultHeight,
              `${cat}[0]`,
              undefined,
              getDefaultPoseName(cat, 0)
            ),
          ];

    const filteredCatPalette = filterGeneralPalette(rawCatPalette);
    workspaces[cat] = {
      category: cat,
      frames: finalFrames,
      activeFrameIndex: 0,
      palette: filteredCatPalette.length > 0 ? filteredCatPalette : [...DEFAULT_STUDIO_PALETTE],
      viewState: {
        zoom: 10,
        panX: 0,
        panY: 0,
      },
      onionSkin: false,
      fps: 4,
    };
  }

  const mergedGeneral = filterGeneralPalette([...combinedGeneralColors, ...DEFAULT_STUDIO_PALETTE]);

  const project: TamaProject = {
    id: projectId,
    name: cleanName,
    createdAt: now,
    updatedAt: now,
    activeCategory: 'B',
    workspaces,
    generalPalette: mergedGeneral.length > 0 ? mergedGeneral : [...DEFAULT_STUDIO_PALETTE],
    compositeMappings: createDefaultCompositeMappings(
      workspaces,
      parsed.report.kPlacementFromTblK
    ),
    kPlacement: parsed.report.kPlacementFromTblK,
    colorFormatVersion: 'BGR565_BE',
    hasSourceArchive: true,
    sourceArchiveName: parsed.archiveName,
  };

  const storedArchive: StoredRawArchive = {
    projectId,
    archiveName: parsed.archiveName,
    characterCodePrefix: parsed.characterCodePrefix,
    importedAt: now,
    rawZipBuffer: parsed.rawZipBuffer,
    rawEntries: parsed.rawEntries,
    report: parsed.report,
  };

  return { project, storedArchive };
}

/**
 * Automatically upgrades projects saved in IndexedDB before the RGB565 -> BGR565 fix
 * by swapping R <-> B channels across all layers, palettes, and sourceMeta palettes.
 */
export function migrateLegacyRgb565Project(project: TamaProject): TamaProject {
  if (project.colorFormatVersion === 'BGR565_BE') return project;
  if (!project.hasSourceArchive) {
    return { ...project, colorFormatVersion: 'BGR565_BE' };
  }

  const nextWorkspaces = {} as Record<CategoryKey, CategoryWorkspace>;
  for (const cat of CATEGORY_KEYS) {
    const ws = project.workspaces[cat];
    const nextFrames = ws.frames.map((frame, idx) => ({
      ...frame,
      poseName: frame.poseName ?? getDefaultPoseName(cat, idx),
      layers: frame.layers.map((layer) => {
        const swapped = new Uint8ClampedArray(layer.pixels.length);
        for (let i = 0; i < layer.pixels.length; i += 4) {
          swapped[i] = layer.pixels[i + 2];
          swapped[i + 1] = layer.pixels[i + 1];
          swapped[i + 2] = layer.pixels[i];
          swapped[i + 3] = layer.pixels[i + 3];
        }
        return { ...layer, pixels: swapped };
      }),
      sourceMeta: frame.sourceMeta
        ? {
            ...frame.sourceMeta,
            originalPalette: frame.sourceMeta.originalPalette.map((c) => ({
              ...c,
              r: c.b,
              b: c.r,
              hex: rgbToHex(c.b, c.g, c.r),
            })),
          }
        : undefined,
    }));

    const nextPalette = filterGeneralPalette(
      ws.palette.map((hex) => {
        const [r, g, b] = hexToRgba(hex);
        return rgbToHex(b, g, r);
      })
    );

    nextWorkspaces[cat] = {
      ...ws,
      frames: nextFrames,
      palette: nextPalette.length > 0 ? nextPalette : [...DEFAULT_STUDIO_PALETTE],
    };
  }

  return {
    ...project,
    workspaces: nextWorkspaces,
    generalPalette: filterGeneralPalette([
      ...(project.generalPalette ?? []),
      ...CATEGORY_KEYS.flatMap((c) => nextWorkspaces[c].palette),
    ]),
    colorFormatVersion: 'BGR565_BE',
    updatedAt: Date.now(),
  };
}
