import React from 'react';
import { FolderOpen, Plus, Trash2, X } from 'lucide-react';
import type { ProjectSummary } from '../types/studio';

interface ProjectManagerModalProps {
  isOpen: boolean;
  projects: ProjectSummary[];
  currentProjectId: string;
  onClose: () => void;
  onCreateBlank: () => void;
  onOpenProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

export const ProjectManagerModal: React.FC<ProjectManagerModalProps> = ({
  isOpen,
  projects,
  currentProjectId,
  onClose,
  onCreateBlank,
  onOpenProject,
  onDeleteProject,
}) => {
  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-group">
            <FolderOpen size={20} />
            <h2>角色專案管理（IndexedDB 本機儲存）</h2>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="關閉">
            <X size={20} />
          </button>
        </div>

        <div className="modal-body">
          <div className="project-toolbar">
            <button type="button" className="primary-action-btn" onClick={onCreateBlank}>
              <Plus size={18} />
              <span>建立空白角色專案</span>
            </button>
          </div>

          <div className="project-list">
            {projects.map((proj) => {
              const isCurrent = proj.id === currentProjectId;
              const updatedText = new Date(proj.updatedAt).toLocaleString('zh-TW', {
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={proj.id}
                  className={`project-row ${isCurrent ? 'current' : ''}`}
                  onClick={() => {
                    if (!isCurrent) onOpenProject(proj.id);
                    onClose();
                  }}
                >
                  <div className="project-info">
                    <div className="project-name-line">
                      <strong>{proj.name}</strong>
                      {isCurrent && <span className="current-badge">編輯中</span>}
                      {proj.hasSourceArchive && <span className="zip-badge">含原始 ZIP</span>}
                    </div>
                    <div className="project-meta-line">
                      <span>
                        B:{proj.frameCounts.B} · M:{proj.frameCounts.M} · A:{proj.frameCounts.A} ·
                        K:{proj.frameCounts.K}
                      </span>
                      <span>最後儲存：{updatedText}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="mini-icon-btn danger"
                    disabled={projects.length <= 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`確定要刪除專案「${proj.name}」嗎？此動作無法復原。`)) {
                        onDeleteProject(proj.id);
                      }
                    }}
                    title="刪除專案"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
