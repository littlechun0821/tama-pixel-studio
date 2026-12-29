import React from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import {
  getCategoryGuidelines,
  type SpriteComplianceResult,
} from '../engine/drawingRules';
import type { CategoryKey, KLayerPlacement } from '../parser/mymeets';

interface DrawingRulesPanelProps {
  category: CategoryKey;
  kPlacement: KLayerPlacement;
  compliance: SpriteComplianceResult;
}

export const DrawingRulesPanel: React.FC<DrawingRulesPanelProps> = ({
  category,
  kPlacement,
  compliance,
}) => {
  const guide = getCategoryGuidelines(category, kPlacement);
  const errorCount = compliance.issues.filter((i) => i.severity === 'error').length;
  const warnCount = compliance.issues.filter((i) => i.severity === 'warning').length;

  return (
    <div className="rules-panel-stack">
      {/* Real-time Compliance Status Card */}
      <section className="palette-zone-card compliance-card">
        <div className="zone-header">
          <span className="zone-title">即時繪圖規範檢查</span>
          <span
            className={`color-budget-pill ${
              errorCount > 0 ? 'warn' : warnCount > 0 ? 'caution' : ''
            }`}
          >
            {compliance.totalColorCount}/{compliance.maxTotalColors} 色
          </span>
        </div>

        <div className="compliance-metrics-row">
          <span>
            角色繪圖色：{compliance.opaqueColorCount} / {compliance.maxOpaqueColors}
          </span>
          <span>透明色：1</span>
          {category === 'B' && (
            <span className="anchor-check-mini">
              系統自動標記：
              <b className={compliance.bodyMarkersVerified ? 'ok' : 'miss'}>
                {compliance.bodyMarkersVerified
                  ? `已鎖定 (${compliance.systemReservedColorSlots} 點)`
                  : '未驗證尺寸'}
              </b>
            </span>
          )}
        </div>

        {compliance.issues.length === 0 ? (
          <div className="compliance-ok-box">
            <CheckCircle2 size={15} />
            <span>
              {compliance.hasOpaquePixels
                ? '目前畫布符合此分類全部即時繪圖規範。'
                : '畫布目前為空白透明狀態，可安心開始繪製。'}
            </span>
          </div>
        ) : (
          <div className="compliance-issue-list">
            {compliance.issues.map((issue) => (
              <div key={issue.id} className={`compliance-issue ${issue.severity}`}>
                <div className="issue-head">
                  {issue.severity === 'error' ? (
                    <ShieldAlert size={15} />
                  ) : (
                    <AlertTriangle size={15} />
                  )}
                  <strong>{issue.title}</strong>
                </div>
                <p className="issue-detail">{issue.detail}</p>
                <p className="issue-suggest">建議：{issue.suggestion}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Per-Category Guidelines Card */}
      <section className="palette-zone-card guide-mini-card">
        <div className="zone-header">
          <span className="zone-title">
            <Info size={13} /> {guide.title}
          </span>
          <span className="zone-sub-tag">{guide.maxColorsText}</span>
        </div>

        <ul className="rules-bullet-list">
          {guide.bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>

        <div className="rules-common-box">
          <div className="rules-common-title">全分類共通提醒</div>
          <ul className="rules-bullet-list">
            {guide.commonNotes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
};
