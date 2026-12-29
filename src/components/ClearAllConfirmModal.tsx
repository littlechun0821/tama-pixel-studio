import React from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';

interface ClearAllConfirmModalProps {
  isOpen: boolean;
  projectName: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ClearAllConfirmModal: React.FC<ClearAllConfirmModalProps> = ({
  isOpen,
  projectName,
  onCancel,
  onConfirm,
}) => {
  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <AlertTriangle size={20} color="var(--accent-danger)" />
            <h2>一鍵清空整個專案畫布（B / M / A / K）</h2>
          </div>
          <button type="button" className="icon-close-btn" onClick={onCancel} aria-label="關閉">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="alert-banner error">
            <AlertTriangle size={18} />
            <span>
              確定要清空專案「<strong>{projectName}</strong>」中 <strong>B、M、A、K 四種分類的全部素材、圖層與影格內容</strong>嗎？
            </span>
          </div>

          <ul className="rules-bullet-list" style={{ fontSize: 13 }}>
            <li>將會清除目前專案內 B、M、A、K 所有影格與圖層像素，並恢復為空白透明畫布以便重新繪製。</li>
            <li><strong>不會刪除</strong>其他已儲存專案、已匯入的原始 ZIP 參考記錄。</li>
            <li><strong>不會影響</strong>固定的「可遺傳色票」、「定位標記色票」、一般自訂色票及日夜／繪圖設定。</li>
          </ul>

          <div className="export-download-actions" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="secondary-action-btn" onClick={onCancel}>
              取消保留
            </button>
            <button type="button" className="danger-action-btn" onClick={onConfirm}>
              <Trash2 size={17} />
              <span>確認一鍵清空全部 BMAK 畫布</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
