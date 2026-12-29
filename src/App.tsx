import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BoxSelect,
  CheckCircle2,
  Crosshair,
  Download,
  Eraser,
  FileArchive,
  FlipHorizontal2,
  FolderOpen,
  Grid3X3,
  Hand,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Moon,
  PaintBucket,
  Palette,
  PenTool,
  Pencil,
  Pipette,
  Redo2,
  RotateCcw,
  Save,
  ShieldAlert,
  Sun,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { BmakMiniPreview } from './components/BmakMiniPreview';
import { ClearAllConfirmModal } from './components/ClearAllConfirmModal';
import { DrawingRulesPanel } from './components/DrawingRulesPanel';
import { ExportPreviewModal } from './components/ExportPreviewModal';
import { LayerPanel } from './components/LayerPanel';
import { OverviewWorkspace } from './components/OverviewWorkspace';
import { PalettePanel } from './components/PalettePanel';
import { PixelCanvas } from './components/PixelCanvas';
import { ProjectManagerModal } from './components/ProjectManagerModal';
import { TimelineBar } from './components/TimelineBar';
import { ZipExportModal } from './components/ZipExportModal';
import { ZipInspectorModal } from './components/ZipInspectorModal';
import { formatFramePoseLabel, getDefaultPoseName } from './constants/posePresets';
import {
  DEFAULT_GENERAL_PALETTE,
  filterGeneralPalette,
  isSpecialColorHex,
} from './constants/specialColors';
import {
  createStandardBodyMarkers,
  stampReservedTopLeftStrip,
} from './engine/bodyMarkers';
import {
  buildLayerOrderForKPlacement,
  createDefaultCompositeMappings,
  createZeroOffsets,
  type CompositeMappingState,
} from './engine/compositeMapping';
import {
  DEFAULT_COMPOSITE_PREVIEW_OPTIONS,
  type CompositeBackdrop,
  type CompositePreviewOptions,
} from './engine/compositeRenderer';
import { analyzeSpriteCompliance } from './engine/drawingRules';
import { clonePixels, createEmptyPixels } from './engine/pixelOps';
import {
  clearAllProjectCanvases,
  cloneFrame,
  createBlankFrame,
  createBlankLayer,
  createBlankProject,
  createId,
  createProjectFromMyMeetsArchive,
  migrateLegacyRgb565Project,
} from './engine/projectFactory';
import { useTheme } from './hooks/useTheme';
import {
  CATEGORY_KEYS,
  parseMyMeetsZip,
  type CategoryKey,
} from './parser/mymeets';
import {
  deleteProject,
  getLastProjectId,
  listProjects,
  loadProject,
  loadStoredArchive,
  saveProject,
  saveStoredArchive,
} from './storage/projectDb';
import {
  CATEGORY_META,
  type CategoryWorkspace,
  type DrawingTool,
  type PixelFrame,
  type PointerTelemetry,
  type ProjectSummary,
  type StoredRawArchive,
  type TamaProject,
  type WorkspaceViewState,
} from './types/studio';

type WorkspaceTab = CategoryKey | 'OVERVIEW';
type InspectorSubTab = 'palette' | 'layers' | 'rules';

interface HistoryBucket {
  past: PixelFrame[][];
  future: PixelFrame[][];
}

const MAX_HISTORY = 40;

function cloneFrameList(frames: PixelFrame[]): PixelFrame[] {
  return frames.map((f) => ({
    ...f,
    layers: f.layers.map((l) => ({
      ...l,
      pixels: clonePixels(l.pixels),
    })),
  }));
}

function createEmptyHistory(): Record<CategoryKey, HistoryBucket> {
  return {
    B: { past: [], future: [] },
    M: { past: [], future: [] },
    A: { past: [], future: [] },
    K: { past: [], future: [] },
  };
}

export const App: React.FC = () => {
  const { theme, toggleTheme } = useTheme();

  const [project, setProject] = useState<TamaProject>(() => createBlankProject('我的塔麻可吉角色'));
  const [storedArchive, setStoredArchive] = useState<StoredRawArchive | null>(null);
  const [projectsList, setProjectsList] = useState<ProjectSummary[]>([]);
  const [isHydrated, setIsHydrated] = useState(false);

  // Active workspace tab: B / M / A / K / OVERVIEW
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('B');
  const [inspectorTab, setInspectorTab] = useState<InspectorSubTab>('palette');

  // Composite Mapping state selection in Overview
  const [overviewStateIndex, setOverviewStateIndex] = useState<number>(0);
  const [overviewFps, setOverviewFps] = useState<number>(2);
  const [previewOptions, setPreviewOptions] = useState<CompositePreviewOptions>(
    DEFAULT_COMPOSITE_PREVIEW_OPTIONS
  );
  const [overviewBackdrop, setOverviewBackdrop] = useState<CompositeBackdrop>('checker');

  // Drawing tool state
  const [tool, setTool] = useState<DrawingTool>('pencil');
  const [activeColor, setActiveColor] = useState<string>('#000063');
  const [brushSize, setBrushSize] = useState<number>(1);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showAnchorGuides, setShowAnchorGuides] = useState<boolean>(true);
  const [mirrorX, setMirrorX] = useState<boolean>(false);
  const [pencilOnlyDraw, setPencilOnlyDraw] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(pointer: coarse)').matches ?? false;
  });

  // Live stroke buffer for real-time BMAK Mini Preview while dragging Apple Pencil
  const [liveDraft, setLiveDraft] = useState<{
    category: CategoryKey;
    frameIndex: number;
    layerId: string;
    pixels: Uint8ClampedArray;
  } | null>(null);

  // Playback & viewport fit triggers
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [fitNonce, setFitNonce] = useState<number>(0);

  // Per-category undo/redo history
  const [history, setHistory] = useState<Record<CategoryKey, HistoryBucket>>(createEmptyHistory);

  // Save indicator & telemetry
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const [telemetry, setTelemetry] = useState<PointerTelemetry>({
    pointerType: 'idle',
    pixelX: null,
    pixelY: null,
    pressure: null,
    activeTouches: 0,
  });

  // Modals
  const [zipModalOpen, setZipModalOpen] = useState(false);
  const [zipExportModalOpen, setZipExportModalOpen] = useState(false);
  const [projectsModalOpen, setProjectsModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [clearAllModalOpen, setClearAllModalOpen] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const autosaveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 2800);
  }, []);

  const refreshProjectsList = useCallback(async () => {
    try {
      const list = await listProjects();
      setProjectsList(list);
    } catch {
      // Ignore if IndexedDB unavailable
    }
  }, []);

  // Hydrate last saved project from IndexedDB on startup
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await listProjects();
        if (!active) return;
        setProjectsList(list);

        const lastId = getLastProjectId() ?? list[0]?.id ?? null;
        if (lastId) {
          const loaded = await loadProject(lastId);
          if (loaded && active) {
            let arch = await loadStoredArchive(loaded.id);
            const needsBgrMigration =
              loaded.hasSourceArchive && loaded.colorFormatVersion !== 'BGR565_BE';

            if (arch && arch.rawZipBuffer && arch.report?.colorFormat !== 'BGR565_BE') {
              try {
                const reparsed = await parseMyMeetsZip(arch.rawZipBuffer, arch.archiveName);
                arch = {
                  ...arch,
                  rawEntries: reparsed.rawEntries,
                  report: reparsed.report,
                };
                await saveStoredArchive(arch);
              } catch {
                // Keep existing stored archive if re-parse fails
              }
            }

            const migratedBase = needsBgrMigration ? migrateLegacyRgb565Project(loaded) : loaded;
            const kPlace =
              arch?.report?.kPlacementFromTblK ?? migratedBase.kPlacement ?? 'background';
            const mergedGeneral = filterGeneralPalette([
              ...(migratedBase.generalPalette ?? []),
              ...CATEGORY_KEYS.flatMap((c) => migratedBase.workspaces[c]?.palette ?? []),
              ...DEFAULT_GENERAL_PALETTE,
            ]);

            const withDefaults: TamaProject = {
              ...migratedBase,
              colorFormatVersion: 'BGR565_BE',
              kPlacement: kPlace,
              generalPalette:
                mergedGeneral.length > 0 ? mergedGeneral : [...DEFAULT_GENERAL_PALETTE],
              compositeMappings:
                migratedBase.compositeMappings && migratedBase.compositeMappings.length > 0
                  ? migratedBase.compositeMappings
                  : createDefaultCompositeMappings(migratedBase.workspaces, kPlace),
            };

            if (needsBgrMigration) {
              await saveProject(withDefaults);
              showToast('已自動修正舊專案 BGR565 色彩與定位點！');
            }

            setProject(withDefaults);
            setActiveTab(withDefaults.activeCategory);
            if (active) setStoredArchive(arch);
            setIsHydrated(true);
            setFitNonce((n) => n + 1);
            return;
          }
        }

        const initial = createBlankProject('我的塔麻可吉角色');
        await saveProject(initial);
        const updatedList = await listProjects();
        if (!active) return;
        setProject(initial);
        setProjectsList(updatedList);
        setIsHydrated(true);
        setFitNonce((n) => n + 1);
      } catch (err) {
        console.error('IndexedDB init failed:', err);
        if (active) setIsHydrated(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [showToast]);

  // Debounced auto-save to IndexedDB whenever project changes
  useEffect(() => {
    if (!isHydrated || !dirtyRef.current) return;
    setSaveState('dirty');

    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(async () => {
      setSaveState('saving');
      try {
        await saveProject(project);
        dirtyRef.current = false;
        setSaveState('saved');
        await refreshProjectsList();
      } catch (err) {
        console.error('Auto-save failed:', err);
        setSaveState('dirty');
      }
    }, 900);

    return () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [project, isHydrated, refreshProjectsList]);

  const activeCategory = project.activeCategory;
  const workspace = project.workspaces[activeCategory];
  const activeFrameIndex = Math.min(workspace.activeFrameIndex, workspace.frames.length - 1);
  const activeFrame = workspace.frames[activeFrameIndex] ?? workspace.frames[0];
  const previousFrame = activeFrameIndex > 0 ? workspace.frames[activeFrameIndex - 1] : null;

  const kPlacementFromTblK =
    project.kPlacement ?? storedArchive?.report.kPlacementFromTblK ?? 'unknown';

  const generalPalette = useMemo(() => {
    const raw =
      project.generalPalette && project.generalPalette.length > 0
        ? project.generalPalette
        : workspace.palette;
    const filtered = filterGeneralPalette(raw);
    return filtered.length > 0 ? filtered : [...DEFAULT_GENERAL_PALETTE];
  }, [project.generalPalette, workspace.palette]);

  const compositeMappings = useMemo(() => {
    if (project.compositeMappings && project.compositeMappings.length > 0) {
      return project.compositeMappings;
    }
    return createDefaultCompositeMappings(project.workspaces, kPlacementFromTblK);
  }, [project.compositeMappings, project.workspaces, kPlacementFromTblK]);

  const safeOverviewStateIndex = Math.max(
    0,
    Math.min(overviewStateIndex, compositeMappings.length - 1)
  );

  // Real-time drawing rules & compliance analysis on active frame (including live stroke!)
  const activeFrameWithLiveDraft = useMemo(() => {
    if (
      !liveDraft ||
      liveDraft.category !== activeCategory ||
      liveDraft.frameIndex !== activeFrameIndex
    ) {
      return activeFrame;
    }
    return {
      ...activeFrame,
      layers: activeFrame.layers.map((l) =>
        l.id === liveDraft.layerId ? { ...l, pixels: liveDraft.pixels } : l
      ),
    };
  }, [activeFrame, activeCategory, activeFrameIndex, liveDraft]);

  const activeCompliance = useMemo(
    () => analyzeSpriteCompliance(activeFrameWithLiveDraft, activeCategory),
    [activeFrameWithLiveDraft, activeCategory]
  );

  const complianceErrorCount = activeCompliance.issues.filter((i) => i.severity === 'error').length;
  const complianceWarnCount = activeCompliance.issues.filter(
    (i) => i.severity === 'warning'
  ).length;

  // Playback loop
  useEffect(() => {
    if (!isPlaying) return;
    if (activeTab === 'OVERVIEW') {
      if (compositeMappings.length <= 1) return;
      const intervalMs = Math.max(120, Math.round(1000 / Math.max(1, overviewFps)));
      const timer = window.setInterval(() => {
        setOverviewStateIndex((prev) => (prev + 1) % compositeMappings.length);
      }, intervalMs);
      return () => window.clearInterval(timer);
    }

    if (workspace.frames.length <= 1) return;
    const intervalMs = Math.max(80, Math.round(1000 / Math.max(1, workspace.fps)));
    const timer = window.setInterval(() => {
      setProject((prev) => {
        const ws = prev.workspaces[prev.activeCategory];
        const nextIdx = (ws.activeFrameIndex + 1) % ws.frames.length;
        return {
          ...prev,
          workspaces: {
            ...prev.workspaces,
            [prev.activeCategory]: {
              ...ws,
              activeFrameIndex: nextIdx,
            },
          },
        };
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, activeTab, compositeMappings.length, overviewFps, workspace.fps, workspace.frames.length]);

  const mutateCategoryWorkspace = useCallback(
    (
      cat: CategoryKey,
      updater: (ws: CategoryWorkspace) => CategoryWorkspace,
      recordUndo = true
    ) => {
      dirtyRef.current = true;
      setProject((prev) => {
        const currentWs = prev.workspaces[cat];
        if (recordUndo) {
          const snapshot = cloneFrameList(currentWs.frames);
          setHistory((h) => ({
            ...h,
            [cat]: {
              past: [...h[cat].past.slice(-(MAX_HISTORY - 1)), snapshot],
              future: [],
            },
          }));
        }
        const nextWs = updater(currentWs);
        return {
          ...prev,
          updatedAt: Date.now(),
          workspaces: {
            ...prev.workspaces,
            [cat]: nextWs,
          },
        };
      });
    },
    []
  );

  const mutateWorkspace = useCallback(
    (updater: (ws: CategoryWorkspace) => CategoryWorkspace, recordUndo = true) => {
      mutateCategoryWorkspace(project.activeCategory, updater, recordUndo);
    },
    [mutateCategoryWorkspace, project.activeCategory]
  );

  // Shared General Palette mutations (never alters fixed special swatches!)
  const updateGeneralPalette = useCallback((updater: (cur: string[]) => string[]) => {
    dirtyRef.current = true;
    setProject((prev) => {
      const current = filterGeneralPalette(
        prev.generalPalette ?? prev.workspaces[prev.activeCategory].palette
      );
      const next = filterGeneralPalette(updater(current));
      const finalList = next.length > 0 ? next : [...DEFAULT_GENERAL_PALETTE];
      return {
        ...prev,
        updatedAt: Date.now(),
        generalPalette: finalList,
      };
    });
  }, []);

  const handleAddGeneralColor = (hex: string) => {
    const upper = hex.toUpperCase();
    if (isSpecialColorHex(upper)) return;
    updateGeneralPalette((cur) => (cur.includes(upper) ? cur : [...cur, upper]));
    showToast(`已新增一般色票 ${upper}`);
  };

  const handleUpdateGeneralColor = (oldHex: string, nextHex: string) => {
    const oldUp = oldHex.toUpperCase();
    const nextUp = nextHex.toUpperCase();
    if (isSpecialColorHex(nextUp)) return;
    updateGeneralPalette((cur) => cur.map((c) => (c.toUpperCase() === oldUp ? nextUp : c)));
  };

  const handleDeleteGeneralColor = (hex: string) => {
    const upper = hex.toUpperCase();
    if (isSpecialColorHex(upper)) return;
    updateGeneralPalette((cur) => cur.filter((c) => c.toUpperCase() !== upper));
    showToast(`已刪除一般色票 ${upper}`);
  };

  // One-click Clear ALL BMAK canvases (after explicit confirmation)
  const handleConfirmClearAll = async () => {
    setIsPlaying(false);
    setLiveDraft(null);
    const cleared = clearAllProjectCanvases(project);
    dirtyRef.current = false;
    setHistory(createEmptyHistory());
    setProject(cleared);
    setOverviewStateIndex(0);
    setClearAllModalOpen(false);
    setFitNonce((n) => n + 1);
    setSaveState('saving');
    try {
      await saveProject(cleared);
      setSaveState('saved');
      await refreshProjectsList();
    } catch {
      setSaveState('dirty');
    }
    showToast('已清空 B / M / A / K 全部畫布，恢復為空白透明狀態（保留固定色票與設定）');
  };

  // Composite Mapping CRUD handlers
  const handleUpdateMapping = useCallback(
    (stateId: string, updater: (cur: CompositeMappingState) => CompositeMappingState) => {
      dirtyRef.current = true;
      setProject((prev) => {
        const list =
          prev.compositeMappings && prev.compositeMappings.length > 0
            ? prev.compositeMappings
            : createDefaultCompositeMappings(prev.workspaces, prev.kPlacement ?? 'background');
        return {
          ...prev,
          updatedAt: Date.now(),
          compositeMappings: list.map((m) => (m.id === stateId ? updater(m) : m)),
        };
      });
    },
    []
  );

  const handleAddCompositeState = () => {
    setIsPlaying(false);
    const kPlace = kPlacementFromTblK === 'foreground' ? 'foreground' : 'background';
    const newState: CompositeMappingState = {
      id: createId('state'),
      name: `自訂合成 #${compositeMappings.length + 1}`,
      group: 'custom',
      indices: {
        B: project.workspaces.B.frames.length > 0 ? 0 : null,
        M: project.workspaces.M.frames.length > 0 ? 0 : null,
        A: project.workspaces.A.frames.length > 0 ? 0 : null,
        K: project.workspaces.K.frames.length > 0 ? 0 : null,
      },
      kPlacement: kPlace,
      layerOrder: buildLayerOrderForKPlacement(kPlace),
      offsets: createZeroOffsets(),
      source: 'user_custom',
    };
    dirtyRef.current = true;
    const insertAt = safeOverviewStateIndex + 1;
    setProject((prev) => {
      const next = [...compositeMappings];
      next.splice(insertAt, 0, newState);
      return { ...prev, updatedAt: Date.now(), compositeMappings: next };
    });
    setOverviewStateIndex(insertAt);
    showToast(`已新增自訂合成狀態「${newState.name}」`);
  };

  const handleDuplicateCompositeState = () => {
    setIsPlaying(false);
    const cur = compositeMappings[safeOverviewStateIndex];
    if (!cur) return;
    const copy: CompositeMappingState = {
      ...cur,
      id: createId('state'),
      name: `${cur.name} 複製`,
      indices: { ...cur.indices },
      layerOrder: [...cur.layerOrder],
      offsets: {
        B: { ...cur.offsets.B },
        M: { ...cur.offsets.M },
        A: { ...cur.offsets.A },
        K: { ...cur.offsets.K },
      },
      source: 'user_custom',
    };
    dirtyRef.current = true;
    const insertAt = safeOverviewStateIndex + 1;
    setProject((prev) => {
      const next = [...compositeMappings];
      next.splice(insertAt, 0, copy);
      return { ...prev, updatedAt: Date.now(), compositeMappings: next };
    });
    setOverviewStateIndex(insertAt);
    showToast(`已複製合成狀態「${cur.name}」`);
  };

  const handleDeleteCompositeState = () => {
    setIsPlaying(false);
    if (compositeMappings.length <= 1) return;
    dirtyRef.current = true;
    setProject((prev) => {
      const next = compositeMappings.filter((_, i) => i !== safeOverviewStateIndex);
      return { ...prev, updatedAt: Date.now(), compositeMappings: next };
    });
    setOverviewStateIndex(Math.max(0, safeOverviewStateIndex - 1));
  };

  const handleResetDefaultMappings = () => {
    dirtyRef.current = true;
    const defaults = createDefaultCompositeMappings(project.workspaces, kPlacementFromTblK);
    setProject((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      compositeMappings: defaults,
    }));
    setOverviewStateIndex(0);
    showToast('已恢復預設合成映射表');
  };

  // Undo & Redo
  const canUndo = history[activeCategory].past.length > 0;
  const canRedo = history[activeCategory].future.length > 0;

  const handleUndo = useCallback(() => {
    const bucket = history[activeCategory];
    if (bucket.past.length === 0) return;
    const previousFrames = bucket.past[bucket.past.length - 1];
    const currentSnapshot = cloneFrameList(workspace.frames);

    setHistory((h) => ({
      ...h,
      [activeCategory]: {
        past: h[activeCategory].past.slice(0, -1),
        future: [currentSnapshot, ...h[activeCategory].future.slice(0, MAX_HISTORY - 1)],
      },
    }));

    dirtyRef.current = true;
    setProject((prev) => {
      const ws = prev.workspaces[activeCategory];
      const clampedIndex = Math.min(ws.activeFrameIndex, previousFrames.length - 1);
      return {
        ...prev,
        updatedAt: Date.now(),
        workspaces: {
          ...prev.workspaces,
          [activeCategory]: {
            ...ws,
            frames: cloneFrameList(previousFrames),
            activeFrameIndex: Math.max(0, clampedIndex),
          },
        },
      };
    });
  }, [activeCategory, history, workspace.frames]);

  const handleRedo = useCallback(() => {
    const bucket = history[activeCategory];
    if (bucket.future.length === 0) return;
    const nextFrames = bucket.future[0];
    const currentSnapshot = cloneFrameList(workspace.frames);

    setHistory((h) => ({
      ...h,
      [activeCategory]: {
        past: [...h[activeCategory].past.slice(-(MAX_HISTORY - 1)), currentSnapshot],
        future: h[activeCategory].future.slice(1),
      },
    }));

    dirtyRef.current = true;
    setProject((prev) => {
      const ws = prev.workspaces[activeCategory];
      const clampedIndex = Math.min(ws.activeFrameIndex, nextFrames.length - 1);
      return {
        ...prev,
        updatedAt: Date.now(),
        workspaces: {
          ...prev.workspaces,
          [activeCategory]: {
            ...ws,
            frames: cloneFrameList(nextFrames),
            activeFrameIndex: Math.max(0, clampedIndex),
          },
        },
      };
    });
  }, [activeCategory, history, workspace.frames]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleManualSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleUndo, handleRedo, project]);

  const handleManualSave = async () => {
    setSaveState('saving');
    try {
      await saveProject(project);
      dirtyRef.current = false;
      setSaveState('saved');
      await refreshProjectsList();
      showToast('已儲存專案至本機 IndexedDB');
    } catch (err) {
      setSaveState('dirty');
      showToast(`儲存失敗：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  // Switch between B / M / A / K / OVERVIEW
  const handleSelectWorkspaceTab = (tab: WorkspaceTab, explicitIdx?: number) => {
    setIsPlaying(false);
    setLiveDraft(null);

    if (tab === 'OVERVIEW') {
      if (explicitIdx !== undefined) {
        setOverviewStateIndex(Math.max(0, Math.min(explicitIdx, compositeMappings.length - 1)));
      }
      setActiveTab('OVERVIEW');
      return;
    }

    const targetWs = project.workspaces[tab];
    const desiredIdx = explicitIdx !== undefined ? explicitIdx : targetWs.activeFrameIndex;
    const clampedIdx = Math.max(0, Math.min(desiredIdx, targetWs.frames.length - 1));

    dirtyRef.current = true;
    setProject((prev) => ({
      ...prev,
      activeCategory: tab,
      workspaces: {
        ...prev.workspaces,
        [tab]: {
          ...prev.workspaces[tab],
          activeFrameIndex: clampedIdx,
        },
      },
    }));
    setActiveTab(tab);
    setFitNonce((n) => n + 1);
  };

  const handleViewStateChange = useCallback((nextView: WorkspaceViewState) => {
    setProject((prev) => {
      const cat = prev.activeCategory;
      return {
        ...prev,
        workspaces: {
          ...prev.workspaces,
          [cat]: {
            ...prev.workspaces[cat],
            viewState: nextView,
          },
        },
      };
    });
  }, []);

  const handleCommitLayerPixels = useCallback(
    (layerId: string, nextPixels: Uint8ClampedArray) => {
      setLiveDraft(null);
      mutateWorkspace((ws) => {
        const idx = Math.min(ws.activeFrameIndex, ws.frames.length - 1);
        const frames = ws.frames.map((f, fIdx) => {
          if (fIdx !== idx) return f;
          return {
            ...f,
            layers: f.layers.map((l) =>
              l.id === layerId ? { ...l, pixels: clonePixels(nextPixels) } : l
            ),
          };
        });
        return { ...ws, frames };
      }, true);
    },
    [mutateWorkspace]
  );

  const handleLiveDraftPixels = useCallback(
    (draft: { layerId: string; pixels: Uint8ClampedArray } | null) => {
      if (!draft) {
        setLiveDraft(null);
        return;
      }
      setLiveDraft({
        category: activeCategory,
        frameIndex: activeFrameIndex,
        layerId: draft.layerId,
        pixels: draft.pixels,
      });
    },
    [activeCategory, activeFrameIndex]
  );

  const handleClearActiveLayer = () => {
    const activeLayer =
      activeFrame.layers.find((l) => l.id === activeFrame.activeLayerId) ??
      activeFrame.layers[0];
    if (!activeLayer) return;
    const cleared = createEmptyPixels(activeFrame.width, activeFrame.height);
    // For B category base layer, clear only character artwork and preserve fixed (0~3,0) marker strip
    if (activeCategory === 'B' && activeFrame.layers[0]?.id === activeLayer.id) {
      const markers =
        activeFrame.bodyMarkers ??
        createStandardBodyMarkers(activeFrame.width, activeFrame.height);
      stampReservedTopLeftStrip(cleared, activeFrame.width, activeFrame.height, markers);
    }
    handleCommitLayerPixels(activeLayer.id, cleared);
    showToast(
      activeCategory === 'B'
        ? `已清空圖層「${activeLayer.name}」並保留系統固定標記格式（可復原）`
        : `已清空目前圖層「${activeLayer.name}」（可復原）`
    );
  };

  // Layer operations
  const handleSelectLayer = (layerId: string) => {
    mutateWorkspace(
      (ws) => ({
        ...ws,
        frames: ws.frames.map((f, idx) =>
          idx === activeFrameIndex ? { ...f, activeLayerId: layerId } : f
        ),
      }),
      false
    );
  };

  const handleAddLayer = () => {
    mutateWorkspace((ws) => {
      const target = ws.frames[activeFrameIndex];
      const newLayer = createBlankLayer(
        target.width,
        target.height,
        `圖層 ${target.layers.length + 1}`
      );
      return {
        ...ws,
        frames: ws.frames.map((f, idx) =>
          idx === activeFrameIndex
            ? {
                ...f,
                layers: [...f.layers, newLayer],
                activeLayerId: newLayer.id,
              }
            : f
        ),
      };
    }, true);
  };

  const handleDuplicateLayer = (layerId: string) => {
    mutateWorkspace((ws) => {
      const target = ws.frames[activeFrameIndex];
      const srcIdx = target.layers.findIndex((l) => l.id === layerId);
      if (srcIdx === -1) return ws;
      const src = target.layers[srcIdx];
      const copy = {
        ...src,
        id: createId('layer'),
        name: `${src.name} 複製`,
        pixels: clonePixels(src.pixels),
      };
      const nextLayers = [...target.layers];
      nextLayers.splice(srcIdx + 1, 0, copy);
      return {
        ...ws,
        frames: ws.frames.map((f, idx) =>
          idx === activeFrameIndex
            ? { ...f, layers: nextLayers, activeLayerId: copy.id }
            : f
        ),
      };
    }, true);
  };

  const handleDeleteLayer = (layerId: string) => {
    mutateWorkspace((ws) => {
      const target = ws.frames[activeFrameIndex];
      if (target.layers.length <= 1) return ws;
      const nextLayers = target.layers.filter((l) => l.id !== layerId);
      const nextActive =
        target.activeLayerId === layerId
          ? nextLayers[nextLayers.length - 1].id
          : target.activeLayerId;
      return {
        ...ws,
        frames: ws.frames.map((f, idx) =>
          idx === activeFrameIndex
            ? { ...f, layers: nextLayers, activeLayerId: nextActive }
            : f
        ),
      };
    }, true);
  };

  const handleToggleLayerVisibility = (layerId: string) => {
    mutateWorkspace((ws) => ({
      ...ws,
      frames: ws.frames.map((f, idx) =>
        idx === activeFrameIndex
          ? {
              ...f,
              layers: f.layers.map((l) =>
                l.id === layerId ? { ...l, visible: !l.visible } : l
              ),
            }
          : f
      ),
    }), true);
  };

  const handleRenameLayer = (layerId: string, nextName: string) => {
    mutateWorkspace((ws) => ({
      ...ws,
      frames: ws.frames.map((f, idx) =>
        idx === activeFrameIndex
          ? {
              ...f,
              layers: f.layers.map((l) =>
                l.id === layerId ? { ...l, name: nextName } : l
              ),
            }
          : f
      ),
    }), false);
  };

  const handleMoveLayer = (layerId: string, direction: 'up' | 'down') => {
    mutateWorkspace((ws) => {
      const target = ws.frames[activeFrameIndex];
      const idx = target.layers.findIndex((l) => l.id === layerId);
      if (idx === -1) return ws;
      const swapWith = direction === 'up' ? idx + 1 : idx - 1;
      if (swapWith < 0 || swapWith >= target.layers.length) return ws;
      const nextLayers = [...target.layers];
      [nextLayers[idx], nextLayers[swapWith]] = [nextLayers[swapWith], nextLayers[idx]];
      return {
        ...ws,
        frames: ws.frames.map((f, fIdx) =>
          fIdx === activeFrameIndex ? { ...f, layers: nextLayers } : f
        ),
      };
    }, true);
  };

  // Independent sprite & UI-only poseName operations
  const handleSelectFrame = (index: number) => {
    setIsPlaying(false);
    setLiveDraft(null);
    mutateWorkspace((ws) => ({ ...ws, activeFrameIndex: index }), false);
  };

  const handleChangePoseName = (index: number, nextPoseName: string) => {
    mutateWorkspace(
      (ws) => ({
        ...ws,
        frames: ws.frames.map((f, i) => (i === index ? { ...f, poseName: nextPoseName } : f)),
      }),
      false
    );
  };

  const handleAddFrame = () => {
    setIsPlaying(false);
    mutateWorkspace((ws) => {
      const cur = ws.frames[activeFrameIndex];
      const newIdx = activeFrameIndex + 1;
      const bodyMarkers =
        ws.category === 'B' ? createStandardBodyMarkers(cur.width, cur.height) : undefined;
      const newFrame = createBlankFrame(
        cur.width,
        cur.height,
        `${ws.category}[${ws.frames.length}]`,
        undefined,
        getDefaultPoseName(ws.category, ws.frames.length),
        bodyMarkers
      );
      const nextFrames = [...ws.frames];
      nextFrames.splice(newIdx, 0, newFrame);
      return {
        ...ws,
        frames: nextFrames,
        activeFrameIndex: newIdx,
      };
    }, true);
  };

  const handleDuplicateFrame = () => {
    setIsPlaying(false);
    mutateWorkspace((ws) => {
      const cur = ws.frames[activeFrameIndex];
      const curPose = cur.poseName ?? getDefaultPoseName(ws.category, activeFrameIndex);
      const copy = cloneFrame(cur, `${ws.category}[${ws.frames.length}]`, `${curPose} 複製`);
      const nextFrames = [...ws.frames];
      nextFrames.splice(activeFrameIndex + 1, 0, copy);
      return {
        ...ws,
        frames: nextFrames,
        activeFrameIndex: activeFrameIndex + 1,
      };
    }, true);
  };

  const handleDeleteFrame = () => {
    setIsPlaying(false);
    mutateWorkspace((ws) => {
      if (ws.frames.length <= 1) return ws;
      const nextFrames = ws.frames.filter((_, i) => i !== activeFrameIndex);
      return {
        ...ws,
        frames: nextFrames,
        activeFrameIndex: Math.max(0, Math.min(activeFrameIndex, nextFrames.length - 1)),
      };
    }, true);
  };

  // Import MyMeets ZIP buffer
  const importZipBuffer = async (buffer: ArrayBuffer, fileName: string) => {
    setIsImporting(true);
    setImportError(null);
    try {
      const parsed = await parseMyMeetsZip(buffer, fileName);
      const { project: nextProj, storedArchive: nextArch } =
        createProjectFromMyMeetsArchive(parsed);

      await saveProject(nextProj);
      await saveStoredArchive(nextArch);
      await refreshProjectsList();

      dirtyRef.current = false;
      setHistory(createEmptyHistory());
      setLiveDraft(null);
      setProject(nextProj);
      setStoredArchive(nextArch);
      setOverviewStateIndex(0);
      setSaveState('saved');
      setFitNonce((n) => n + 1);
      showToast(`成功以 BGR565 解碼 ${parsed.report.totalDecodedSprites} 張獨立素材！`);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'ZIP 解析失敗，請確認檔案格式');
    } finally {
      setIsImporting(false);
    }
  };

  const handleImportZipFile = async (file: File) => {
    const buf = await file.arrayBuffer();
    await importZipBuffer(buf, file.name);
  };

  const handleLoadBuiltInSample = async () => {
    setIsImporting(true);
    setImportError(null);
    try {
      const res = await fetch('./samples/sample_pianitchi_260.zip');
      if (!res.ok) throw new Error('找不到內建測試樣本檔案');
      const buf = await res.arrayBuffer();
      await importZipBuffer(buf, '鋼琴吉260（MyMeets 樣本）.zip');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '載入測試樣本失敗');
      setIsImporting(false);
    }
  };

  // Project Management
  const handleCreateBlankProject = async () => {
    const blank = createBlankProject(`新角色 ${projectsList.length + 1}`);
    await saveProject(blank);
    await refreshProjectsList();
    dirtyRef.current = false;
    setHistory(createEmptyHistory());
    setLiveDraft(null);
    setProject(blank);
    setStoredArchive(null);
    setOverviewStateIndex(0);
    setSaveState('saved');
    setProjectsModalOpen(false);
    setFitNonce((n) => n + 1);
    showToast('已建立空白透明角色專案（已預載固定色票）');
  };

  const handleOpenProject = async (projectId: string) => {
    const loaded = await loadProject(projectId);
    if (!loaded) return;
    let arch = await loadStoredArchive(projectId);
    const needsBgrMigration =
      loaded.hasSourceArchive && loaded.colorFormatVersion !== 'BGR565_BE';

    if (arch && arch.rawZipBuffer && arch.report?.colorFormat !== 'BGR565_BE') {
      try {
        const reparsed = await parseMyMeetsZip(arch.rawZipBuffer, arch.archiveName);
        arch = { ...arch, rawEntries: reparsed.rawEntries, report: reparsed.report };
        await saveStoredArchive(arch);
      } catch {
        // Keep existing archive
      }
    }

    const migratedBase = needsBgrMigration ? migrateLegacyRgb565Project(loaded) : loaded;
    const kPlace = arch?.report?.kPlacementFromTblK ?? migratedBase.kPlacement ?? 'background';
    const mergedGeneral = filterGeneralPalette([
      ...(migratedBase.generalPalette ?? []),
      ...CATEGORY_KEYS.flatMap((c) => migratedBase.workspaces[c]?.palette ?? []),
      ...DEFAULT_GENERAL_PALETTE,
    ]);
    const withDefaults: TamaProject = {
      ...migratedBase,
      colorFormatVersion: 'BGR565_BE',
      kPlacement: kPlace,
      generalPalette: mergedGeneral.length > 0 ? mergedGeneral : [...DEFAULT_GENERAL_PALETTE],
      compositeMappings:
        migratedBase.compositeMappings && migratedBase.compositeMappings.length > 0
          ? migratedBase.compositeMappings
          : createDefaultCompositeMappings(migratedBase.workspaces, kPlace),
    };
    if (needsBgrMigration) {
      await saveProject(withDefaults);
    }
    dirtyRef.current = false;
    setHistory(createEmptyHistory());
    setLiveDraft(null);
    setProject(withDefaults);
    setStoredArchive(arch);
    setOverviewStateIndex(0);
    setSaveState('saved');
    setFitNonce((n) => n + 1);
    showToast(
      needsBgrMigration
        ? `已開啟並自動修正「${withDefaults.name}」的 BGR565 色彩與定位點`
        : `已開啟專案「${withDefaults.name}」`
    );
  };

  const handleDeleteProject = async (projectId: string) => {
    await deleteProject(projectId);
    const updated = await listProjects();
    setProjectsList(updated);
    if (projectId === project.id && updated.length > 0) {
      await handleOpenProject(updated[0].id);
    }
  };

  const handleZoomStep = (delta: number) => {
    const nextZoom = Math.max(2, Math.min(40, workspace.viewState.zoom + delta));
    handleViewStateChange({ ...workspace.viewState, zoom: nextZoom });
  };

  const tools: Array<{ id: DrawingTool; label: string; icon: React.ReactNode }> = [
    { id: 'pencil', label: '畫筆', icon: <Pencil size={20} /> },
    { id: 'eraser', label: '橡皮擦', icon: <Eraser size={20} /> },
    { id: 'fill', label: '填色', icon: <PaintBucket size={20} /> },
    { id: 'eyedropper', label: '吸管', icon: <Pipette size={20} /> },
    { id: 'select', label: '選取', icon: <BoxSelect size={20} /> },
    { id: 'pan', label: '移動', icon: <Hand size={20} /> },
  ];

  const activePoseLabel = formatFramePoseLabel(
    activeCategory,
    activeFrameIndex,
    activeFrame.poseName
  );

  return (
    <div className="studio-shell">
      {/* Top Bar */}
      <header className="top-bar">
        <div className="top-left">
          <div className="brand-pill">
            <span className="brand-dot" />
            <span className="brand-name hide-md">Tama Pixel</span>
          </div>

          <button
            type="button"
            className="top-btn icon-only"
            onClick={() => {
              void refreshProjectsList();
              setProjectsModalOpen(true);
            }}
            title={`切換或管理角色專案 (${projectsList.length || 1})`}
            aria-label="專案管理"
          >
            <FolderOpen size={17} />
          </button>

          <input
            className="project-title-input"
            value={project.name}
            onChange={(e) => {
              dirtyRef.current = true;
              setProject((prev) => ({ ...prev, name: e.target.value }));
            }}
            aria-label="專案名稱"
          />
        </div>

        {/* Primary Workspace Navigation: B / M / A / K / 總覽 */}
        <nav className="workspace-nav" aria-label="主要工作區切換">
          {CATEGORY_KEYS.map((cat) => {
            const active = activeTab === cat;
            return (
              <button
                key={cat}
                type="button"
                className={`ws-nav-btn ${active ? 'active' : ''}`}
                style={
                  active
                    ? {
                        borderColor: CATEGORY_META[cat].accentColor,
                        color: CATEGORY_META[cat].accentColor,
                      }
                    : undefined
                }
                onClick={() => handleSelectWorkspaceTab(cat)}
              >
                {cat}
              </button>
            );
          })}
          <button
            type="button"
            className={`ws-nav-btn overview-tab ${activeTab === 'OVERVIEW' ? 'active' : ''}`}
            onClick={() => handleSelectWorkspaceTab('OVERVIEW')}
          >
            <Layers size={15} />
            <span>總覽</span>
          </button>
        </nav>

        <div className="top-right">
          <div className="undo-redo-group">
            <button
              type="button"
              className="top-btn icon-only"
              disabled={!canUndo}
              onClick={handleUndo}
              title="復原 (Ctrl/Cmd+Z)"
              aria-label="復原"
            >
              <Undo2 size={18} />
            </button>
            <button
              type="button"
              className="top-btn icon-only"
              disabled={!canRedo}
              onClick={handleRedo}
              title="重做 (Ctrl/Cmd+Shift+Z)"
              aria-label="重做"
            >
              <Redo2 size={18} />
            </button>
          </div>

          <button
            type="button"
            className="top-btn icon-only theme-toggle-btn"
            onClick={toggleTheme}
            title={theme === 'dark' ? '切換至日間模式' : '切換至夜間模式'}
            aria-label={theme === 'dark' ? '切換至日間模式' : '切換至夜間模式'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <button
            type="button"
            className="top-btn danger-soft"
            onClick={() => setClearAllModalOpen(true)}
            title="一鍵清空整個專案的 B / M / A / K 全部畫布內容"
          >
            <RotateCcw size={15} />
            <span className="hide-md">一鍵清空</span>
          </button>

          <button
            type="button"
            className="top-btn"
            onClick={() => setZipModalOpen(true)}
            title="匯入 MyMeets 人物 ZIP 與檢視解析報告"
          >
            <FileArchive size={16} />
            <span className="hide-sm">{storedArchive ? '匯入/報告' : '匯入 ZIP'}</span>
          </button>

          <button
            type="button"
            className="top-btn accent"
            onClick={() => setZipExportModalOpen(true)}
            title="匯出 MyMeets 12 檔二進位 ZIP 與實機測試紀錄"
          >
            <Download size={16} />
            <span>匯出 ZIP</span>
          </button>

          <button
            type="button"
            className="top-btn icon-only"
            onClick={() => setExportModalOpen(true)}
            title="PNG 預覽輸出"
            aria-label="PNG 預覽輸出"
          >
            <ImageIcon size={17} />
          </button>

          <button
            type="button"
            className={`top-btn ${saveState === 'dirty' ? 'dirty' : ''}`}
            onClick={() => void handleManualSave()}
            title="儲存專案至本機 IndexedDB"
          >
            <Save size={16} />
            <span className="hide-md">
              {saveState === 'saving'
                ? '儲存中'
                : saveState === 'dirty'
                ? '儲存*'
                : '已儲存'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Body */}
      {activeTab === 'OVERVIEW' ? (
        <OverviewWorkspace
          workspaces={project.workspaces}
          mappings={compositeMappings}
          activeStateIndex={safeOverviewStateIndex}
          kPlacementFromTblK={kPlacementFromTblK}
          isPlaying={isPlaying}
          fps={overviewFps}
          previewOptions={previewOptions}
          backdrop={overviewBackdrop}
          onSelectStateIndex={(idx) => {
            setIsPlaying(false);
            setOverviewStateIndex(idx);
          }}
          onUpdateMapping={handleUpdateMapping}
          onAddCompositeState={handleAddCompositeState}
          onDuplicateCompositeState={handleDuplicateCompositeState}
          onDeleteCompositeState={handleDeleteCompositeState}
          onResetDefaultMappings={handleResetDefaultMappings}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onChangeFps={setOverviewFps}
          onChangePreviewOptions={setPreviewOptions}
          onChangeBackdrop={setOverviewBackdrop}
          onQuickEditSprite={(cat, spriteIdx) => handleSelectWorkspaceTab(cat, spriteIdx)}
        />
      ) : (
        <>
          <div className="studio-main">
            {/* Left Vertical Toolbar */}
            <aside className="left-toolbar" aria-label="繪圖工具列">
              <div className="tool-group">
                {tools.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`tool-btn ${tool === t.id ? 'active' : ''}`}
                    onClick={() => setTool(t.id)}
                    title={t.label}
                    aria-label={t.label}
                  >
                    {t.icon}
                    <span className="tool-label">{t.label}</span>
                  </button>
                ))}
              </div>

              <div className="toolbar-sep" />

              {/* Brush Size */}
              <div className="brush-size-group" title="筆刷像素大小">
                {[1, 2, 3].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`size-btn ${brushSize === sz ? 'active' : ''}`}
                    onClick={() => setBrushSize(sz)}
                  >
                    {sz}px
                  </button>
                ))}
              </div>

              <div className="toolbar-sep" />

              {/* Canvas Helpers */}
              <div className="tool-group">
                <button
                  type="button"
                  className={`tool-btn ${showGrid ? 'active-soft' : ''}`}
                  onClick={() => setShowGrid((v) => !v)}
                  title="顯示／隱藏像素格線"
                >
                  <Grid3X3 size={19} />
                  <span className="tool-label">格線</span>
                </button>

                {activeCategory === 'B' && (
                  <button
                    type="button"
                    className={`tool-btn ${showAnchorGuides ? 'active-soft' : ''}`}
                    onClick={() => setShowAnchorGuides((v) => !v)}
                    title="顯示／隱藏 紅(眼睛)・黃(頭部)・藍(背部) 定位點輔助線"
                  >
                    <Crosshair size={19} />
                    <span className="tool-label">定位線</span>
                  </button>
                )}

                <button
                  type="button"
                  className={`tool-btn ${mirrorX ? 'active-pink' : ''}`}
                  onClick={() => setMirrorX((v) => !v)}
                  title="開關水平鏡像繪製"
                >
                  <FlipHorizontal2 size={19} />
                  <span className="tool-label">鏡像</span>
                </button>

                <button
                  type="button"
                  className={`tool-btn ${pencilOnlyDraw ? 'active-soft' : ''}`}
                  onClick={() => setPencilOnlyDraw((v) => !v)}
                  title={
                    pencilOnlyDraw
                      ? '目前：僅 Apple Pencil 繪圖，單指平移畫布（點擊切換）'
                      : '目前：Apple Pencil 與手指皆可繪圖，雙指縮放平移（點擊切換）'
                  }
                >
                  <PenTool size={19} />
                  <span className="tool-label">{pencilOnlyDraw ? '僅筆繪' : '指筆繪'}</span>
                </button>

                <button
                  type="button"
                  className="tool-btn danger"
                  onClick={handleClearActiveLayer}
                  title="清空目前單一圖層（可復原）"
                >
                  <Trash2 size={19} />
                  <span className="tool-label">清圖層</span>
                </button>
              </div>
            </aside>

            {/* Center Pixel Canvas Stage + Live Corner BMAK Preview + Live Rule Pill */}
            <main className="center-stage">
              <PixelCanvas
                frame={activeFrame}
                previousFrame={previousFrame}
                tool={tool}
                activeColor={activeColor}
                brushSize={brushSize}
                showGrid={showGrid}
                showAnchorGuides={showAnchorGuides}
                isBodyCategory={activeCategory === 'B'}
                mirrorX={mirrorX}
                onionSkin={workspace.onionSkin}
                pencilOnlyDraw={pencilOnlyDraw}
                viewState={workspace.viewState}
                onViewStateChange={handleViewStateChange}
                onCommitLayerPixels={handleCommitLayerPixels}
                onLiveDraftPixels={handleLiveDraftPixels}
                onPickColor={(hex) => {
                  setActiveColor(hex);
                  setTool('pencil');
                  showToast(`已吸取顏色 ${hex}`);
                }}
                onTelemetryChange={setTelemetry}
                fitRequestNonce={fitNonce}
                theme={theme}
              />

              {/* Top-left Pose & Real-time Compliance Quick Pill */}
              <div className="canvas-hud top-left">
                <span className="hud-pose-badge">
                  {activeCategory} {activePoseLabel}
                </span>
                <button
                  type="button"
                  className={`hud-rule-pill ${
                    complianceErrorCount > 0
                      ? 'error'
                      : complianceWarnCount > 0
                      ? 'warn'
                      : 'ok'
                  }`}
                  onClick={() => setInspectorTab('rules')}
                  title="點擊檢視詳細繪圖規範與即時警告"
                >
                  {complianceErrorCount > 0 ? (
                    <>
                      <ShieldAlert size={13} />
                      <span>{complianceErrorCount} 項規範錯誤</span>
                    </>
                  ) : complianceWarnCount > 0 ? (
                    <>
                      <AlertTriangle size={13} />
                      <span>{complianceWarnCount} 項提醒</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={13} />
                      <span>
                        {activeCompliance.totalColorCount}/{activeCompliance.maxTotalColors} 色正常
                      </span>
                    </>
                  )}
                </button>
              </div>

              {/* Top-right Corner Live BMAK Overall Preview */}
              <BmakMiniPreview
                workspaces={project.workspaces}
                mappings={compositeMappings}
                activeCategory={activeCategory}
                activeFrameIndex={activeFrameIndex}
                kPlacement={kPlacementFromTblK}
                liveStrokeOverride={liveDraft}
                onOpenFullOverview={(stateIdx) => handleSelectWorkspaceTab('OVERVIEW', stateIdx)}
              />

              {/* Bottom-left Zoom Controls */}
              <div className="canvas-hud bottom-left">
                <button
                  type="button"
                  className="hud-btn"
                  onClick={() => handleZoomStep(-2)}
                  title="縮小畫布"
                  aria-label="縮小畫布"
                >
                  <ZoomOut size={17} />
                </button>
                <span className="hud-zoom-val">{Math.round(workspace.viewState.zoom * 100)}%</span>
                <button
                  type="button"
                  className="hud-btn"
                  onClick={() => handleZoomStep(2)}
                  title="放大畫布"
                  aria-label="放大畫布"
                >
                  <ZoomIn size={17} />
                </button>
                <button
                  type="button"
                  className="hud-btn"
                  onClick={() => setFitNonce((n) => n + 1)}
                  title="置中並符合視窗"
                  aria-label="置中並符合視窗"
                >
                  <Maximize2 size={16} />
                </button>
              </div>

              {/* Bottom-right Coordinate & Apple Pencil Telemetry */}
              <div className="canvas-hud bottom-right">
                <span className="hud-tag">
                  {activeCategory} {activePoseLabel} · {activeFrame.width}×{activeFrame.height}
                </span>
                <span className="hud-tag">
                  {telemetry.pixelX !== null && telemetry.pixelY !== null
                    ? `(${telemetry.pixelX}, ${telemetry.pixelY})`
                    : '(--, --)'}
                </span>
                <span className="hud-tag">
                  {telemetry.pointerType === 'pen'
                    ? `Pencil${
                        telemetry.pressure !== null && telemetry.pressure > 0
                          ? ` P:${telemetry.pressure.toFixed(2)}`
                          : ''
                      }`
                    : telemetry.pointerType === 'touch'
                    ? `Touch (${telemetry.activeTouches})`
                    : telemetry.pointerType === 'mouse'
                    ? 'Mouse'
                    : 'Ready'}
                </span>
              </div>
            </main>

            {/* Right Inspector: Compact B/M/A/K + 3-Tab Palette / Layers / Guidelines & Checker */}
            <aside className="right-inspector studio-inspector-wide">
              <section className="inspector-section compact-cat-section">
                <div className="category-grid">
                  {CATEGORY_KEYS.map((cat) => {
                    const meta = CATEGORY_META[cat];
                    const ws = project.workspaces[cat];
                    const active = cat === activeCategory;
                    return (
                      <button
                        key={cat}
                        type="button"
                        className={`category-pill compact ${active ? 'active' : ''}`}
                        style={
                          active
                            ? {
                                borderColor: meta.accentColor,
                                boxShadow: `0 0 0 1px ${meta.accentColor}55`,
                              }
                            : undefined
                        }
                        onClick={() => handleSelectWorkspaceTab(cat)}
                      >
                        <span className="cat-letter" style={{ color: meta.accentColor }}>
                          {cat}
                        </span>
                        <span className="cat-count">{ws.frames.length} 張</span>
                      </button>
                    );
                  })}
                </div>

                {/* 3-Tab Switcher inside Right Inspector so Palette, Layers, and Rules each get generous touch room */}
                <div className="inspector-subtabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === 'palette'}
                    className={`inspector-subtab-btn ${inspectorTab === 'palette' ? 'active' : ''}`}
                    onClick={() => setInspectorTab('palette')}
                  >
                    <Palette size={14} />
                    <span>色票</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === 'layers'}
                    className={`inspector-subtab-btn ${inspectorTab === 'layers' ? 'active' : ''}`}
                    onClick={() => setInspectorTab('layers')}
                  >
                    <Layers size={14} />
                    <span>圖層 ({activeFrame.layers.length})</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === 'rules'}
                    className={`inspector-subtab-btn ${inspectorTab === 'rules' ? 'active' : ''} ${
                      complianceErrorCount > 0 ? 'has-err' : complianceWarnCount > 0 ? 'has-warn' : ''
                    }`}
                    onClick={() => setInspectorTab('rules')}
                  >
                    <ShieldAlert size={14} />
                    <span>規範</span>
                    {(complianceErrorCount > 0 || complianceWarnCount > 0) && (
                      <span className="subtab-count-dot">
                        {complianceErrorCount || complianceWarnCount}
                      </span>
                    )}
                  </button>
                </div>
              </section>

              <div className="inspector-scroll-body">
                {inspectorTab === 'palette' && (
                  <PalettePanel
                    category={activeCategory}
                    generalPalette={generalPalette}
                    activeColor={activeColor}
                    isEraserActive={tool === 'eraser'}
                    userOpaqueColorsInFrame={activeCompliance.opaqueColorCount}
                    maxUserOpaqueColors={activeCompliance.maxOpaqueColors}
                    totalColorsInFrame={activeCompliance.totalColorCount}
                    maxTotalColors={activeCompliance.maxTotalColors}
                    bodyMarkersVerified={activeCompliance.bodyMarkersVerified}
                    onSelectColor={(hex) => {
                      setActiveColor(hex);
                      if (tool === 'eraser' || tool === 'eyedropper') setTool('pencil');
                    }}
                    onAddGeneralColor={handleAddGeneralColor}
                    onUpdateGeneralColor={handleUpdateGeneralColor}
                    onDeleteGeneralColor={handleDeleteGeneralColor}
                  />
                )}

                {inspectorTab === 'layers' && (
                  <LayerPanel
                    frame={activeFrame}
                    onSelectLayer={handleSelectLayer}
                    onAddLayer={handleAddLayer}
                    onDuplicateLayer={handleDuplicateLayer}
                    onDeleteLayer={handleDeleteLayer}
                    onToggleVisibility={handleToggleLayerVisibility}
                    onRenameLayer={handleRenameLayer}
                    onMoveLayer={handleMoveLayer}
                  />
                )}

                {inspectorTab === 'rules' && (
                  <DrawingRulesPanel
                    category={activeCategory}
                    kPlacement={kPlacementFromTblK}
                    compliance={activeCompliance}
                  />
                )}
              </div>
            </aside>
          </div>

          {/* Bottom Timeline with Frame Pose Names (#01｜站立) */}
          <TimelineBar
            category={activeCategory}
            frames={workspace.frames}
            activeFrameIndex={activeFrameIndex}
            isPlaying={isPlaying}
            fps={workspace.fps}
            onionSkin={workspace.onionSkin}
            onSelectFrame={handleSelectFrame}
            onChangePoseName={handleChangePoseName}
            onAddFrame={handleAddFrame}
            onDuplicateFrame={handleDuplicateFrame}
            onDeleteFrame={handleDeleteFrame}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            onChangeFps={(fps) => mutateWorkspace((ws) => ({ ...ws, fps }), false)}
            onToggleOnionSkin={() =>
              mutateWorkspace((ws) => ({ ...ws, onionSkin: !ws.onionSkin }), false)
            }
          />
        </>
      )}

      {/* Modals */}
      <ClearAllConfirmModal
        isOpen={clearAllModalOpen}
        projectName={project.name}
        onCancel={() => setClearAllModalOpen(false)}
        onConfirm={() => void handleConfirmClearAll()}
      />

      <ZipInspectorModal
        isOpen={zipModalOpen}
        report={storedArchive?.report ?? null}
        isImporting={isImporting}
        importError={importError}
        onClose={() => setZipModalOpen(false)}
        onImportFile={(file) => void handleImportZipFile(file)}
        onLoadBuiltInSample={() => void handleLoadBuiltInSample()}
      />

      <ZipExportModal
        isOpen={zipExportModalOpen}
        project={project}
        storedArchive={storedArchive}
        onClose={() => setZipExportModalOpen(false)}
        onNotify={showToast}
      />

      <ProjectManagerModal
        isOpen={projectsModalOpen}
        projects={projectsList}
        currentProjectId={project.id}
        onClose={() => setProjectsModalOpen(false)}
        onCreateBlank={() => void handleCreateBlankProject()}
        onOpenProject={(id) => void handleOpenProject(id)}
        onDeleteProject={(id) => void handleDeleteProject(id)}
      />

      <ExportPreviewModal
        isOpen={exportModalOpen}
        project={project}
        activeCategory={activeCategory}
        activeFrame={activeFrame}
        onClose={() => setExportModalOpen(false)}
        onOpenZipExport={() => setZipExportModalOpen(true)}
      />

      {toastMessage && <div className="studio-toast">{toastMessage}</div>}
    </div>
  );
};

export default App;
