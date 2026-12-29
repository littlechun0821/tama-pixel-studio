import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileArchive,
  Laptop,
  RefreshCw,
  Share2,
  Tablet,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { createId } from '../engine/projectFactory';
import {
  buildMyMeetsZip,
  normalizeCharacterId,
  parseMyMeetsZip,
  runPreExportChecks,
  shareZipViaSystemSheet,
  suggestFolderName,
  triggerZipDownload,
  type ExportedZipArtifact,
} from '../parser/mymeets';
import {
  deleteTestRecord,
  listTestRecords,
  saveTestRecord,
  type CompatibilityTestMethod,
  type CompatibilityTestRecord,
  type CompatibilityTestResult,
} from '../storage/projectDb';
import type { StoredRawArchive, TamaProject } from '../types/studio';

interface ZipExportModalProps {
  isOpen: boolean;
  project: TamaProject;
  storedArchive: StoredRawArchive | null;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

type ModalTab = 'export' | 'guide' | 'logs';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(2)} KB (${n.toLocaleString()} B)`;
}

export const ZipExportModal: React.FC<ZipExportModalProps> = ({
  isOpen,
  project,
  storedArchive,
  onClose,
  onNotify,
}) => {
  const [tab, setTab] = useState<ModalTab>('export');

  // Character export settings
  const defaultId = useMemo(() => {
    const prefix = storedArchive?.characterCodePrefix;
    if (prefix) return normalizeCharacterId(prefix);
    return '0260';
  }, [storedArchive]);

  const [characterName, setCharacterName] = useState(project.name || 'Piano Chi');
  const [characterId, setCharacterId] = useState(defaultId);
  const [folderName, setFolderName] = useState(() =>
    suggestFolderName(project.name || 'Piano Chi', defaultId)
  );
  const [folderEditedManually, setFolderEditedManually] = useState(false);

  // Export state
  const [isBuilding, setIsBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [artifact, setArtifact] = useState<ExportedZipArtifact | null>(null);
  const [roundTripMsg, setRoundTripMsg] = useState<string | null>(null);
  const [roundTripOk, setRoundTripOk] = useState<boolean>(false);

  // Real-world test guide & log form state
  const [guideMode, setGuideMode] = useState<CompatibilityTestMethod>('ipad-meets-link');
  const [testLogs, setTestLogs] = useState<CompatibilityTestRecord[]>([]);
  const [activeLogId, setActiveLogId] = useState<string | null>(null);
  const [logResult, setLogResult] = useState<CompatibilityTestResult>('untested');
  const [logFailureReason, setLogFailureReason] = useState('');
  const [logNotes, setLogNotes] = useState('');

  // Sync defaults when modal opens for a project
  useEffect(() => {
    if (!isOpen) return;
    const nextName = project.name || 'Piano Chi';
    const nextId = storedArchive?.characterCodePrefix
      ? normalizeCharacterId(storedArchive.characterCodePrefix)
      : '0260';
    setCharacterName(nextName);
    setCharacterId(nextId);
    setFolderName(suggestFolderName(nextName, nextId));
    setFolderEditedManually(false);
    setArtifact(null);
    setBuildError(null);
    setRoundTripMsg(null);
    setRoundTripOk(false);
    void loadLogs();
  }, [isOpen, project.id, project.name, storedArchive?.characterCodePrefix]);

  const loadLogs = async () => {
    try {
      const records = await listTestRecords();
      setTestLogs(records);
    } catch {
      // Ignore if IndexedDB unavailable
    }
  };

  const handleNameChange = (val: string) => {
    setCharacterName(val);
    if (!folderEditedManually) {
      setFolderName(suggestFolderName(val, characterId));
    }
  };

  const handleIdChange = (val: string) => {
    // Allow user to type digits freely while keeping leading zeros as string
    const digitsOnly = val.replace(/\D+/g, '').slice(0, 4);
    setCharacterId(digitsOnly);
    if (!folderEditedManually) {
      setFolderName(suggestFolderName(characterName, digitsOnly || '0260'));
    }
  };

  const validation = useMemo(() => {
    if (!isOpen) return null;
    return runPreExportChecks(project, storedArchive, {
      characterName,
      characterId,
      folderName,
    });
  }, [isOpen, project, storedArchive, characterName, characterId, folderName]);

  if (!isOpen) return null;

  const handleBuildZip = async () => {
    setIsBuilding(true);
    setBuildError(null);
    setRoundTripMsg(null);
    setRoundTripOk(false);
    try {
      const built = await buildMyMeetsZip(project, storedArchive, {
        characterName,
        characterId,
        folderName,
      });

      // Immediately perform internal round-trip decode check (never claimed as real MyMeets compatibility)
      let rtPassed = false;
      try {
        const reDecoded = await parseMyMeetsZip(built.arrayBuffer, built.zipFileName);
        const expectedTotal =
          project.workspaces.B.frames.length +
          project.workspaces.M.frames.length +
          project.workspaces.A.frames.length +
          project.workspaces.K.frames.length;
        rtPassed =
          reDecoded.report.totalEntries === 12 &&
          reDecoded.report.totalDecodedSprites === expectedTotal &&
          reDecoded.report.crossCategoryOffsetsContiguous;
        setRoundTripOk(rtPassed);
        setRoundTripMsg(
          rtPassed
            ? `內部往返驗證通過（12 檔 / ${reDecoded.report.totalDecodedSprites} 格精靈皆可正確重新解碼；注意：僅代表內部格式往返一致，仍須實機測試確認 MyMeets 相容性）`
            : `內部往返驗證出現差異：解碼 ${reDecoded.report.totalDecodedSprites} / ${expectedTotal} 格`
        );
      } catch (rtErr) {
        setRoundTripOk(false);
        setRoundTripMsg(
          `內部重新解碼失敗：${rtErr instanceof Error ? rtErr.message : String(rtErr)}`
        );
      }

      setArtifact(built);

      // Auto-create an "untested" test log entry so user can track real-world MyMeets / Meets Link tests
      const newRecord: CompatibilityTestRecord = {
        id: createId('testlog'),
        projectId: project.id,
        characterName: built.characterName,
        characterId: built.characterId,
        zipFileName: built.zipFileName,
        exportedAt: built.exportedAt,
        testMethod: guideMode,
        result: 'untested',
        failureReason: '',
        notes: '',
        internalRoundTripPassed: rtPassed,
        updatedAt: Date.now(),
      };
      await saveTestRecord(newRecord);
      setActiveLogId(newRecord.id);
      setLogResult('untested');
      setLogFailureReason('');
      setLogNotes('');
      await loadLogs();
      onNotify(`已本機建立 ${built.zipFileName}（12 個二進位檔）`);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsBuilding(false);
    }
  };

  const handleShareOnIpad = async () => {
    if (!artifact) return;
    const status = await shareZipViaSystemSheet(artifact);
    if (status === 'shared') {
      onNotify('已透過系統分享選單傳送 ZIP');
    } else if (status === 'unsupported') {
      triggerZipDownload(artifact);
      onNotify('此瀏覽器不支援直接檔案分享，已改用本機下載 ZIP');
    }
  };

  const handleSaveTestResult = async () => {
    const target = testLogs.find((r) => r.id === activeLogId);
    if (!target) {
      onNotify('請先產生匯出 ZIP 或從紀錄清單選取一筆紀錄');
      return;
    }
    const updated: CompatibilityTestRecord = {
      ...target,
      testMethod: guideMode,
      result: logResult,
      failureReason: logResult === 'failed' ? logFailureReason.trim() : '',
      notes: logNotes.trim(),
      updatedAt: Date.now(),
    };
    await saveTestRecord(updated);
    await loadLogs();
    onNotify('已儲存實機相容性測試紀錄');
  };

  const handleDeleteLog = async (id: string) => {
    await deleteTestRecord(id);
    if (activeLogId === id) setActiveLogId(null);
    await loadLogs();
  };

  const selectLogToEdit = (rec: CompatibilityTestRecord) => {
    setActiveLogId(rec.id);
    setGuideMode(rec.testMethod);
    setLogResult(rec.result);
    setLogFailureReason(rec.failureReason);
    setLogNotes(rec.notes);
    setTab('guide');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <FileArchive size={20} />
            <h2>MyMeets 二進位 ZIP 匯出與實機測試系統</h2>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="關閉">
            <X size={20} />
          </button>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="modal-tabs-bar">
          <button
            type="button"
            className={`modal-tab-btn ${tab === 'export' ? 'active' : ''}`}
            onClick={() => setTab('export')}
          >
            <FileArchive size={15} />
            <span>1. 匯出設定與檢查</span>
          </button>
          <button
            type="button"
            className={`modal-tab-btn ${tab === 'guide' ? 'active' : ''}`}
            onClick={() => setTab('guide')}
          >
            <Tablet size={15} />
            <span>2. 電腦 MyMeets / iPad Meets Link 測試流程</span>
          </button>
          <button
            type="button"
            className={`modal-tab-btn ${tab === 'logs' ? 'active' : ''}`}
            onClick={() => setTab('logs')}
          >
            <ClipboardCheck size={15} />
            <span>3. 測試紀錄 ({testLogs.length})</span>
          </button>
        </div>

        <div className="modal-body">
          {tab === 'export' && (
            <>
              <div className="export-form-grid">
                <label className="form-field">
                  <span>人物名稱</span>
                  <input
                    type="text"
                    value={characterName}
                    onChange={(e) => handleNameChange(e.target.value)}
                    placeholder="例如：Piano Chi"
                  />
                </label>

                <label className="form-field">
                  <span>人物 ID（4 位數，嚴格保留前導零）</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={characterId}
                    onChange={(e) => handleIdChange(e.target.value)}
                    placeholder="0260"
                  />
                </label>

                <label className="form-field">
                  <span>匯出資料夾名稱（ZIP 內部唯一根資料夾）</span>
                  <input
                    type="text"
                    value={folderName}
                    onChange={(e) => {
                      setFolderEditedManually(true);
                      setFolderName(e.target.value);
                    }}
                    placeholder="Piano Chi260-MyMeets"
                  />
                </label>

                <label className="form-field">
                  <span>匯出格式</span>
                  <input
                    type="text"
                    readOnly
                    value="MyMeets 12 檔二進位 ZIP（Offset / Tbl / Char）"
                  />
                </label>
              </div>

              {validation && (
                <div className="export-preview-files-box">
                  <div className="files-box-title">
                    預計產生結構：<code>{folderName || '(未命名)'}/</code>（共 12 個原始二進位檔）
                  </div>
                  <div className="files-chip-grid">
                    {validation.expectedFiles.map((fn) => (
                      <code key={fn} className="file-chip">
                        {fn}
                      </code>
                    ))}
                  </div>
                </div>
              )}

              {/* 9 Automated Pre-Export Checks */}
              {validation && (
                <div className="checks-panel">
                  <h3 className="checks-heading">匯出前自動檢查（9 項）</h3>
                  <div className="checks-list">
                    {validation.checks.map((chk) => (
                      <div key={chk.id} className={`check-row status-${chk.status}`}>
                        <div className="check-icon">
                          {chk.status === 'pass' ? (
                            <CheckCircle2 size={16} />
                          ) : chk.status === 'warn' ? (
                            <AlertTriangle size={16} />
                          ) : (
                            <XCircle size={16} />
                          )}
                        </div>
                        <div className="check-content">
                          <div className="check-label">{chk.label}</div>
                          <div className="check-msg">{chk.message}</div>
                          {chk.details && chk.details.length > 0 && (
                            <ul className="check-details">
                              {chk.details.map((d, i) => (
                                <li key={i}>{d}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {buildError && (
                <div className="alert-banner error">
                  <AlertTriangle size={18} />
                  <span>{buildError}</span>
                </div>
              )}

              <div className="export-action-footer">
                <button
                  type="button"
                  className="primary-action-btn"
                  disabled={isBuilding || !validation?.canExport}
                  onClick={() => void handleBuildZip()}
                >
                  <FileArchive size={18} />
                  <span>
                    {isBuilding ? '正在本機編碼並壓縮 ZIP…' : '執行二進位編碼並建立 ZIP'}
                  </span>
                </button>
              </div>

              {/* Post-Export Result Card */}
              {artifact && (
                <div className="export-result-card">
                  <div className="export-result-header">
                    <CheckCircle2 size={19} />
                    <strong>ZIP 建置完成（純本機運算，未上傳至任何伺服器）</strong>
                  </div>

                  <div className="report-summary-strip">
                    <div className="summary-stat">
                      <span className="stat-label">人物名稱 / ID</span>
                      <span className="stat-val">
                        {artifact.characterName}（c{artifact.characterId}）
                      </span>
                    </div>
                    <div className="summary-stat">
                      <span className="stat-label">ZIP 檔案名稱</span>
                      <span className="stat-val">{artifact.zipFileName}</span>
                    </div>
                    <div className="summary-stat">
                      <span className="stat-label">產生檔案數</span>
                      <span className="stat-val accent">{artifact.fileCount} 個二進位檔</span>
                    </div>
                    <div className="summary-stat">
                      <span className="stat-label">ZIP 檔案大小</span>
                      <span className="stat-val">{formatBytes(artifact.zipByteSize)}</span>
                    </div>
                  </div>

                  {roundTripMsg && (
                    <div className={`roundtrip-banner ${roundTripOk ? 'ok' : 'warn'}`}>
                      <RefreshCw size={15} />
                      <span>{roundTripMsg}</span>
                    </div>
                  )}

                  <div className="export-download-actions">
                    <button
                      type="button"
                      className="primary-action-btn"
                      onClick={() => triggerZipDownload(artifact)}
                    >
                      <Download size={18} />
                      <span>下載 ZIP（{artifact.zipFileName}）</span>
                    </button>

                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={() => void handleShareOnIpad()}
                    >
                      <Share2 size={17} />
                      <span>iPad 分享／存至「檔案」</span>
                    </button>

                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={() => setTab('guide')}
                    >
                      <Tablet size={17} />
                      <span>前往實機測試與記錄</span>
                    </button>
                  </div>

                  <div className="phase2-status-box">
                    <div className="phase2-title">
                      <AlertTriangle size={15} />
                      <span>未確認欄位保留聲明</span>
                    </div>
                    <ul>
                      {artifact.encoded.unverifiedFieldsNotice.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'guide' && (
            <div className="guide-section">
              <div className="segmented-group">
                <button
                  type="button"
                  className={guideMode === 'ipad-meets-link' ? 'active' : ''}
                  onClick={() => setGuideMode('ipad-meets-link')}
                >
                  <Tablet size={15} /> iPad Meets Link 測試流程
                </button>
                <button
                  type="button"
                  className={guideMode === 'desktop-mymeets' ? 'active' : ''}
                  onClick={() => setGuideMode('desktop-mymeets')}
                >
                  <Laptop size={15} /> 電腦本機 MyMeets 測試流程
                </button>
              </div>

              {guideMode === 'ipad-meets-link' ? (
                <div className="guide-card">
                  <h3>B. iPad Meets Link 實際匯入流程（iPadOS 檔案分享標準流程）</h3>
                  <p className="muted">
                    因 Meets Link 未提供公開可由網頁直接控制內部匯入的 URL Scheme，本工具採用 iPadOS 原生「檔案 App / 系統分享」安全流程：
                  </p>
                  <ol className="guide-steps">
                    <li>在「1. 匯出設定與檢查」點擊建立並下載 ZIP（或點「iPad 分享／存至檔案」）。</li>
                    <li>確認 ZIP 已存至 iPad <strong>「檔案（Files）」App</strong>（例如「下載項目」或「我的 iPad」）。</li>
                    <li>開啟 iPad 上的 <strong>Meets Link</strong> App。</li>
                    <li>在 Meets Link 中選擇匯入自製人物資源，並挑選剛才匯出的 ZIP 檔。</li>
                    <li>執行匯入並觀察角色預覽與傳輸至塔麻可吉機台是否正常。</li>
                    <li>返回 Tama Pixel Studio，在下方記錄實際測試結果（僅實機成功匯入才標示為 MyMeets 相容）。</li>
                  </ol>
                </div>
              ) : (
                <div className="guide-card">
                  <h3>A. 電腦本機 MyMeets 測試流程（Windows）</h3>
                  <p className="muted">
                    基於瀏覽器安全沙盒限制，網頁無法直接寫入 Windows 任意程式目錄，請依照以下步驟手動放置測試：
                  </p>
                  <ol className="guide-steps">
                    <li>先完成「1. 匯出設定與檢查」9 項驗證並下載本機 ZIP。</li>
                    <li>將下載的 ZIP 解壓縮，確認內含單一層人物資料夾（例如 <code>Piano Chi260-MyMeets/</code>）及 12 個 <code>.txt</code> 二進位檔。</li>
                    <li>將該資料夾複製到您電腦 MyMeets 程式對應的自製角色資源目錄（如 <code>assets/items/</code> 或 <code>assets/characters/</code>，依您使用的 MyMeets 版本為準）。</li>
                    <li>重新啟動電腦版 MyMeets，檢查角色列表是否成功載入該人物與圖示。</li>
                    <li>在下方標記本次實測為「測試成功」或「測試失敗」並填寫錯誤現象。</li>
                  </ol>
                </div>
              )}

              {/* Log Result Form */}
              <div className="test-record-form">
                <h3>記錄實機相容性測試結果</h3>
                {testLogs.length === 0 ? (
                  <p className="muted">
                    尚未有匯出紀錄。請先於「1. 匯出設定與檢查」建立一份 ZIP，系統會自動建立待測紀錄供您更新結果。
                  </p>
                ) : (
                  <>
                    <label className="form-field">
                      <span>選擇本次測試的匯出 ZIP</span>
                      <select
                        value={activeLogId ?? testLogs[0]?.id ?? ''}
                        onChange={(e) => {
                          const found = testLogs.find((r) => r.id === e.target.value);
                          if (found) {
                            setActiveLogId(found.id);
                            setGuideMode(found.testMethod);
                            setLogResult(found.result);
                            setLogFailureReason(found.failureReason);
                            setLogNotes(found.notes);
                          }
                        }}
                      >
                        {testLogs.map((rec) => (
                          <option key={rec.id} value={rec.id}>
                            {rec.zipFileName}（c{rec.characterId} ·{' '}
                            {new Date(rec.exportedAt).toLocaleString('zh-TW')}）
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="result-radio-row">
                      {(
                        [
                          ['untested', '尚未測試'],
                          ['passed', '測試成功（實機驗證 MyMeets 相容）'],
                          ['failed', '測試失敗'],
                        ] as Array<[CompatibilityTestResult, string]>
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={`result-pill ${val} ${logResult === val ? 'active' : ''}`}
                          onClick={() => setLogResult(val)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {logResult === 'failed' && (
                      <label className="form-field">
                        <span>失敗原因（例如：MyMeets 閃退、色彩錯位、缺格）</span>
                        <input
                          type="text"
                          value={logFailureReason}
                          onChange={(e) => setLogFailureReason(e.target.value)}
                          placeholder="請描述實際軟體回報的錯誤或顯示異常"
                        />
                      </label>
                    )}

                    <label className="form-field">
                      <span>使用者備註（機台版本 / App 版本 / 觀察細節）</span>
                      <textarea
                        rows={2}
                        value={logNotes}
                        onChange={(e) => setLogNotes(e.target.value)}
                        placeholder="例如：iPadOS 18 + Meets Link 測試結果..."
                      />
                    </label>

                    <button
                      type="button"
                      className="primary-action-btn"
                      onClick={() => void handleSaveTestResult()}
                    >
                      <ClipboardCheck size={17} />
                      <span>儲存實機測試結果</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {tab === 'logs' && (
            <div className="logs-section">
              <p className="muted">
                提醒：網站內部重新匯入成功僅代表「內部格式往返驗證通過」；唯有您實際以電腦 MyMeets 或 iPad Meets Link 成功匯入並標記後，才會顯示為「MyMeets 實機相容」。
              </p>

              {testLogs.length === 0 ? (
                <div className="empty-report-box">目前尚無匯出與相容性測試紀錄。</div>
              ) : (
                <div className="project-list">
                  {testLogs.map((rec) => (
                    <div
                      key={rec.id}
                      className="project-row"
                      onClick={() => selectLogToEdit(rec)}
                    >
                      <div className="project-info">
                        <div className="project-name-line">
                          <strong>
                            {rec.characterName}（c{rec.characterId}）
                          </strong>
                          <span className={`compat-badge ${rec.result}`}>
                            {rec.result === 'passed'
                              ? 'MyMeets 實機相容'
                              : rec.result === 'failed'
                              ? '測試失敗'
                              : '尚未實機測試'}
                          </span>
                          {rec.internalRoundTripPassed && (
                            <span className="zip-badge">內部往返通過</span>
                          )}
                        </div>
                        <div className="project-meta-line">
                          <span>{rec.zipFileName}</span>
                          <span>
                            方式：{rec.testMethod === 'ipad-meets-link' ? 'iPad Meets Link' : '電腦 MyMeets'}
                          </span>
                          <span>{new Date(rec.exportedAt).toLocaleString('zh-TW')}</span>
                        </div>
                        {rec.failureReason && (
                          <div className="log-fail-line">失敗原因：{rec.failureReason}</div>
                        )}
                        {rec.notes && <div className="log-note-line">備註：{rec.notes}</div>}
                      </div>

                      <button
                        type="button"
                        className="mini-icon-btn danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDeleteLog(rec.id);
                        }}
                        title="刪除此筆紀錄"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
