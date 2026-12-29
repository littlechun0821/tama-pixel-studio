import type { CategoryKey, KLayerPlacement } from '../parser/mymeets';
import type { CategoryWorkspace } from '../types/studio';

export interface CategoryOffset {
  x: number;
  y: number;
}

export type CompositeStateGroup = 'front' | 'side' | 'medium' | 'sleep' | 'custom';

/**
 * Explicit Composite Mapping State replacing the unverified B#i + M#i + A#i + K#i assumption.
 * Each state independently selects sprite indices from B[], M[], A[], K[] (or null if omitted),
 * plus explicit foreground/background placement, layer order, and coordinate offsets.
 */
export interface CompositeMappingState {
  id: string;
  name: string;
  group: CompositeStateGroup;
  /** Independent 0-based indices into B sprites[], M sprites[], A sprites[], K sprites[] */
  indices: Record<CategoryKey, number | null>;
  /** K foreground (in front of B) or background (behind B), initialized from Tbl_K */
  kPlacement: 'background' | 'foreground';
  /** Bottom-to-top compositing order */
  layerOrder: CategoryKey[];
  /** Per-category additive coordinate offset adjustment (pixels) */
  offsets: Record<CategoryKey, CategoryOffset>;
  /** Honest provenance: community layout observation vs user custom mapping */
  source: 'community_observed' | 'user_custom';
  note?: string;
}

export function buildLayerOrderForKPlacement(
  kPlacement: 'background' | 'foreground'
): CategoryKey[] {
  return kPlacement === 'background' ? ['K', 'B', 'A', 'M'] : ['B', 'A', 'M', 'K'];
}

export function createZeroOffsets(): Record<CategoryKey, CategoryOffset> {
  return {
    B: { x: 0, y: 0 },
    M: { x: 0, y: 0 },
    A: { x: 0, y: 0 },
    K: { x: 0, y: 0 },
  };
}

/**
 * Generates curated default Composite Mapping states based on observed Tamagotchi Meets / ON
 * standard sprite-sheet layout (B:14, M:19, A:11, K:7).
 *
 * NOTE: Because the hardware animation state machine lives in the toy firmware ROM (not inside
 * the 12 character TXT files), every state is explicitly marked `community_observed` and can be
 * freely edited by the user.
 */
export function createDefaultCompositeMappings(
  workspaces: Record<CategoryKey, CategoryWorkspace>,
  kPlacementFromTblK: KLayerPlacement = 'background'
): CompositeMappingState[] {
  const effectiveKPlacement: 'background' | 'foreground' =
    kPlacementFromTblK === 'foreground' ? 'foreground' : 'background';
  const defaultOrder = buildLayerOrderForKPlacement(effectiveKPlacement);

  const bLen = workspaces.B.frames.length;
  const mLen = workspaces.M.frames.length;
  const aLen = workspaces.A.frames.length;
  const kLen = workspaces.K.frames.length;

  // For blank/minimal projects (e.g. only 1 sprite per category), do not fabricate nonexistent states
  if (bLen <= 1 && mLen <= 1 && aLen <= 1 && kLen <= 1) {
    return [
      {
        id: 'state_default_0',
        name: '自訂合成狀態 #1',
        group: 'custom',
        indices: {
          B: bLen > 0 ? 0 : null,
          M: mLen > 0 ? 0 : null,
          A: aLen > 0 ? 0 : null,
          K: kLen > 0 ? 0 : null,
        },
        kPlacement: effectiveKPlacement,
        layerOrder: [...defaultOrder],
        offsets: createZeroOffsets(),
        source: 'user_custom',
        note: '可自由指定 B / M / A / K 各自獨立的素材索引',
      },
    ];
  }

  const clampOrNull = (idx: number | null, len: number): number | null => {
    if (idx === null) return null;
    return idx >= 0 && idx < len ? idx : null;
  };

  const presets: Array<{
    id: string;
    name: string;
    group: CompositeStateGroup;
    B: number | null;
    M: number | null;
    A: number | null;
    K: number | null;
    note: string;
  }> = [
    { id: 'state_front_idle', name: '正面待機', group: 'front', B: 0, M: 0, A: 0, K: 0, note: '44×50 正面一般站立' },
    { id: 'state_front_happy', name: '正面開心', group: 'front', B: 1, M: 3, A: 1, K: 1, note: '44×50 開心特效＋音符' },
    { id: 'state_front_blink', name: '正面眨眼', group: 'front', B: 0, M: 1, A: 0, K: 0, note: '44×50 正面閉眼微笑' },
    { id: 'state_front_shy', name: '正面害羞', group: 'front', B: 0, M: 2, A: 0, K: 0, note: '44×50 害羞紅暈眼' },
    { id: 'state_front_sad', name: '正面委屈', group: 'front', B: 2, M: 4, A: 2, K: 0, note: '44×50 委屈＋垂耳頭飾' },
    { id: 'state_front_cry', name: '正面大哭', group: 'front', B: 3, M: 7, A: 3, K: 0, note: '44×50 驚訝／大哭＋豎耳' },
    { id: 'state_side_walk1', name: '側身走路 1', group: 'side', B: 4, M: 11, A: 4, K: 2, note: '44×50 側身動作 1' },
    { id: 'state_side_walk2', name: '側身開心 2', group: 'side', B: 5, M: 13, A: 4, K: 2, note: '44×50 側身 > < 開心' },
    { id: 'state_side_talk', name: '側身互動 3', group: 'side', B: 6, M: 11, A: 5, K: 3, note: '44×50 側身說話／進食' },
    { id: 'state_side_calm', name: '側身閉眼 4', group: 'side', B: 7, M: 12, A: 5, K: 3, note: '44×50 側身微笑閉眼' },
    { id: 'state_profile', name: '正側面特寫', group: 'side', B: 8, M: 14, A: 6, K: 3, note: '44×50 單眼正側面（M[14]＋A[6]）' },
    { id: 'state_med_front1', name: '中尺寸正面 1', group: 'medium', B: 9, M: 15, A: 7, K: 4, note: '30×36 中尺寸正面待機' },
    { id: 'state_med_front2', name: '中尺寸正面 2', group: 'medium', B: 10, M: 16, A: 8, K: 5, note: '30×36 中尺寸正面情緒' },
    { id: 'state_med_side1', name: '中尺寸側身 1', group: 'medium', B: 11, M: 17, A: 9, K: 6, note: '30×36 中尺寸側身 1' },
    { id: 'state_med_side2', name: '中尺寸側身 2', group: 'medium', B: 12, M: 17, A: 9, K: 6, note: '30×36 中尺寸側身 2' },
    { id: 'state_sleep', name: '橫躺睡覺', group: 'sleep', B: 13, M: 18, A: 10, K: null, note: '36×30 睡姿（K 無睡姿素材）' },
  ];

  // Keep only presets where at least B exists (never fabricate out-of-range indices)
  return presets
    .filter((p) => p.B !== null && p.B < bLen)
    .map((p) => ({
      id: p.id,
      name: p.name,
      group: p.group,
      indices: {
        B: clampOrNull(p.B, bLen),
        M: clampOrNull(p.M, mLen),
        A: clampOrNull(p.A, aLen),
        K: clampOrNull(p.K, kLen),
      },
      kPlacement: effectiveKPlacement,
      layerOrder: [...defaultOrder],
      offsets: createZeroOffsets(),
      source: 'community_observed' as const,
      note: p.note,
    }));
}
