import React, { useState } from 'react';
import { CheckCircle2, Lock, Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import {
  INHERITABLE_GRAY_HEX_SET,
  INHERITABLE_SWATCHES,
  POSITIONING_SWATCHES,
  isSpecialColorHex,
} from '../constants/specialColors';
import { quantizeHexToBgr565Hex, type CategoryKey } from '../parser/mymeets';

interface PalettePanelProps {
  category: CategoryKey;
  generalPalette: string[];
  activeColor: string;
  isEraserActive: boolean;
  userOpaqueColorsInFrame: number;
  maxUserOpaqueColors: number;
  totalColorsInFrame: number;
  maxTotalColors: number;
  bodyMarkersVerified: boolean;
  onSelectColor: (hex: string) => void;
  onAddGeneralColor: (hex: string) => void;
  onUpdateGeneralColor: (oldHex: string, nextHex: string) => void;
  onDeleteGeneralColor: (hex: string) => void;
}

export const PalettePanel: React.FC<PalettePanelProps> = ({
  category,
  generalPalette,
  activeColor,
  isEraserActive,
  userOpaqueColorsInFrame,
  maxUserOpaqueColors,
  totalColorsInFrame,
  maxTotalColors,
  bodyMarkersVerified,
  onSelectColor,
  onAddGeneralColor,
  onUpdateGeneralColor,
  onDeleteGeneralColor,
}) => {
  const [snapBgr565, setSnapBgr565] = useState(true);
  const [editingSwatchHex, setEditingSwatchHex] = useState<string | null>(null);

  const normalizeHex = (rawHex: string) => {
    const upper = rawHex.toUpperCase();
    return snapBgr565 ? quantizeHexToBgr565Hex(upper) : upper;
  };

  const handlePickerChange = (rawHex: string) => {
    const finalHex = normalizeHex(rawHex);
    if (isSpecialColorHex(finalHex)) {
      // Never allow special marker colors to be added/modified inside general swatches
      onSelectColor(finalHex);
      return;
    }
    if (editingSwatchHex) {
      onUpdateGeneralColor(editingSwatchHex, finalHex);
      setEditingSwatchHex(finalHex);
    }
    onSelectColor(finalHex);
  };

  const overBudget = userOpaqueColorsInFrame > maxUserOpaqueColors;
  const activeUpper = activeColor.toUpperCase();
  const isEditingGeneral = Boolean(
    editingSwatchHex && generalPalette.some((c) => c.toUpperCase() === editingSwatchHex.toUpperCase())
  );

  return (
    <div className="palette-zones-stack">
      {/* Zone 1: Fixed Inheritable Swatches (可遺傳色票) */}
      <section className="palette-zone-card inheritable-zone">
        <div className="zone-header">
          <span className="zone-title">
            <Lock size={12} /> 可遺傳色票
          </span>
          <span className="zone-sub-tag">系統固定</span>
        </div>

        <div className="fixed-swatch-grid">
          {INHERITABLE_SWATCHES.map((sw) => {
            const selected = !isEraserActive && activeUpper === sw.hex;
            const forbiddenInM = category === 'M' && INHERITABLE_GRAY_HEX_SET.has(sw.hex);
            return (
              <button
                key={sw.id}
                type="button"
                className={`fixed-swatch-btn ${selected ? 'selected' : ''} ${
                  forbiddenInM ? 'warn-tint' : ''
                }`}
                onClick={() => {
                  setEditingSwatchHex(null);
                  onSelectColor(sw.hex);
                }}
                title={
                  forbiddenInM
                    ? `${sw.description}（注意：M 類禁用可遺傳灰階）`
                    : sw.description
                }
              >
                <span className="fixed-color-chip" style={{ backgroundColor: sw.hex }} />
                <span className="fixed-swatch-text">
                  <span className="fixed-swatch-name">{sw.name}</span>
                  <span className="fixed-swatch-hex">{sw.hex}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Zone 2: System Auto-Configured B Marker Info (Read-Only — No Manual Painting Needed) */}
      <section className="palette-zone-card marker-zone auto-marker-info">
        <div className="zone-header">
          <span className="zone-title">
            <ShieldCheck size={13} /> 標記格式（系統自動配置）
          </span>
          <span className={`zone-sub-tag ${bodyMarkersVerified ? 'ok-tag' : 'err-tag'}`}>
            {bodyMarkersVerified ? '已鎖定保護' : '非標準尺寸'}
          </span>
        </div>

        <p className="auto-marker-desc">
          B 類左上角 <code>(0~3,0)</code> 保留區與紅／黃／藍定位點由系統自動維護並防誤塗，
          <strong>無須手動點繪</strong>。擦除透明請使用左側橡皮擦。
        </p>

        <div className="readonly-marker-legend">
          {POSITIONING_SWATCHES.map((sw) => (
            <div key={sw.id} className="readonly-marker-pill" title={`${sw.name} ${sw.hex}：${sw.description}`}>
              <span className="marker-mini-dot" style={{ backgroundColor: sw.hex }} />
              <span className="marker-mini-text">
                {sw.name}·{sw.description}
              </span>
            </div>
          ))}
        </div>

        {category === 'B' && bodyMarkersVerified && (
          <div className="auto-marker-status-line">
            <CheckCircle2 size={13} />
            <span>匯出時自動寫入標準定位點與替換色（不計入角色繪圖色）</span>
          </div>
        )}
      </section>

      {/* Zone 3: General Custom Drawing Swatches (一般繪圖色票) */}
      <section className="palette-zone-card general-zone">
        <div className="zone-header">
          <span className="zone-title">一般繪圖色票</span>
          <span
            className={`color-budget-pill ${overBudget ? 'warn' : ''}`}
            title={
              category === 'B'
                ? `B 類角色可繪製 ${maxUserOpaqueColors} 色（加上系統透明與定位標記共 ${totalColorsInFrame}/${maxTotalColors} 色）`
                : `${category} 類上限為 ${maxTotalColors} 色（含透明色）`
            }
          >
            {category === 'B'
              ? `繪圖 ${userOpaqueColorsInFrame}/${maxUserOpaqueColors} 色`
              : `${totalColorsInFrame}/${maxTotalColors} 色`}
          </span>
        </div>

        <div className="active-color-row">
          <label className="color-picker-well" title="選擇或調整自訂顏色">
            <span
              className="color-swatch-large"
              style={{ backgroundColor: activeColor }}
            />
            <input
              type="color"
              value={activeColor}
              onChange={(e) => handlePickerChange(e.target.value)}
              aria-label="選擇自訂顏色"
            />
          </label>

          <div className="active-color-meta">
            <div className="hex-readout">
              {isEraserActive ? '橡皮擦（透明）' : activeUpper}
            </div>
            <label className="rgb565-toggle">
              <input
                type="checkbox"
                checked={snapBgr565}
                onChange={(e) => setSnapBgr565(e.target.checked)}
              />
              <span>BGR565 對齊</span>
            </label>
          </div>

          <button
            type="button"
            className="icon-chip accent"
            disabled={isEraserActive || isSpecialColorHex(activeUpper)}
            onClick={() => onAddGeneralColor(activeUpper)}
            title={
              isSpecialColorHex(activeUpper)
                ? '特殊固定色票與系統標記色不可加入一般色票'
                : '新增至一般繪圖色票'
            }
          >
            <Plus size={15} />
          </button>
        </div>

        {isEditingGeneral && editingSwatchHex && (
          <div className="swatch-edit-bar">
            <span>
              編輯色票 <code>{editingSwatchHex}</code>
            </span>
            <div className="swatch-edit-actions">
              <button
                type="button"
                className="mini-icon-btn danger"
                onClick={() => {
                  onDeleteGeneralColor(editingSwatchHex);
                  setEditingSwatchHex(null);
                }}
                title="刪除此一般色票"
                aria-label="刪除此一般色票"
              >
                <Trash2 size={14} />
              </button>
              <button
                type="button"
                className="mini-pill"
                onClick={() => setEditingSwatchHex(null)}
              >
                完成
              </button>
            </div>
          </div>
        )}

        <div className="swatch-grid general-swatch-grid">
          {generalPalette.map((hex) => {
            const isSelected = !isEraserActive && hex.toUpperCase() === activeUpper;
            const isBeingEdited = editingSwatchHex?.toUpperCase() === hex.toUpperCase();
            return (
              <div key={hex} className="general-swatch-wrap">
                <button
                  type="button"
                  className={`swatch-btn ${isSelected ? 'selected' : ''} ${
                    isBeingEdited ? 'editing' : ''
                  }`}
                  style={{ backgroundColor: hex }}
                  onClick={() => {
                    onSelectColor(hex);
                    setEditingSwatchHex(hex);
                  }}
                  title={`一般色票 ${hex}（點擊選取並可調整或刪除）`}
                  aria-label={`一般色票 ${hex}`}
                />
                {isSelected && (
                  <span className="swatch-edit-dot" title="可於上方調整或刪除">
                    <Pencil size={9} />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
