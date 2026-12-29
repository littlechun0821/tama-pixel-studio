import React, { useEffect, useRef } from 'react';
import { compositeLayers } from '../engine/pixelOps';
import type { PixelLayer } from '../types/studio';

interface PixelThumbnailProps {
  layers: PixelLayer[];
  width: number;
  height: number;
  boxSize?: number;
  className?: string;
}

export const PixelThumbnail: React.FC<PixelThumbnailProps> = ({
  layers,
  width,
  height,
  boxSize = 48,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    const composed = compositeLayers(layers, width, height);
    const imgData = new ImageData(new Uint8ClampedArray(composed), width, height);
    ctx.putImageData(imgData, 0, 0);
  }, [layers, width, height]);

  return (
    <div
      className={`pixel-thumb-box ${className}`}
      style={{ width: boxSize, height: boxSize }}
    >
      <canvas ref={canvasRef} className="pixel-thumb-canvas" />
    </div>
  );
};
