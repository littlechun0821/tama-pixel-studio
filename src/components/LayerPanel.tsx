import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import type { PixelFrame } from '../types/studio';
import { PixelThumbnail } from './PixelThumbnail';

interface LayerPanelProps {
  frame: PixelFrame;
  onSelectLayer: (layerId: string) => void;
  onAddLayer: () => void;
  onDuplicateLayer: (layerId: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onToggleVisibility: (layerId: string) => void;
  onRenameLayer: (layerId: string, nextName: string) => void;
  onMoveLayer: (layerId: string, direction: 'up' | 'down') => void;
}

export const LayerPanel: React.FC<LayerPanelProps> = ({
  frame,
  onSelectLayer,
  onAddLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onToggleVisibility,
  onRenameLayer,
  onMoveLayer,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  // Render top-most layer first in UI (layers array is bottom-to-top)
  const displayLayers = [...frame.layers].reverse();

  const beginRename = (id: string, currentName: string) => {
    setEditingId(id);
    setDraftName(currentName);
  };

  const commitRename = () => {
    if (editingId && draftName.trim()) {
      onRenameLayer(editingId, draftName.trim());
    }
    setEditingId(null);
  };

  return (
    <section className="inspector-section layers-section">
      <div className="section-header">
        <span className="section-title">圖層 ({frame.layers.length})</span>
        <button
          type="button"
          className="icon-chip accent"
          onClick={onAddLayer}
          title="新增圖層"
          aria-label="新增圖層"
        >
          <Plus size={16} />
          <span>新增</span>
        </button>
      </div>

      <div className="layer-list">
        {displayLayers.map((layer, revIdx) => {
          const isActive = layer.id === frame.activeLayerId;
          const isTop = revIdx === 0;
          const isBottom = revIdx === displayLayers.length - 1;

          return (
            <div
              key={layer.id}
              className={`layer-row ${isActive ? 'active' : ''} ${
                !layer.visible ? 'is-hidden' : ''
              }`}
              onClick={() => onSelectLayer(layer.id)}
            >
              <button
                type="button"
                className="layer-eye-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleVisibility(layer.id);
                }}
                title={layer.visible ? '隱藏圖層' : '顯示圖層'}
                aria-label={layer.visible ? '隱藏圖層' : '顯示圖層'}
              >
                {layer.visible ? <Eye size={15} /> : <EyeOff size={15} />}
              </button>

              <PixelThumbnail
                layers={[layer]}
                width={frame.width}
                height={frame.height}
                boxSize={34}
              />

              <div className="layer-name-col">
                {editingId === layer.id ? (
                  <input
                    className="layer-rename-input"
                    value={draftName}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setDraftName(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename();
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                  />
                ) : (
                  <span
                    className="layer-name"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      beginRename(layer.id, layer.name);
                    }}
                  >
                    {layer.name}
                  </span>
                )}
              </div>

              <div className="layer-actions" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="mini-icon-btn"
                  onClick={() => beginRename(layer.id, layer.name)}
                  title="重新命名"
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  className="mini-icon-btn"
                  disabled={isTop}
                  onClick={() => onMoveLayer(layer.id, 'up')}
                  title="上移一層"
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  className="mini-icon-btn"
                  disabled={isBottom}
                  onClick={() => onMoveLayer(layer.id, 'down')}
                  title="下移一層"
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  type="button"
                  className="mini-icon-btn"
                  onClick={() => onDuplicateLayer(layer.id)}
                  title="複製圖層"
                >
                  <Copy size={13} />
                </button>
                <button
                  type="button"
                  className="mini-icon-btn danger"
                  disabled={frame.layers.length <= 1}
                  onClick={() => onDeleteLayer(layer.id)}
                  title="刪除圖層"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
