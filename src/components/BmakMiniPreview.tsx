import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Layers, Maximize2 } from 'lucide-react';
import {
  buildLayerOrderForKPlacement,
  createZeroOffsets,
  type CompositeMappingState,
} from '../engine/compositeMapping';
import {
  DEFAULT_COMPOSITE_PREVIEW_OPTIONS,
  renderCompositeByMapping,
} from '../engine/compositeRenderer';
import { isFrameEmpty } from '../engine/drawingRules';
import { CATEGORY_KEYS, type CategoryKey, type KLayerPlacement } from '../parser/mymeets';
import { CATEGORY_META, type CategoryWorkspace } from '../types/studio';

interface BmakMiniPreviewProps {
  workspaces: Record<CategoryKey, CategoryWorkspace>;
  mappings: CompositeMappingState[];
  activeCategory: CategoryKey;
  activeFrameIndex: number;
  kPlacement: KLayerPlacement;
  /** Live in-progress stroke pixels for active layer so preview updates continuously while drawing */
  liveStrokeOverride: {
    category: CategoryKey;
    frameIndex: number;
    layerId: string;
    pixels: Uint8ClampedArray;
  } | null;
  onOpenFullOverview: (stateIndex?: number) => void;
}

export const BmakMiniPreview: React.FC<BmakMiniPreviewProps> = ({
  workspaces,
  mappings,
  activeCategory,
  activeFrameIndex,
  kPlacement,
  liveStrokeOverride,
  onOpenFullOverview,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Build effective workspaces applying live stroke override without mutating state
  const effectiveWorkspaces = useMemo(() => {
    if (!liveStrokeOverride) return workspaces;
    const { category, frameIndex, layerId, pixels } = liveStrokeOverride;
    const ws = workspaces[category];
    if (!ws || !ws.frames[frameIndex]) return workspaces;
    return {
      ...workspaces,
      [category]: {
        ...ws,
        frames: ws.frames.map((f, fIdx) =>
          fIdx === frameIndex
            ? {
                ...f,
                layers: f.layers.map((l) => (l.id === layerId ? { ...l, pixels } : l)),
              }
            : f
        ),
      },
    };
  }, [workspaces, liveStrokeOverride]);

  // Match the composite state corresponding to currently edited (activeCategory, activeFrameIndex)
  const { activeMapping, matchedStateIndex } = useMemo(() => {
    const foundIdx = mappings.findIndex((m) => m.indices[activeCategory] === activeFrameIndex);
    if (foundIdx !== -1) {
      return { activeMapping: mappings[foundIdx], matchedStateIndex: foundIdx };
    }
    const kPlace: 'background' | 'foreground' =
      kPlacement === 'foreground' ? 'foreground' : 'background';
    const fallback: CompositeMappingState = {
      id: 'mini-dynamic',
      name: `${activeCategory}[${activeFrameIndex}] 預覽`,
      group: 'custom',
      indices: {
        B: activeCategory === 'B' ? activeFrameIndex : workspaces.B.frames.length > 0 ? 0 : null,
        M: activeCategory === 'M' ? activeFrameIndex : workspaces.M.frames.length > 0 ? 0 : null,
        A: activeCategory === 'A' ? activeFrameIndex : workspaces.A.frames.length > 0 ? 0 : null,
        K: activeCategory === 'K' ? activeFrameIndex : workspaces.K.frames.length > 0 ? 0 : null,
      },
      kPlacement: kPlace,
      layerOrder: buildLayerOrderForKPlacement(kPlace),
      offsets: createZeroOffsets(),
      source: 'user_custom',
    };
    return { activeMapping: fallback, matchedStateIndex: undefined };
  }, [mappings, activeCategory, activeFrameIndex, kPlacement, workspaces]);

  const rendered = useMemo(
    () =>
      renderCompositeByMapping(effectiveWorkspaces, activeMapping, {
        ...DEFAULT_COMPOSITE_PREVIEW_OPTIONS,
        simulateAnchorFillInPreview: true,
        showAnchorGuides: false,
      }),
    [effectiveWorkspaces, activeMapping]
  );

  const partCompletion = useMemo(() => {
    return CATEGORY_KEYS.map((cat) => {
      const idx = activeMapping.indices[cat];
      const frame =
        idx !== null && idx >= 0 && idx < effectiveWorkspaces[cat].frames.length
          ? effectiveWorkspaces[cat].frames[idx]
          : null;
      const drawn = frame ? !isFrameEmpty(frame, cat) : false;
      return { cat, idx, drawn };
    });
  }, [activeMapping, effectiveWorkspaces]);

  const anyDrawn = partCompletion.some((p) => p.drawn);

  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, rendered.width, rendered.height);
    const imgData = new ImageData(
      new Uint8ClampedArray(rendered.pixels),
      rendered.width,
      rendered.height
    );
    ctx.putImageData(imgData, 0, 0);
  }, [rendered, collapsed]);

  return (
    <div className={`bmak-mini-preview ${collapsed ? 'is-collapsed' : ''}`}>
      <div className="bmak-mini-header">
        <button
          type="button"
          className="bmak-mini-title-btn"
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? '展開 BMAK 整體預覽' : '收合 BMAK 整體預覽'}
        >
          <Layers size={13} />
          <span>BMAK 預覽</span>
          {collapsed ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>

        {!collapsed && (
          <button
            type="button"
            className="bmak-mini-expand-btn"
            onClick={() => onOpenFullOverview(matchedStateIndex)}
            title="切換至完整總覽工作區"
            aria-label="切換至完整總覽工作區"
          >
            <Maximize2 size={12} />
          </button>
        )}
      </div>

      {!collapsed && (
        <>
          <div className="bmak-mini-stage">
            <canvas ref={canvasRef} className="bmak-mini-canvas" />
            {!anyDrawn && <span className="bmak-mini-empty-label">尚未繪製</span>}
          </div>

          <div className="bmak-mini-state-label" title={activeMapping.name}>
            {activeMapping.name}
          </div>

          <div className="bmak-mini-chips">
            {partCompletion.map((p) => (
              <span
                key={p.cat}
                className={`mini-part-chip ${p.drawn ? 'drawn' : 'empty'} ${
                  p.cat === activeCategory ? 'editing' : ''
                }`}
                style={p.drawn ? { borderColor: CATEGORY_META[p.cat].accentColor } : undefined}
                title={
                  p.idx === null
                    ? `${p.cat}：此狀態無素材`
                    : p.drawn
                    ? `${p.cat}[${p.idx}]：已繪製`
                    : `${p.cat}[${p.idx}]：尚未繪製（空白）`
                }
              >
                {p.cat}
                {p.idx !== null ? p.idx : '—'}
                {p.drawn ? '●' : '○'}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
