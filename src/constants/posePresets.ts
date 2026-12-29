import type { CategoryKey } from '../parser/mymeets';

/**
 * UI-only default pose names per category & sprite index (0-based).
 * Never written into exported MyMeets TXT/ZIP files and never alters export filenames or ordering.
 */
export const DEFAULT_POSE_NAMES: Record<CategoryKey, readonly string[]> = {
  B: [
    '站立',
    '開心',
    '難過',
    '大哭驚訝',
    '走路 1',
    '走路 2',
    '側身互動',
    '側身微笑',
    '正側面',
    '中尺寸站立',
    '中尺寸表情',
    '中尺寸側身 1',
    '中尺寸側身 2',
    '橫躺睡覺',
  ],
  M: [
    '一般眼',
    '眨眼',
    '害羞紅暈',
    '開心亮眼',
    '難過眼',
    '無奈半眼',
    '微笑瞇眼',
    '驚訝看旁',
    '暈眩圈圈',
    '緊張流汗',
    '發呆直視',
    '側臉一般',
    '側臉眨眼',
    '側臉開心',
    '正側面單眼',
    '中尺寸一般',
    '中尺寸難過',
    '中尺寸側臉',
    '橫躺睡覺',
  ],
  A: [
    '正面站立',
    '正面開心',
    '正面難過',
    '正面驚訝',
    '側身 1',
    '側身 2',
    '正側面',
    '中尺寸正面',
    '中尺寸難過',
    '中尺寸側身',
    '橫躺睡覺',
  ],
  K: [
    '正面站立',
    '正面動態',
    '側身 1',
    '側身 2',
    '中尺寸正面 1',
    '中尺寸正面 2',
    '中尺寸側身',
  ],
};

export function getDefaultPoseName(category: CategoryKey, index: number): string {
  return DEFAULT_POSE_NAMES[category]?.[index] ?? `動作 ${index + 1}`;
}

export function formatFrameNumber(index: number): string {
  return `#${String(index + 1).padStart(2, '0')}`;
}

export function formatFramePoseLabel(
  category: CategoryKey,
  index: number,
  poseName?: string
): string {
  const num = formatFrameNumber(index);
  const label = (poseName ?? getDefaultPoseName(category, index)).trim();
  return label ? `${num}｜${label}` : num;
}
