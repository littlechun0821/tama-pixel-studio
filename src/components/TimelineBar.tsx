import React from 'react';
import { Copy, Layers, Pause, Play, Plus, Trash2 } from 'lucide-react';
import {
  formatFrameNumber,
  formatFramePoseLabel,
  getDefaultPoseName,
} from '../constants/posePresets';
import type { CategoryKey } from '../parser/mymeets';
import type { PixelFrame } from '../types/studio';
import { PixelThumbnail } from './PixelThumbnail';

interface TimelineBarProps {
  category: CategoryKey;
  frames: PixelFrame[];
  activeFrameIndex: number;
  isPlaying: boolean;
  fps: number;
  onionSkin: boolean;
  onSelectFrame: (index: number) => void;
  onChangePoseName: (index: number, nextPoseName: string) => void;
  onAddFrame: () => void;
  onDuplicateFrame: () => void;
  onDeleteFrame: () => void;
  onTogglePlay: () => void;
  onChangeFps: (fps: number) => void;
  onToggleOnionSkin: () => void;
}

export const TimelineBar: React.FC<TimelineBarProps> = ({
  category,
  frames,
  activeFrameIndex,
  isPlaying,
  fps,
  onionSkin,
  onSelectFrame,
  onChangePoseName,
  onAddFrame,
  onDuplicateFrame,
  onDeleteFrame,
  onTogglePlay,
  onChangeFps,
  onToggleOnionSkin,
}) => {
  const activeFrame = frames[activeFrameIndex];
  const currentPoseValue =
    activeFrame?.poseName ?? getDefaultPoseName(category, activeFrameIndex);

  return (
    <footer className="timeline-bar">
      <div className="timeline-controls">
        <button
          type="button"
          className={`timeline-btn ${isPlaying ? 'active' : ''}`}
          onClick={onTogglePlay}
          title={isPlaying ? '暫停預覽' : '播放影格預覽'}
        >
          {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          <span>{isPlaying ? '暫停' : '播放'}</span>
        </button>

        <select
          className="fps-select"
          value={fps}
          onChange={(e) => onChangeFps(Number(e.target.value))}
          aria-label="播放速度 FPS"
        >
          <option value={2}>2 FPS</option>
          <option value={4}>4 FPS</option>
          <option value={6}>6 FPS</option>
          <option value={8}>8 FPS</option>
        </select>

        <button
          type="button"
          className={`timeline-btn ${onionSkin ? 'active' : ''}`}
          onClick={onToggleOnionSkin}
          title="開關洋蔥皮（顯示前一格半透明參考）"
        >
          <Layers size={17} />
          <span>洋蔥皮</span>
        </button>

        <div className="timeline-divider" />

        {/* Pose Name Editor alongside Frame Number (UI-only, never affects ZIP export) */}
        <label
          className="pose-inline-field"
          title="僅供編輯器內部辨識動作／姿勢，不寫入也不影響 ZIP 匯出檔名與結構"
        >
          <span className="pose-num-tag">{formatFrameNumber(activeFrameIndex)}｜</span>
          <input
            type="text"
            className="pose-name-input"
            value={currentPoseValue}
            onChange={(e) => onChangePoseName(activeFrameIndex, e.target.value)}
            placeholder="姿勢名稱（例如：站立）"
            aria-label="姿勢名稱"
          />
        </label>

        <div className="timeline-divider" />

        <button
          type="button"
          className="timeline-btn"
          onClick={onAddFrame}
          title="新增空白影格"
        >
          <Plus size={18} />
          <span>新增影格</span>
        </button>

        <button
          type="button"
          className="timeline-btn"
          onClick={onDuplicateFrame}
          title="複製目前影格"
        >
          <Copy size={17} />
          <span>複製</span>
        </button>

        <button
          type="button"
          className="timeline-btn danger"
          disabled={frames.length <= 1}
          onClick={onDeleteFrame}
          title="刪除目前影格"
        >
          <Trash2 size={17} />
        </button>
      </div>

      <div className="timeline-strip" role="listbox" aria-label="影格時間軸">
        {frames.map((frame, idx) => {
          const active = idx === activeFrameIndex;
          const label = formatFramePoseLabel(category, idx, frame.poseName);
          return (
            <button
              key={frame.id}
              type="button"
              role="option"
              aria-selected={active}
              className={`frame-card pose-frame-card ${active ? 'active' : ''}`}
              onClick={() => onSelectFrame(idx)}
              title={`${label} (${frame.width}×${frame.height})`}
            >
              <PixelThumbnail
                layers={frame.layers}
                width={frame.width}
                height={frame.height}
                boxSize={50}
              />
              <div className="frame-pose-caption">{label}</div>
              <div className="frame-meta">
                <span className="frame-dim">
                  {frame.width}×{frame.height}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </footer>
  );
};
