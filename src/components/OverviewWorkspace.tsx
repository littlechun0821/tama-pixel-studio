import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Edit3,
  Eye,
  EyeOff,
  Maximize2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildLayerOrderForKPlacement,
  createZeroOffsets,
  type CompositeMappingState,
} from '../engine/compositeMapping';
import {
  renderCompositeByMapping,
  type CompositeBackdrop,
  type CompositePreviewOptions,
} from '../engine/compositeRenderer';
import { pixelsToOffscreenCanvas } from '../engine/pixelOps';
import { CATEGORY_KEYS, type CategoryKey, type KLayerPlacement } from '../parser/mymeets';
import { CATEGORY_META, type CategoryWorkspace } from '../types/studio';

interface OverviewWorkspaceProps {
  workspaces: Record<CategoryKey, CategoryWorkspace>;
  mappings: CompositeMappingState[];
  activeStateIndex: number;
  kPlacementFromTblK: KLayerPlacement;
  isPlaying: boolean;
  fps: number;
  previewOptions: CompositePreviewOptions;
  backdrop: CompositeBackdrop;
  onSelectStateIndex: (nextIndex: number) => void;
  onUpdateMapping: (stateId: string, updater: (cur: CompositeMappingState) => CompositeMappingState) => void;
  onAddCompositeState: () => void;
  onDuplicateCompositeState: () => void;
  onDeleteCompositeState: () => void;
  onResetDefaultMappings: () => void;
  onTogglePlay: () => void;
  onChangeFps: (fps: number) => void;
  onChangePreviewOptions: (next: CompositePreviewOptions) => void;
  onChangeBackdrop: (next: CompositeBackdrop) => void;
  onQuickEditSprite: (category: CategoryKey, spriteIndex: number) => void;
}

interface ThumbProps {
  workspaces: Record<CategoryKey, CategoryWorkspace>;
  mapping: CompositeMappingState;
  previewOptions: CompositePreviewOptions;
}

const CompositeStateThumb: React.FC<ThumbProps> = ({ workspaces, mapping, previewOptions }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendered = useMemo(
    () => renderCompositeByMapping(workspaces, mapping, previewOptions),
    [workspaces, mapping, previewOptions]
  );

  useEffect(() => {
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
  }, [rendered]);

  return (
    <div className="pixel-thumb-box" style={{ width: 52, height: 52 }}>
      <canvas ref={canvasRef} className="pixel-thumb-canvas" />
    </div>
  );
};

export const OverviewWorkspace: React.FC<OverviewWorkspaceProps> = ({
  workspaces,
  mappings,
  activeStateIndex,
  kPlacementFromTblK,
  isPlaying,
  fps,
  previewOptions,
  backdrop,
  onSelectStateIndex,
  onUpdateMapping,
  onAddCompositeState,
  onDuplicateCompositeState,
  onDeleteCompositeState,
  onResetDefaultMappings,
  onTogglePlay,
  onChangeFps,
  onChangePreviewOptions,
  onChangeBackdrop,
  onQuickEditSprite,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewport, setViewport] = useState({ width: 640, height: 480 });
  const [zoom, setZoom] = useState(9);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showAlignTuning, setShowAlignTuning] = useState(false);

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panStartRef = useRef<{ cx: number; cy: number; px: number; py: number } | null>(null);
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    px: number;
    py: number;
  } | null>(null);

  const safeStateIndex = Math.max(0, Math.min(activeStateIndex, mappings.length - 1));
  const activeMapping = mappings[safeStateIndex] ?? mappings[0];

  const composite = useMemo(
    () => renderCompositeByMapping(workspaces, activeMapping, previewOptions),
    [workspaces, activeMapping, previewOptions]
  );

  // Measure center preview stage
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setViewport({ width: Math.floor(r.width), height: Math.floor(r.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitCanvas = useCallback(() => {
    const pad = 64;
    const z = Math.floor(
      Math.min(
        (viewport.width - pad) / Math.max(1, composite.width),
        (viewport.height - pad) / Math.max(1, composite.height)
      )
    );
    setZoom(Math.max(2, Math.min(24, z)));
    setPan({ x: 0, y: 0 });
  }, [viewport.width, viewport.height, composite.width, composite.height]);

  useEffect(() => {
    fitCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport.width, viewport.height]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const prevent = (e: Event) => e.preventDefault();
    c.addEventListener('touchmove', prevent, { passive: false });
    c.addEventListener('gesturestart', prevent, { passive: false });
    c.addEventListener('gesturechange', prevent, { passive: false });
    return () => {
      c.removeEventListener('touchmove', prevent);
      c.removeEventListener('gesturestart', prevent);
      c.removeEventListener('gesturechange', prevent);
    };
  }, []);

  // Render crisp composite preview + optional Red/Yellow/Blue anchor visual crosshairs
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const tw = Math.max(1, Math.floor(viewport.width * dpr));
    const th = Math.max(1, Math.floor(viewport.height * dpr));
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;

    const stageBg =
      getComputedStyle(document.documentElement).getPropertyValue('--bg-stage').trim() || '#0f1119';
    ctx.fillStyle = stageBg;
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    const spriteW = composite.width * zoom;
    const spriteH = composite.height * zoom;
    const ox = Math.round((viewport.width - spriteW) / 2 + pan.x);
    const oy = Math.round((viewport.height - spriteH) / 2 + pan.y);

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, spriteW, spriteH);
    ctx.clip();

    if (backdrop === 'light') {
      ctx.fillStyle = '#f8f9fc';
      ctx.fillRect(ox, oy, spriteW, spriteH);
    } else if (backdrop === 'dark') {
      ctx.fillStyle = '#1b1f2e';
      ctx.fillRect(ox, oy, spriteW, spriteH);
    } else {
      const checkA =
        getComputedStyle(document.documentElement).getPropertyValue('--checker-a').trim() ||
        '#232738';
      const checkB =
        getComputedStyle(document.documentElement).getPropertyValue('--checker-b').trim() ||
        '#2c3147';
      const step = zoom >= 8 ? zoom : Math.max(4, zoom * 2);
      ctx.fillStyle = checkA;
      ctx.fillRect(ox, oy, spriteW, spriteH);
      ctx.fillStyle = checkB;
      for (let y = 0; y < spriteH; y += step) {
        const re = Math.floor(y / step) % 2 === 0;
        for (let x = 0; x < spriteW; x += step) {
          const ce = Math.floor(x / step) % 2 === 0;
          if (re !== ce) ctx.fillRect(ox + x, oy + y, step, step);
        }
      }
    }

    const off = pixelsToOffscreenCanvas(composite.pixels, composite.width, composite.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, ox, oy, spriteW, spriteH);

    // Optional Red (A) / Yellow (M) / Blue (K) anchor crosshair overlay
    if (previewOptions.showAnchorGuides) {
      const drawAnchor = (pt: { x: number; y: number } | null, color: string, label: string) => {
        if (!pt) return;
        const cx = ox + (pt.x + 0.5) * zoom;
        const cy = oy + (pt.y + 0.5) * zoom;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(ox, cy);
        ctx.lineTo(ox + spriteW, cy);
        ctx.moveTo(cx, oy);
        ctx.lineTo(cx, oy + spriteH);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.lineWidth = 2;
        ctx.strokeRect(ox + pt.x * zoom - 1, oy + pt.y * zoom - 1, zoom + 2, zoom + 2);
        ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
        const twText = ctx.measureText(label).width;
        const bx = Math.min(ox + spriteW - twText - 10, cx + zoom * 0.6 + 4);
        const by = Math.max(oy + 2, cy - 16);
        ctx.fillStyle = 'rgba(15, 18, 28, 0.88)';
        ctx.fillRect(bx, by, twText + 8, 15);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, twText + 8, 15);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, bx + 4, by + 11);
        ctx.restore();
      };

      drawAnchor(composite.detectedAnchors.redHeadA, '#ff3b3b', '紅:眼睛位置');
      drawAnchor(composite.detectedAnchors.yellowEyesM, '#ffe135', '黃:頭部位置');
      drawAnchor(composite.detectedAnchors.blueAccessoryK, '#3b82ff', '藍:背部位置');
    }

    ctx.restore();

    ctx.strokeStyle = 'rgba(130, 152, 210, 0.48)';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox - 0.5, oy - 0.5, spriteW + 1, spriteH + 1);
    ctx.restore();
  }, [composite, viewport, zoom, pan, backdrop, previewOptions.showAnchorGuides]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.hypot(b.x - a.x, b.y - a.y) || 1,
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        zoom,
        px: pan.x,
        py: pan.y,
      };
      panStartRef.current = null;
    } else if (pointersRef.current.size === 1) {
      panStartRef.current = { cx: e.clientX, cy: e.clientY, px: pan.x, py: pan.y };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size >= 2 && pinchStartRef.current) {
      const [a, b] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const s = pinchStartRef.current;
      const nextZoom = Math.max(2, Math.min(36, Math.round(s.zoom * (dist / s.dist) * 2) / 2));
      setZoom(nextZoom);
      setPan({ x: Math.round(s.px + (midX - s.midX)), y: Math.round(s.py + (midY - s.midY)) });
    } else if (pointersRef.current.size === 1 && panStartRef.current) {
      setPan({
        x: Math.round(panStartRef.current.px + (e.clientX - panStartRef.current.cx)),
        y: Math.round(panStartRef.current.py + (e.clientY - panStartRef.current.cy)),
      });
    }
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchStartRef.current = null;
    if (pointersRef.current.size === 0) panStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1 : -1;
    setZoom((z) => Math.max(2, Math.min(36, z + (z >= 12 ? delta * 2 : delta))));
  };

  const toggleVisibility = (cat: CategoryKey) => {
    onChangePreviewOptions({
      ...previewOptions,
      visibility: { ...previewOptions.visibility, [cat]: !previewOptions.visibility[cat] },
    });
  };

  const handleSpriteIndexChange = (cat: CategoryKey, rawVal: string) => {
    const nextIdx = rawVal === 'NONE' ? null : Number(rawVal);
    onUpdateMapping(activeMapping.id, (cur) => ({
      ...cur,
      source: 'user_custom',
      indices: { ...cur.indices, [cat]: nextIdx },
    }));
  };

  const handleKPlacementChange = (placement: 'background' | 'foreground') => {
    onUpdateMapping(activeMapping.id, (cur) => ({
      ...cur,
      kPlacement: placement,
      layerOrder: buildLayerOrderForKPlacement(placement),
    }));
  };

  const moveOrder = (cat: CategoryKey, dir: 'up' | 'down') => {
    onUpdateMapping(activeMapping.id, (cur) => {
      const idx = cur.layerOrder.indexOf(cat);
      if (idx === -1) return cur;
      const swapIdx = dir === 'up' ? idx + 1 : idx - 1;
      if (swapIdx < 0 || swapIdx >= cur.layerOrder.length) return cur;
      const nextOrder = [...cur.layerOrder];
      [nextOrder[idx], nextOrder[swapIdx]] = [nextOrder[swapIdx], nextOrder[idx]];
      return { ...cur, layerOrder: nextOrder };
    });
  };

  const updateOffset = (cat: CategoryKey, axis: 'x' | 'y', value: number) => {
    onUpdateMapping(activeMapping.id, (cur) => ({
      ...cur,
      offsets: {
        ...cur.offsets,
        [cat]: { ...cur.offsets[cat], [axis]: value },
      },
    }));
  };

  const totalStates = mappings.length;
  const formattedCurrent = String(safeStateIndex + 1).padStart(2, '0');
  const formattedTotal = String(totalStates).padStart(2, '0');

  return (
    <div className="overview-layout">
      <div className="overview-body">
        {/* Center Composite Preview Canvas */}
        <main ref={stageRef} className="center-stage overview-stage">
          <canvas
            ref={canvasRef}
            className="pixel-canvas tool-pan"
            style={{ width: viewport.width, height: viewport.height }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onWheel={handleWheel}
            onContextMenu={(e) => e.preventDefault()}
          />

          {/* Top-left Backdrop & Anchor Guide Controls */}
          <div className="canvas-hud top-left">
            <span className="hud-label">底色</span>
            {(
              [
                ['checker', '透明'],
                ['light', '淺色'],
                ['dark', '深色'],
              ] as Array<[CompositeBackdrop, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className={`hud-pill-btn ${backdrop === mode ? 'active' : ''}`}
                onClick={() => onChangeBackdrop(mode)}
              >
                {label}
              </button>
            ))}

            <div className="hud-sep" />

            <button
              type="button"
              className={`hud-pill-btn ${previewOptions.showAnchorGuides ? 'active' : ''}`}
              onClick={() =>
                onChangePreviewOptions({
                  ...previewOptions,
                  showAnchorGuides: !previewOptions.showAnchorGuides,
                })
              }
              title="顯示紅(頭飾A) / 黃(眼睛M) / 藍(配件K)定位點輔助線"
            >
              <Crosshair size={12} /> 定位線
            </button>

            <button
              type="button"
              className={`hud-pill-btn ${previewOptions.simulateAnchorFillInPreview ? 'active' : ''}`}
              onClick={() =>
                onChangePreviewOptions({
                  ...previewOptions,
                  simulateAnchorFillInPreview: !previewOptions.simulateAnchorFillInPreview,
                })
              }
              title="預覽時模擬機台以左上角(1~3,0)顏色替換紅黃藍定位點（絕不修改原像素）"
            >
              <Sparkles size={12} /> 機台替換色
            </button>
          </div>

          {/* Missing Sprite Warning Banner */}
          {composite.missingEnabledCategories.length > 0 && (
            <div className="overview-missing-banner">
              <AlertTriangle size={16} />
              <span>
                此合成狀態指定的分類索引不存在：{composite.missingEnabledCategories.join('、')}
                （請於右側重新選擇現有素材索引）
              </span>
            </div>
          )}

          {/* Bottom-left Zoom Controls */}
          <div className="canvas-hud bottom-left">
            <button
              type="button"
              className="hud-btn"
              onClick={() => setZoom((z) => Math.max(2, z - 2))}
              title="縮小預覽"
              aria-label="縮小預覽"
            >
              <ZoomOut size={17} />
            </button>
            <span className="hud-zoom-val">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="hud-btn"
              onClick={() => setZoom((z) => Math.min(36, z + 2))}
              title="放大預覽"
              aria-label="放大預覽"
            >
              <ZoomIn size={17} />
            </button>
            <button
              type="button"
              className="hud-btn"
              onClick={fitCanvas}
              title="置中並符合視窗"
              aria-label="置中並符合視窗"
            >
              <Maximize2 size={16} />
            </button>
          </div>

          {/* Bottom-right Composite State Telemetry */}
          <div className="canvas-hud bottom-right">
            <span className="hud-tag">{activeMapping.name}</span>
            <span className="hud-tag">
              {composite.width}×{composite.height}
            </span>
            <span className="hud-tag">順序 {composite.layerOrder.join('→')}</span>
          </div>
        </main>

        {/* Right Composite Mapping Inspector */}
        <aside className="right-inspector overview-inspector">
          <section className="inspector-section">
            <div className="section-header">
              <span className="section-title">合成狀態映射（Composite Mapping）</span>
              <span className="unverified-mini-badge">
                {activeMapping.source === 'community_observed' ? '社群配置' : '自訂映射'}
              </span>
            </div>

            <input
              className="state-name-input"
              value={activeMapping.name}
              onChange={(e) =>
                onUpdateMapping(activeMapping.id, (cur) => ({
                  ...cur,
                  name: e.target.value,
                  source: 'user_custom',
                }))
              }
              aria-label="合成狀態名稱"
            />

            {/* K Foreground / Background placement from Tbl_K */}
            <div className="k-placement-box">
              <div className="k-placement-top">
                <span className="section-title">K 配件前後景</span>
                <span className="cat-total-pill">
                  Tbl_K 偵測：
                  {kPlacementFromTblK === 'background'
                    ? '背景 (back)'
                    : kPlacementFromTblK === 'foreground'
                    ? '前景 (front)'
                    : '未知'}
                </span>
              </div>
              <div className="segmented-group full-width">
                <button
                  type="button"
                  className={activeMapping.kPlacement === 'background' ? 'active' : ''}
                  onClick={() => handleKPlacementChange('background')}
                >
                  K 背景（在 B 後方）
                </button>
                <button
                  type="button"
                  className={activeMapping.kPlacement === 'foreground' ? 'active' : ''}
                  onClick={() => handleKPlacementChange('foreground')}
                >
                  K 前景（在 B 前方）
                </button>
              </div>
            </div>

            {/* Independent B / M / A / K Sprite Index Selectors */}
            <div className="overview-cat-list">
              {CATEGORY_KEYS.map((cat) => {
                const meta = CATEGORY_META[cat];
                const st = composite.statuses[cat];
                const isVis = previewOptions.visibility[cat];
                const off = composite.resolvedOffsets[cat];
                const sprites = workspaces[cat].frames;

                return (
                  <div
                    key={cat}
                    className={`overview-cat-card ${!isVis ? 'is-muted' : ''} ${
                      st.mappedIndex !== null && !st.exists ? 'is-missing' : ''
                    }`}
                  >
                    <div className="overview-cat-top">
                      <button
                        type="button"
                        className="layer-eye-btn"
                        onClick={() => toggleVisibility(cat)}
                        title={isVis ? `隱藏 ${cat} 預覽` : `顯示 ${cat} 預覽`}
                        aria-label={isVis ? `隱藏 ${cat}` : `顯示 ${cat}`}
                      >
                        {isVis ? <Eye size={16} /> : <EyeOff size={16} />}
                      </button>

                      <span className="cat-dot-badge" style={{ backgroundColor: meta.accentColor }}>
                        {cat}
                      </span>

                      <div className="overview-cat-meta">
                        <div className="overview-cat-title">
                          <strong>{meta.title}</strong>
                          <span className="cat-total-pill">共 {sprites.length} 張</span>
                        </div>
                        <div className="overview-cat-sub">
                          {st.mappedIndex === null
                            ? '此狀態不使用（無）'
                            : st.exists
                            ? `${cat}[${st.mappedIndex}] · ${st.width}×${st.height} · (${off.x},${off.y})`
                            : `${cat}[${st.mappedIndex}] 不存在`}
                        </div>
                      </div>
                    </div>

                    <div className="overview-cat-controls">
                      <select
                        className="sprite-index-select"
                        value={st.mappedIndex === null ? 'NONE' : String(st.mappedIndex)}
                        onChange={(e) => handleSpriteIndexChange(cat, e.target.value)}
                        aria-label={`選擇 ${cat} 素材索引`}
                      >
                        <option value="NONE">無（此狀態隱藏）</option>
                        {sprites.map((sp, i) => (
                          <option key={sp.id} value={String(i)}>
                            {cat}[{i}] ({sp.width}×{sp.height})
                          </option>
                        ))}
                      </select>

                      {st.mappedIndex !== null && st.exists && (
                        <button
                          type="button"
                          className="quick-edit-btn"
                          onClick={() => onQuickEditSprite(cat, st.mappedIndex!)}
                          title={`跳轉編輯 ${cat}[${st.mappedIndex}]`}
                        >
                          <Edit3 size={13} />
                          <span>編輯 {cat}[{st.mappedIndex}]</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Detected Anchors + Layer Order & Offset Fine-Tuning */}
          <section className="inspector-section">
            <div className="section-header">
              <button
                type="button"
                className="collapse-toggle-btn"
                onClick={() => setShowAlignTuning((v) => !v)}
              >
                <Sliders size={14} />
                <span>定位點資訊與位移／順序微調</span>
              </button>

              {showAlignTuning && (
                <button
                  type="button"
                  className="mini-icon-btn"
                  title="重設此狀態偏移與預設映射"
                  onClick={() =>
                    onUpdateMapping(activeMapping.id, (cur) => ({
                      ...cur,
                      offsets: createZeroOffsets(),
                      layerOrder: buildLayerOrderForKPlacement(cur.kPlacement),
                    }))
                  }
                >
                  <RotateCcw size={14} />
                </button>
              )}
            </div>

            <div className="anchor-readout-strip">
              <span className="anchor-chip red">
                紅(眼):{' '}
                {composite.detectedAnchors.redHeadA
                  ? `${composite.detectedAnchors.redHeadA.x},${composite.detectedAnchors.redHeadA.y}`
                  : '無'}
              </span>
              <span className="anchor-chip yellow">
                黃(頭):{' '}
                {composite.detectedAnchors.yellowEyesM
                  ? `${composite.detectedAnchors.yellowEyesM.x},${composite.detectedAnchors.yellowEyesM.y}`
                  : '無'}
              </span>
              <span className="anchor-chip blue">
                藍(背):{' '}
                {composite.detectedAnchors.blueAccessoryK
                  ? `${composite.detectedAnchors.blueAccessoryK.x},${composite.detectedAnchors.blueAccessoryK.y}`
                  : '無'}
              </span>
            </div>

            {showAlignTuning && (
              <div className="align-tuning-body">
                <div className="segmented-group full-width">
                  <button
                    type="button"
                    className={previewOptions.alignmentMode === 'anchor-auto' ? 'active' : ''}
                    onClick={() =>
                      onChangePreviewOptions({ ...previewOptions, alignmentMode: 'anchor-auto' })
                    }
                  >
                    定位點對齊＋微調
                  </button>
                  <button
                    type="button"
                    className={previewOptions.alignmentMode === 'manual' ? 'active' : ''}
                    onClick={() =>
                      onChangePreviewOptions({ ...previewOptions, alignmentMode: 'manual' })
                    }
                  >
                    純手動絕對座標
                  </button>
                </div>

                <div className="order-tuning-list">
                  {[...activeMapping.layerOrder].reverse().map((cat, revIdx) => {
                    const isTop = revIdx === 0;
                    const isBottom = revIdx === activeMapping.layerOrder.length - 1;
                    const off = activeMapping.offsets[cat];
                    return (
                      <div key={cat} className="order-tuning-row">
                        <span
                          className="cat-dot-badge small"
                          style={{ backgroundColor: CATEGORY_META[cat].accentColor }}
                        >
                          {cat}
                        </span>
                        <div className="offset-inputs">
                          <label>
                            dX
                            <input
                              type="number"
                              value={off.x}
                              onChange={(e) => updateOffset(cat, 'x', Number(e.target.value) || 0)}
                            />
                          </label>
                          <label>
                            dY
                            <input
                              type="number"
                              value={off.y}
                              onChange={(e) => updateOffset(cat, 'y', Number(e.target.value) || 0)}
                            />
                          </label>
                        </div>
                        <div className="order-arrows">
                          <button
                            type="button"
                            className="mini-icon-btn"
                            disabled={isTop}
                            onClick={() => moveOrder(cat, 'up')}
                            title="移至上層"
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            type="button"
                            className="mini-icon-btn"
                            disabled={isBottom}
                            onClick={() => moveOrder(cat, 'down')}
                            title="移至下層"
                          >
                            <ArrowDown size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  className="quick-edit-btn subtle"
                  onClick={onResetDefaultMappings}
                >
                  <RotateCcw size={13} />
                  <span>恢復社群觀察預設合成映射表</span>
                </button>
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Bottom Composite Mapping States Timeline */}
      <footer className="timeline-bar overview-timeline">
        <div className="timeline-controls">
          <span className="frame-counter-badge">
            {formattedCurrent} / {formattedTotal}
          </span>

          <button
            type="button"
            className="timeline-btn icon-sq"
            disabled={safeStateIndex <= 0}
            onClick={() => onSelectStateIndex(Math.max(0, safeStateIndex - 1))}
            title="前一個合成狀態"
            aria-label="前一個合成狀態"
          >
            <ChevronLeft size={18} />
          </button>

          <button
            type="button"
            className={`timeline-btn ${isPlaying ? 'active' : ''}`}
            onClick={onTogglePlay}
            title={isPlaying ? '暫停狀態輪播' : '輪播合成狀態'}
          >
            {isPlaying ? <Pause size={17} /> : <Play size={17} />}
            <span>{isPlaying ? '暫停' : '輪播'}</span>
          </button>

          <button
            type="button"
            className="timeline-btn icon-sq"
            disabled={safeStateIndex >= totalStates - 1}
            onClick={() => onSelectStateIndex(Math.min(totalStates - 1, safeStateIndex + 1))}
            title="下一個合成狀態"
            aria-label="下一個合成狀態"
          >
            <ChevronRight size={18} />
          </button>

          <select
            className="fps-select"
            value={fps}
            onChange={(e) => onChangeFps(Number(e.target.value))}
            aria-label="輪播速度 FPS"
          >
            <option value={1}>1 FPS</option>
            <option value={2}>2 FPS</option>
            <option value={4}>4 FPS</option>
            <option value={6}>6 FPS</option>
          </select>

          <div className="timeline-divider" />

          <button
            type="button"
            className="timeline-btn"
            onClick={onAddCompositeState}
            title="新增一個自訂合成狀態"
          >
            <Plus size={17} />
            <span>新增狀態</span>
          </button>

          <button
            type="button"
            className="timeline-btn"
            onClick={onDuplicateCompositeState}
            title="複製目前合成狀態"
          >
            <Copy size={16} />
            <span>複製</span>
          </button>

          <button
            type="button"
            className="timeline-btn danger"
            disabled={totalStates <= 1}
            onClick={onDeleteCompositeState}
            title="刪除目前合成狀態"
          >
            <Trash2 size={16} />
          </button>
        </div>

        <div className="timeline-strip" role="listbox" aria-label="合成狀態時間軸">
          {mappings.map((st, idx) => {
            const active = idx === safeStateIndex;
            const idxSummary = `B${st.indices.B ?? '—'} M${st.indices.M ?? '—'} A${
              st.indices.A ?? '—'
            } K${st.indices.K ?? '—'}`;
            return (
              <button
                key={st.id}
                type="button"
                role="option"
                aria-selected={active}
                className={`frame-card state-card ${active ? 'active' : ''}`}
                onClick={() => onSelectStateIndex(idx)}
                title={`${st.name} (${idxSummary})`}
              >
                <CompositeStateThumb
                  workspaces={workspaces}
                  mapping={st}
                  previewOptions={previewOptions}
                />
                <div className="state-card-name">{st.name}</div>
                <div className="state-card-indices">{idxSummary}</div>
              </button>
            );
          })}
        </div>
      </footer>
    </div>
  );
};
