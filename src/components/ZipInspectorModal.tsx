import React, { useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileArchive,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { MyMeetsParseReport } from '../parser/mymeets';

interface ZipInspectorModalProps {
  isOpen: boolean;
  report: MyMeetsParseReport | null;
  isImporting: boolean;
  importError: string | null;
  onClose: () => void;
  onImportFile: (file: File) => void;
  onLoadBuiltInSample: () => void;
}

export const ZipInspectorModal: React.FC<ZipInspectorModalProps> = ({
  isOpen,
  report,
  isImporting,
  importError,
  onClose,
  onImportFile,
  onLoadBuiltInSample,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <FileArchive size={20} />
            <h2>MyMeets 人物 ZIP 匯入與二進位解析報告</h2>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="關閉">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="import-actions-card">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportFile(file);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              className="primary-action-btn"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={18} />
              <span>{isImporting ? '正在二進位解析中…' : '從 iPad / 檔案選擇 MyMeets ZIP'}</span>
            </button>

            <button
              type="button"
              className="secondary-action-btn"
              disabled={isImporting}
              onClick={onLoadBuiltInSample}
            >
              <Sparkles size={18} />
              <span>載入測試樣本（鋼琴吉 c0260）</span>
            </button>
          </div>

          {importError && (
            <div className="alert-banner error">
              <AlertTriangle size={18} />
              <span>{importError}</span>
            </div>
          )}

          {!report ? (
            <div className="empty-report-box">
              <p>目前專案尚未匯入 MyMeets 人物 ZIP。</p>
              <p className="muted">
                系統會以純二進位（Uint8Array）讀取 Offset / Tbl / Char 檔案，絕不經由純文字解碼破壞原始位元組，並於下方透明呈現已解析與尚未完全驗證的欄位。
              </p>
            </div>
          ) : (
            <div className="report-grid">
              <div className="report-summary-strip">
                <div className="summary-stat">
                  <span className="stat-label">來源檔案</span>
                  <span className="stat-val">{report.archiveName}</span>
                </div>
                <div className="summary-stat">
                  <span className="stat-label">角色編號</span>
                  <span className="stat-val">{report.characterCodePrefix ?? '未偵測'}</span>
                </div>
                <div className="summary-stat">
                  <span className="stat-label">成功解碼影格</span>
                  <span className="stat-val accent">{report.totalDecodedSprites} 格</span>
                </div>
                <div className="summary-stat">
                  <span className="stat-label">ZIP 原始檔數</span>
                  <span className="stat-val">{report.totalEntries} 檔（完整保留）</span>
                </div>
              </div>

              <div className="report-column">
                <h3 className="report-heading ok">
                  <CheckCircle2 size={17} />
                  <span>已成功解析資料（{report.parsedItems.length}）</span>
                </h3>
                <div className="report-list">
                  {report.parsedItems.map((item) => (
                    <div key={item.id} className="report-item ok">
                      <div className="report-item-top">
                        <span className={`scope-badge scope-${item.scope}`}>{item.scope}</span>
                        <strong>{item.fileName}</strong>
                      </div>
                      <p className="report-main">{item.summary}</p>
                      <p className="report-sub">{item.details}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="report-column">
                <h3 className="report-heading warn">
                  <AlertTriangle size={17} />
                  <span>尚未完全解析／原樣保留欄位（{report.unknownItems.length}）</span>
                </h3>
                <div className="report-list">
                  {report.unknownItems.map((item) => (
                    <div key={item.id} className="report-item warn">
                      <div className="report-item-top">
                        <span className={`scope-badge scope-${item.scope}`}>{item.scope}</span>
                        <strong>{item.fieldName}</strong>
                        <span className="byte-tag">{item.byteLength} bytes</span>
                      </div>
                      <div className="hex-preview-box">{item.hexPreview}</div>
                      <p className="report-sub">{item.reason}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
