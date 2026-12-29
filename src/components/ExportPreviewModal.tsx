import React, { useMemo, useState } from 'react';
import { Download, FileArchive, Image as ImageIcon, X } from 'lucide-react';
import {
  exportCategorySheetToPngDataUrl,
  exportFrameToPngDataUrl,
} from '../engine/pixelOps';
import type { CategoryKey } from '../parser/mymeets';
import type { PixelFrame, TamaProject } from '../types/studio';

interface ExportPreviewModalProps {
  isOpen: boolean;
  project: TamaProject;
  activeCategory: CategoryKey;
  activeFrame: PixelFrame;
  onClose: () => void;
  onOpenZipExport: () => void;
}

export const ExportPreviewModal: React.FC<ExportPreviewModalProps> = ({
  isOpen,
  project,
  activeCategory,
  activeFrame,
  onClose,
  onOpenZipExport,
}) => {
  const [scale, setScale] = useState<number>(8);
  const [mode, setMode] = useState<'frame' | 'sheet'>('frame');

  const previewUrl = useMemo(() => {
    if (!isOpen) return '';
    if (mode === 'frame') {
      return exportFrameToPngDataUrl(activeFrame, scale);
    }
    return exportCategorySheetToPngDataUrl(project.workspaces[activeCategory].frames, scale);
  }, [isOpen, mode, activeFrame, project, activeCategory, scale]);

  if (!isOpen) return null;

  const handleDownloadPng = () => {
    if (!previewUrl) return;
    const link = document.createElement('a');
    link.href = previewUrl;
    const safeName = project.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
    link.download =
      mode === 'frame'
        ? `${safeName}_${activeCategory}_frame${
            project.workspaces[activeCategory].activeFrameIndex + 1
          }_${scale}x.png`
        : `${safeName}_${activeCategory}_sheet_${scale}x.png`;
    link.click();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <ImageIcon size={20} />
            <h2>PNG 像素預覽輸出</h2>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="關閉">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="export-controls-row">
            <div className="segmented-group">
              <button
                type="button"
                className={mode === 'frame' ? 'active' : ''}
                onClick={() => setMode('frame')}
              >
                目前影格 ({activeFrame.width}×{activeFrame.height})
              </button>
              <button
                type="button"
                className={mode === 'sheet' ? 'active' : ''}
                onClick={() => setMode('sheet')}
              >
                {activeCategory} 全影格精靈圖 ({project.workspaces[activeCategory].frames.length}{' '}
                格)
              </button>
            </div>

            <div className="segmented-group">
              {[1, 4, 8].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={scale === s ? 'active' : ''}
                  onClick={() => setScale(s)}
                >
                  {s}×
                </button>
              ))}
            </div>

            <button type="button" className="primary-action-btn" onClick={handleDownloadPng}>
              <Download size={17} />
              <span>下載透明 PNG</span>
            </button>
          </div>

          <div className="export-preview-stage">
            {previewUrl && (
              <img src={previewUrl} alt="像素預覽" className="export-preview-img" />
            )}
          </div>

          <div className="phase2-status-box info">
            <div className="phase2-title">
              <FileArchive size={16} />
              <span>需要產生 MyMeets / Meets Link 專用 12 檔 ZIP？</span>
            </div>
            <p className="muted" style={{ margin: '0 0 8px' }}>
              請使用第二階段「匯出 ZIP」系統執行 9 項匯出前檢查、保留前導零人物 ID 與二進位封裝。
            </p>
            <button
              type="button"
              className="secondary-action-btn"
              onClick={() => {
                onClose();
                onOpenZipExport();
              }}
            >
              <FileArchive size={16} />
              <span>開啟 MyMeets ZIP 匯出視窗</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
