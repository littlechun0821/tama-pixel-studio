import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createStandardBodyMarkers,
  restoreReservedTopLeftPixels,
} from '../engine/bodyMarkers';
import { detectBodyAnchors } from '../engine/compositeRenderer';
import {
  clearSelectionPixels,
  clonePixels,
  compositeFrame,
  compositeLayers,
  drawPixelLine,
  extractSelectionPixels,
  floodFill,
  pasteSelectionPixels,
  pixelsToOffscreenCanvas,
  sampleHexFromFrame,
} from '../engine/pixelOps';
import { hexToRgba } from '../parser/mymeets';
import type {
  DrawingTool,
  FloatingSelection,
  PixelFrame,
  PointerTelemetry,
  SelectionRect,
  WorkspaceViewState,
} from '../types/studio';

interface PixelCanvasProps {
  frame: PixelFrame;
  previousFrame: PixelFrame | null;
  tool: DrawingTool;
  activeColor: string;
  brushSize: number;
  showGrid: boolean;
  showAnchorGuides?: boolean;
  isBodyCategory?: boolean;
  mirrorX: boolean;
  onionSkin: boolean;
  pencilOnlyDraw: boolean;
  viewState: WorkspaceViewState;
  onViewStateChange: (next: WorkspaceViewState) => void;
  onCommitLayerPixels: (layerId: string, nextPixels: Uint8ClampedArray) => void;
  onLiveDraftPixels?: (draft: { layerId: string; pixels: Uint8ClampedArray } | null) => void;
  onPickColor: (hex: string) => void;
  onTelemetryChange: (telemetry: PointerTelemetry) => void;
  fitRequestNonce: number;
  theme?: 'light' | 'dark';
}

interface PointerRecord {
  id: number;
  clientX: number;
  clientY: number;
  pointerType: string;
}

const MIN_ZOOM = 2;
const MAX_ZOOM = 40;

export const PixelCanvas: React.FC<PixelCanvasProps> = ({
  frame,
  previousFrame,
  tool,
  activeColor,
  brushSize,
  showGrid,
  showAnchorGuides = false,
  isBodyCategory = false,
  mirrorX,
  onionSkin,
  pencilOnlyDraw,
  viewState,
  onViewStateChange,
  onCommitLayerPixels,
  onLiveDraftPixels,
  onPickColor,
  onTelemetryChange,
  fitRequestNonce,
  theme = 'dark',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 640, height: 480 });

  // Live selection state
  const [selection, setSelection] = useState<SelectionRect | null>(null);
  const [floating, setFloating] = useState<FloatingSelection | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  // Refs for zero-lag Apple Pencil / touch interaction
  const pointersRef = useRef<Map<number, PointerRecord>>(new Map());
  const modeRef = useRef<
    'idle' | 'draw' | 'pan' | 'pinch' | 'select-drag' | 'move-selection'
  >('idle');
  const activeStrokePointerRef = useRef<number | null>(null);
  const penActiveIdRef = useRef<number | null>(null);
  const lastPixelRef = useRef<{ x: number; y: number } | null>(null);
  const draftLayerIdRef = useRef<string | null>(null);
  const draftPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const strokeChangedRef = useRef(false);

  // Pan & Pinch gesture refs
  const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(
    null
  );
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);

  // Selection drag refs
  const selectAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const floatingDragStartRef = useRef<{
    pixelX: number;
    pixelY: number;
    rectX: number;
    rectY: number;
  } | null>(null);

  // Keep latest viewState in ref for multi-touch gestures
  const viewStateRef = useRef(viewState);
  viewStateRef.current = viewState;

  const activeLayer =
    frame.layers.find((l) => l.id === frame.activeLayerId) ?? frame.layers[0];

  // Clear floating selection when frame changes
  useEffect(() => {
    setSelection(null);
    setFloating(null);
    draftPixelsRef.current = null;
    draftLayerIdRef.current = null;
    modeRef.current = 'idle';
  }, [frame.id]);

  // Measure container cleanly with ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-fit canvas when fitRequestNonce increments
  useEffect(() => {
    if (viewportSize.width <= 0 || viewportSize.height <= 0) return;
    const pad = 48;
    const fitZoom = Math.floor(
      Math.min(
        (viewportSize.width - pad) / Math.max(1, frame.width),
        (viewportSize.height - pad) / Math.max(1, frame.height)
      )
    );
    const clamped = Math.max(MIN_ZOOM, Math.min(24, fitZoom));
    onViewStateChange({ zoom: clamped, panX: 0, panY: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitRequestNonce]);

  // Desktop Spacebar pan support
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
        setSpacePressed(true);
      }
      if (e.key === 'Escape') {
        setSelection(null);
        setFloating(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Prevent iPadOS Safari native scroll/zoom/gesture bounce on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const prevent = (e: Event) => {
      e.preventDefault();
    };
    canvas.addEventListener('touchmove', prevent, { passive: false });
    canvas.addEventListener('gesturestart', prevent, { passive: false });
    canvas.addEventListener('gesturechange', prevent, { passive: false });
    return () => {
      canvas.removeEventListener('touchmove', prevent);
      canvas.removeEventListener('gesturestart', prevent);
      canvas.removeEventListener('gesturechange', prevent);
    };
  }, []);

  const getCanvasOrigin = useCallback(
    (vs: WorkspaceViewState) => {
      const spriteW = frame.width * vs.zoom;
      const spriteH = frame.height * vs.zoom;
      const originX = Math.round((viewportSize.width - spriteW) / 2 + vs.panX);
      const originY = Math.round((viewportSize.height - spriteH) / 2 + vs.panY);
      return { originX, originY, spriteW, spriteH };
    },
    [frame.width, frame.height, viewportSize.width, viewportSize.height]
  );

  const clientToPixel = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const vs = viewStateRef.current;
      const { originX, originY } = getCanvasOrigin(vs);
      const px = Math.floor((localX - originX) / vs.zoom);
      const py = Math.floor((localY - originY) / vs.zoom);
      return { px, py, localX, localY };
    },
    [getCanvasOrigin]
  );

  // Main render function (always imageSmoothingEnabled = false for pixel art)
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.floor(viewportSize.width * dpr));
    const targetH = Math.max(1, Math.floor(viewportSize.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;

    // Studio stage background (follows Day/Night theme; never alters pixel data)
    const styles = getComputedStyle(document.documentElement);
    const stageBg = styles.getPropertyValue('--bg-stage').trim() || '#0f1119';
    const frameBg = styles.getPropertyValue('--canvas-frame').trim() || '#1b1f2e';
    const checkerA = styles.getPropertyValue('--checker-a').trim() || '#232738';
    const checkerB = styles.getPropertyValue('--checker-b').trim() || '#2c3147';
    const gridLine = styles.getPropertyValue('--grid-line').trim() || 'rgba(255, 255, 255, 0.11)';

    ctx.fillStyle = stageBg;
    ctx.fillRect(0, 0, viewportSize.width, viewportSize.height);

    const vs = viewStateRef.current;
    const { originX, originY, spriteW, spriteH } = getCanvasOrigin(vs);

    // Subtle elevation frame behind sprite
    ctx.fillStyle = frameBg;
    ctx.fillRect(originX - 2, originY - 2, spriteW + 4, spriteH + 4);

    // Crisp checkerboard for transparent pixels
    const checkStep = vs.zoom >= 8 ? vs.zoom : Math.max(4, vs.zoom * 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(originX, originY, spriteW, spriteH);
    ctx.clip();

    ctx.fillStyle = checkerA;
    ctx.fillRect(originX, originY, spriteW, spriteH);
    ctx.fillStyle = checkerB;
    for (let y = 0; y < spriteH; y += checkStep) {
      const rowEven = Math.floor(y / checkStep) % 2 === 0;
      for (let x = 0; x < spriteW; x += checkStep) {
        const colEven = Math.floor(x / checkStep) % 2 === 0;
        if (rowEven !== colEven) {
          ctx.fillRect(originX + x, originY + y, checkStep, checkStep);
        }
      }
    }

    // Onion skin (previous frame)
    if (onionSkin && previousFrame) {
      const prevPixels = compositeFrame(previousFrame);
      const prevOff = pixelsToOffscreenCanvas(prevPixels, previousFrame.width, previousFrame.height);
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.imageSmoothingEnabled = false;
      const ox = originX + Math.floor((frame.width - previousFrame.width) / 2) * vs.zoom;
      const oy = originY + Math.floor((frame.height - previousFrame.height) / 2) * vs.zoom;
      ctx.drawImage(prevOff, ox, oy, previousFrame.width * vs.zoom, previousFrame.height * vs.zoom);
      ctx.restore();
    }

    // Composite current frame layers (substituting live draftPixels for active layer if drawing)
    const effectiveLayers = frame.layers.map((layer) => {
      if (draftPixelsRef.current && draftLayerIdRef.current === layer.id) {
        return { ...layer, pixels: draftPixelsRef.current };
      }
      return layer;
    });
    const composed = compositeLayers(effectiveLayers, frame.width, frame.height);
    const spriteOff = pixelsToOffscreenCanvas(composed, frame.width, frame.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(spriteOff, originX, originY, spriteW, spriteH);

    // Render floating moved selection if active
    if (floating) {
      const floatOff = pixelsToOffscreenCanvas(
        floating.pixels,
        floating.rect.width,
        floating.rect.height
      );
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        floatOff,
        originX + floating.rect.x * vs.zoom,
        originY + floating.rect.y * vs.zoom,
        floating.rect.width * vs.zoom,
        floating.rect.height * vs.zoom
      );
    }

    // Pixel Grid Overlay
    if (showGrid && vs.zoom >= 4) {
      ctx.strokeStyle = gridLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 1; x < frame.width; x++) {
        const lx = originX + x * vs.zoom + 0.5;
        ctx.moveTo(lx, originY);
        ctx.lineTo(lx, originY + spriteH);
      }
      for (let y = 1; y < frame.height; y++) {
        const ly = originY + y * vs.zoom + 0.5;
        ctx.moveTo(originX, ly);
        ctx.lineTo(originX + spriteW, ly);
      }
      ctx.stroke();
    }

    // Horizontal Mirror Guide Line
    if (mirrorX) {
      const midX = originX + (frame.width / 2) * vs.zoom + 0.5;
      ctx.save();
      ctx.strokeStyle = '#ff8fb1';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(midX, originY);
      ctx.lineTo(midX, originY + spriteH);
      ctx.stroke();
      ctx.restore();
    }

    // B-category locked top-left 4-pixel reserved area (0,0)~(3,0) + optional non-destructive anchor guides
    if (isBodyCategory) {
      const metaMarkers =
        frame.bodyMarkers ?? createStandardBodyMarkers(frame.width, frame.height);
      const scanned = detectBodyAnchors(composed, frame.width, frame.height);
      const redPt = metaMarkers.red ?? scanned.redHeadA;
      const yellowPt = metaMarkers.yellow ?? scanned.yellowEyesM;
      const bluePt = metaMarkers.blue ?? scanned.blueAccessoryK;

      // Always frame the locked top-left 4-pixel system reserved zone so it is clearly separated from character art
      if (frame.width >= 4 && vs.zoom >= 4) {
        ctx.save();
        ctx.strokeStyle = '#18c783';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(originX + 0.5, originY + 0.5, 4 * vs.zoom - 1, vs.zoom - 1);
        ctx.setLineDash([]);
        ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
        const tag = '系統固定標記區 (0~3,0)';
        const tagW = ctx.measureText(tag).width;
        const tx = originX + 4 * vs.zoom + 6;
        const ty = originY + 1;
        if (tx + tagW + 8 < originX + spriteW) {
          ctx.fillStyle = 'rgba(15, 18, 28, 0.82)';
          ctx.fillRect(tx, ty, tagW + 8, 15);
          ctx.strokeStyle = '#18c783';
          ctx.lineWidth = 1;
          ctx.strokeRect(tx, ty, tagW + 8, 15);
          ctx.fillStyle = '#9ef5cf';
          ctx.fillText(tag, tx + 4, ty + 11);
        }
        ctx.restore();
      }

      if (showAnchorGuides) {
        const drawAnchorGuide = (
          pt: { x: number; y: number } | null,
          strokeColor: string,
          label: string
        ) => {
          if (!pt) return;
          const cx = originX + (pt.x + 0.5) * vs.zoom;
          const cy = originY + (pt.y + 0.5) * vs.zoom;
          ctx.save();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(originX, cy);
          ctx.lineTo(originX + spriteW, cy);
          ctx.moveTo(cx, originY);
          ctx.lineTo(cx, originY + spriteH);
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.lineWidth = 2;
          ctx.strokeRect(
            originX + pt.x * vs.zoom - 1,
            originY + pt.y * vs.zoom - 1,
            vs.zoom + 2,
            vs.zoom + 2
          );

          ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
          const textW = ctx.measureText(label).width;
          const bx = Math.min(originX + spriteW - textW - 10, cx + vs.zoom * 0.6 + 4);
          const by = Math.max(originY + 2, cy - 16);
          ctx.fillStyle = 'rgba(15, 18, 28, 0.88)';
          ctx.fillRect(bx, by, textW + 8, 15);
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, textW + 8, 15);
          ctx.fillStyle = '#ffffff';
          ctx.fillText(label, bx + 4, by + 11);
          ctx.restore();
        };

        drawAnchorGuide(redPt, '#ff3b3b', '系統紅:眼睛位置');
        drawAnchorGuide(yellowPt, '#ffe135', '系統黃:頭部位置');
        drawAnchorGuide(bluePt, '#3b82ff', '系統藍:背部位置');
      }
    }

    ctx.restore(); // end clip

    // Crisp outer border around canvas
    ctx.strokeStyle = 'rgba(130, 152, 210, 0.45)';
    ctx.lineWidth = 1;
    ctx.strokeRect(originX - 0.5, originY - 0.5, spriteW + 1, spriteH + 1);

    // Selection Marquee
    const selRect = floating ? floating.rect : selection;
    if (selRect && selRect.width > 0 && selRect.height > 0) {
      const sx = originX + selRect.x * vs.zoom;
      const sy = originY + selRect.y * vs.zoom;
      const sw = selRect.width * vs.zoom;
      const sh = selRect.height * vs.zoom;
      ctx.save();
      ctx.strokeStyle = '#0f1119';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx, sy, sw, sh);
      ctx.strokeStyle = '#73f0ff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(sx, sy, sw, sh);
      ctx.restore();
    }

    ctx.restore();
  }, [frame, previousFrame, onionSkin, showGrid, showAnchorGuides, isBodyCategory, mirrorX, viewportSize, getCanvasOrigin, selection, floating, theme]);

  useEffect(() => {
    renderCanvas();
  }, [renderCanvas, viewState]);

  const protectBodyReservedStrip = useCallback(
    (targetPixels: Uint8ClampedArray, referencePixels: Uint8ClampedArray) => {
      if (!isBodyCategory) return;
      const isBaseLayer = activeLayer && frame.layers[0]?.id === activeLayer.id;
      if (isBaseLayer) {
        const markers =
          frame.bodyMarkers ?? createStandardBodyMarkers(frame.width, frame.height);
        restoreReservedTopLeftPixels(
          targetPixels,
          referencePixels,
          frame.width,
          frame.height,
          markers
        );
      } else if (frame.width >= 4 && frame.height >= 1) {
        // Keep top-left (0~3,0) transparent on upper layers so they never cover the reserved strip
        for (let x = 0; x < 4; x++) {
          const i = x * 4;
          targetPixels[i] = 0;
          targetPixels[i + 1] = 0;
          targetPixels[i + 2] = 0;
          targetPixels[i + 3] = 0;
        }
      }
    },
    [isBodyCategory, activeLayer, frame.layers, frame.bodyMarkers, frame.width, frame.height]
  );

  const commitFloatingSelection = useCallback(() => {
    if (!floating || !activeLayer) return;
    const next = clonePixels(activeLayer.pixels);
    pasteSelectionPixels(next, frame.width, frame.height, floating.pixels, floating.rect);
    protectBodyReservedStrip(next, activeLayer.pixels);
    onCommitLayerPixels(activeLayer.id, next);
    setSelection(floating.rect);
    setFloating(null);
  }, [floating, activeLayer, frame.width, frame.height, onCommitLayerPixels, protectBodyReservedStrip]);

  const cancelInProgressStroke = useCallback(() => {
    draftPixelsRef.current = null;
    draftLayerIdRef.current = null;
    activeStrokePointerRef.current = null;
    lastPixelRef.current = null;
    strokeChangedRef.current = false;
    onLiveDraftPixels?.(null);
    renderCanvas();
  }, [renderCanvas, onLiveDraftPixels]);

  const startPinchIfTwoTouches = useCallback(() => {
    const touches = Array.from(pointersRef.current.values()).filter(
      (p) => p.pointerType === 'touch'
    );
    if (touches.length < 2) return false;

    // Immediately roll back any accidental 1-finger stroke before pinching
    if (modeRef.current === 'draw') {
      cancelInProgressStroke();
    }

    const [a, b] = touches;
    const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
    const midX = (a.clientX + b.clientX) / 2;
    const midY = (a.clientY + b.clientY) / 2;
    const vs = viewStateRef.current;

    modeRef.current = 'pinch';
    pinchStartRef.current = {
      dist,
      midX,
      midY,
      zoom: vs.zoom,
      panX: vs.panX,
      panY: vs.panY,
    };
    return true;
  }, [cancelInProgressStroke]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (canvas) {
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture unavailable
      }
    }

    pointersRef.current.set(e.pointerId, {
      id: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      pointerType: e.pointerType,
    });

    const coords = clientToPixel(e.clientX, e.clientY);
    onTelemetryChange({
      pointerType: e.pointerType,
      pixelX: coords ? coords.px : null,
      pixelY: coords ? coords.py : null,
      pressure: e.pointerType === 'pen' ? e.pressure : null,
      activeTouches: Array.from(pointersRef.current.values()).filter(
        (p) => p.pointerType === 'touch'
      ).length,
    });

    // Palm rejection: if Apple Pencil is active, ignore all touch contacts
    if (e.pointerType === 'touch' && penActiveIdRef.current !== null) {
      return;
    }

    // If Apple Pencil touches down while finger was touching, prioritize Pencil
    if (e.pointerType === 'pen') {
      penActiveIdRef.current = e.pointerId;
      if (modeRef.current === 'pan' || modeRef.current === 'pinch') {
        modeRef.current = 'idle';
      }
    }

    // Two-finger pinch-zoom + pan for touch
    if (e.pointerType === 'touch' && startPinchIfTwoTouches()) {
      return;
    }

    // Determine whether this pointer should pan or draw
    const isPanIntent =
      tool === 'pan' ||
      e.button === 1 ||
      (e.pointerType === 'mouse' && spacePressed) ||
      (e.pointerType === 'touch' && pencilOnlyDraw);

    if (isPanIntent) {
      modeRef.current = 'pan';
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        panX: viewStateRef.current.panX,
        panY: viewStateRef.current.panY,
      };
      return;
    }

    if (!coords || !activeLayer) return;
    const { px, py } = coords;

    // Eyedropper tool
    if (tool === 'eyedropper') {
      const hex = sampleHexFromFrame(frame, px, py);
      if (hex) onPickColor(hex);
      return;
    }

    // Selection tool
    if (tool === 'select') {
      // Check if clicking inside existing selection or floating selection to move it
      const activeSel = floating ? floating.rect : selection;
      if (
        activeSel &&
        px >= activeSel.x &&
        px < activeSel.x + activeSel.width &&
        py >= activeSel.y &&
        py < activeSel.y + activeSel.height
      ) {
        if (!floating) {
          // Lift selection pixels out of active layer
          const extracted = extractSelectionPixels(
            activeLayer.pixels,
            frame.width,
            frame.height,
            activeSel
          );
          const cleared = clonePixels(activeLayer.pixels);
          clearSelectionPixels(cleared, frame.width, frame.height, activeSel);
          protectBodyReservedStrip(cleared, activeLayer.pixels);
          onCommitLayerPixels(activeLayer.id, cleared);
          setFloating({
            rect: { ...activeSel },
            pixels: extracted,
            originRect: { ...activeSel },
          });
        }
        modeRef.current = 'move-selection';
        floatingDragStartRef.current = {
          pixelX: px,
          pixelY: py,
          rectX: activeSel.x,
          rectY: activeSel.y,
        };
        return;
      }

      // If we had a floating selection and clicked outside, commit it first
      if (floating) {
        commitFloatingSelection();
      }

      const clampedX = Math.max(0, Math.min(frame.width - 1, px));
      const clampedY = Math.max(0, Math.min(frame.height - 1, py));
      selectAnchorRef.current = { x: clampedX, y: clampedY };
      setSelection({ x: clampedX, y: clampedY, width: 1, height: 1 });
      modeRef.current = 'select-drag';
      return;
    }

    // Commit any floating selection if switching to drawing
    if (floating) {
      commitFloatingSelection();
    }

    if (!activeLayer.visible) return;

    // Flood Fill tool
    if (tool === 'fill') {
      const next = clonePixels(activeLayer.pixels);
      if (floodFill(next, frame.width, frame.height, px, py, activeColor, mirrorX)) {
        protectBodyReservedStrip(next, activeLayer.pixels);
        onCommitLayerPixels(activeLayer.id, next);
      }
      return;
    }

    // Pencil / Eraser stroke
    if (tool === 'pencil' || tool === 'eraser') {
      const draft = clonePixels(activeLayer.pixels);
      const rgba: [number, number, number, number] =
        tool === 'eraser' ? [0, 0, 0, 0] : hexToRgba(activeColor);
      const changed = drawPixelLine(
        draft,
        frame.width,
        frame.height,
        px,
        py,
        px,
        py,
        brushSize,
        rgba,
        mirrorX
      );
      protectBodyReservedStrip(draft, activeLayer.pixels);
      draftLayerIdRef.current = activeLayer.id;
      draftPixelsRef.current = draft;
      strokeChangedRef.current = changed;
      lastPixelRef.current = { x: px, y: py };
      activeStrokePointerRef.current = e.pointerId;
      modeRef.current = 'draw';
      if (changed) {
        onLiveDraftPixels?.({ layerId: activeLayer.id, pixels: new Uint8ClampedArray(draft) });
      }
      renderCanvas();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const existing = pointersRef.current.get(e.pointerId);
    if (existing) {
      existing.clientX = e.clientX;
      existing.clientY = e.clientY;
    }

    const coords = clientToPixel(e.clientX, e.clientY);
    onTelemetryChange({
      pointerType: e.pointerType,
      pixelX: coords ? coords.px : null,
      pixelY: coords ? coords.py : null,
      pressure: e.pointerType === 'pen' ? e.pressure : null,
      activeTouches: Array.from(pointersRef.current.values()).filter(
        (p) => p.pointerType === 'touch'
      ).length,
    });

    if (e.pointerType === 'touch' && penActiveIdRef.current !== null) {
      return;
    }

    if (modeRef.current === 'pinch' && pinchStartRef.current) {
      const touches = Array.from(pointersRef.current.values()).filter(
        (p) => p.pointerType === 'touch'
      );
      if (touches.length >= 2) {
        const [a, b] = touches;
        const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY) || 1;
        const midX = (a.clientX + b.clientX) / 2;
        const midY = (a.clientY + b.clientY) / 2;
        const start = pinchStartRef.current;

        const scaleRatio = dist / start.dist;
        const nextZoom = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, Math.round(start.zoom * scaleRatio * 2) / 2)
        );
        const dx = midX - start.midX;
        const dy = midY - start.midY;
        onViewStateChange({
          zoom: nextZoom,
          panX: Math.round(start.panX + dx),
          panY: Math.round(start.panY + dy),
        });
      }
      return;
    }

    if (modeRef.current === 'pan' && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      onViewStateChange({
        zoom: viewStateRef.current.zoom,
        panX: Math.round(panStartRef.current.panX + dx),
        panY: Math.round(panStartRef.current.panY + dy),
      });
      return;
    }

    if (modeRef.current === 'select-drag' && selectAnchorRef.current && coords) {
      const cx = Math.max(0, Math.min(frame.width - 1, coords.px));
      const cy = Math.max(0, Math.min(frame.height - 1, coords.py));
      const ax = selectAnchorRef.current.x;
      const ay = selectAnchorRef.current.y;
      const x = Math.min(ax, cx);
      const y = Math.min(ay, cy);
      setSelection({
        x,
        y,
        width: Math.abs(cx - ax) + 1,
        height: Math.abs(cy - ay) + 1,
      });
      return;
    }

    if (modeRef.current === 'move-selection' && floatingDragStartRef.current && coords) {
      const dx = coords.px - floatingDragStartRef.current.pixelX;
      const dy = coords.py - floatingDragStartRef.current.pixelY;
      setFloating((prev) =>
        prev
          ? {
              ...prev,
              rect: {
                ...prev.rect,
                x: floatingDragStartRef.current!.rectX + dx,
                y: floatingDragStartRef.current!.rectY + dy,
              },
            }
          : null
      );
      return;
    }

    if (
      modeRef.current === 'draw' &&
      activeStrokePointerRef.current === e.pointerId &&
      draftPixelsRef.current &&
      lastPixelRef.current &&
      coords
    ) {
      const rgba: [number, number, number, number] =
        tool === 'eraser' ? [0, 0, 0, 0] : hexToRgba(activeColor);
      const changed = drawPixelLine(
        draftPixelsRef.current,
        frame.width,
        frame.height,
        lastPixelRef.current.x,
        lastPixelRef.current.y,
        coords.px,
        coords.py,
        brushSize,
        rgba,
        mirrorX
      );
      if (activeLayer) {
        protectBodyReservedStrip(draftPixelsRef.current, activeLayer.pixels);
      }
      if (changed) {
        strokeChangedRef.current = true;
        if (draftLayerIdRef.current) {
          onLiveDraftPixels?.({
            layerId: draftLayerIdRef.current,
            pixels: new Uint8ClampedArray(draftPixelsRef.current),
          });
        }
      }
      lastPixelRef.current = { x: coords.px, y: coords.py };
      renderCanvas();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>, isCancel: boolean) => {
    pointersRef.current.delete(e.pointerId);
    if (penActiveIdRef.current === e.pointerId) {
      penActiveIdRef.current = null;
    }

    if (modeRef.current === 'draw' && activeStrokePointerRef.current === e.pointerId) {
      if (!isCancel && draftPixelsRef.current && draftLayerIdRef.current && strokeChangedRef.current) {
        onCommitLayerPixels(draftLayerIdRef.current, draftPixelsRef.current);
      }
      draftPixelsRef.current = null;
      draftLayerIdRef.current = null;
      activeStrokePointerRef.current = null;
      lastPixelRef.current = null;
      strokeChangedRef.current = false;
      modeRef.current = 'idle';
      onLiveDraftPixels?.(null);
      renderCanvas();
      return;
    }

    if (modeRef.current === 'pinch') {
      const touches = Array.from(pointersRef.current.values()).filter(
        (p) => p.pointerType === 'touch'
      );
      if (touches.length < 2) {
        pinchStartRef.current = null;
        modeRef.current = 'idle';
      }
      return;
    }

    if (modeRef.current === 'move-selection') {
      floatingDragStartRef.current = null;
      modeRef.current = 'idle';
      return;
    }

    if (modeRef.current === 'select-drag') {
      selectAnchorRef.current = null;
      modeRef.current = 'idle';
      return;
    }

    if (modeRef.current === 'pan') {
      panStartRef.current = null;
      modeRef.current = 'idle';
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 1 : -1;
    const vs = viewStateRef.current;
    const delta = vs.zoom >= 12 ? step * 2 : step;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vs.zoom + delta));
    onViewStateChange({ ...vs, zoom: nextZoom });
  };

  const handleDeleteSelection = () => {
    if (floating) {
      setFloating(null);
      setSelection(null);
      return;
    }
    if (selection && activeLayer) {
      const next = clonePixels(activeLayer.pixels);
      clearSelectionPixels(next, frame.width, frame.height, selection);
      protectBodyReservedStrip(next, activeLayer.pixels);
      onCommitLayerPixels(activeLayer.id, next);
      setSelection(null);
    }
  };

  return (
    <div ref={containerRef} className="canvas-stage">
      <canvas
        ref={canvasRef}
        className={`pixel-canvas tool-${tool} ${spacePressed ? 'cursor-grab' : ''}`}
        style={{ width: viewportSize.width, height: viewportSize.height }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
      />

      {(selection || floating) && (
        <div className="selection-floating-bar">
          <span>
            選取 {floating ? floating.rect.width : selection?.width}×
            {floating ? floating.rect.height : selection?.height}
          </span>
          {floating && (
            <button type="button" className="mini-pill primary" onClick={commitFloatingSelection}>
              確認貼上
            </button>
          )}
          <button type="button" className="mini-pill danger" onClick={handleDeleteSelection}>
            清除選區
          </button>
          <button
            type="button"
            className="mini-pill"
            onClick={() => {
              if (floating) commitFloatingSelection();
              setSelection(null);
            }}
          >
            取消
          </button>
        </div>
      )}
    </div>
  );
};
