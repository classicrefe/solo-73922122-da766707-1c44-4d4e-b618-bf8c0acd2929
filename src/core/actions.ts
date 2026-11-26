import type {
  FilmState,
  Segment,
  EndId,
  Side,
  ProjectionMode,
  ApprovedJoin,
  Reel,
} from './types';
import { MAX_REELS, parseEndId } from './types';
import { checkJoin, isSolvable } from './solver';
import { planRemaining } from './reels';
import { makeSegment } from './state';

export interface ApproveResult {
  state: FilmState;
  /** 被拒原因；为空表示核定成功 */
  error?: string;
}

/**
 * 核定一条接缝。
 * 静态规则不过，或新核定使整卷无解 → 拒绝并保留原状态与原接片指引。
 */
export function approveJoin(
  state: FilmState,
  a: EndId,
  b: EndId,
): ApproveResult {
  const check = checkJoin(state, a, b);
  if (!check.ok) return { state, error: check.reason };

  const candidate: ApprovedJoin = { a, b, breakable: false };
  const next: FilmState = { ...state, joins: [...state.joins, candidate] };
  if (!isSolvable(next)) {
    return {
      state,
      error: `冲突：核定 ${a} ↔ ${b} 后，整卷将无法从卷首拼到卷尾。已保留原有核定与接片指引。`,
    };
  }
  return { state: next };
}

export function removeJoin(state: FilmState, index: number): FilmState {
  const joins = state.joins.filter((_, i) => i !== index);
  return { ...state, joins };
}

export function addSegment(state: FilmState): FilmState {
  if (state.segments.length >= 12) return state;
  return { ...state, segments: [...state.segments, makeSegment()] };
}

export function removeSegment(state: FilmState, id: number): FilmState {
  if (state.segments.length <= 2) return state;
  const segments = state.segments.filter((s) => s.id !== id);
  // 连带清理涉及该段的接缝与卷首/卷尾指定
  const joins = state.joins.filter((j) => {
    const x = parseEndId(j.a);
    const y = parseEndId(j.b);
    return x.segmentId !== id && y.segmentId !== id;
  });
  const touches = (e: EndId | null) => e !== null && parseEndId(e).segmentId === id;
  return {
    ...state,
    segments,
    joins,
    reelHead: touches(state.reelHead) ? null : state.reelHead,
    reelTail: touches(state.reelTail) ? null : state.reelTail,
  };
}

export function updateSegment(
  state: FilmState,
  id: number,
  patch: Partial<Segment>,
): FilmState {
  return {
    ...state,
    segments: state.segments.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  };
}

export function setReelEnd(
  state: FilmState,
  which: 'head' | 'tail',
  end: EndId | null,
): FilmState {
  // 卷首/卷尾若已出现在核定接缝里，不允许再指定
  if (end && state.joins.some((j) => j.a === end || j.b === end)) return state;
  if (which === 'head') {
    if (end === state.reelTail) return state;
    return { ...state, reelHead: end };
  }
  if (end === state.reelHead) return state;
  return { ...state, reelTail: end };
}

export function resetJoins(state: FilmState): FilmState {
  return { ...state, joins: [] };
}

/** 标出/取消「该核定接缝允许拆开」（分盘入库的分盘点） */
export function toggleJoinBreakable(state: FilmState, index: number): FilmState {
  const joins = state.joins.map((j, i) =>
    i === index ? { ...j, breakable: !j.breakable } : j,
  );
  return { ...state, joins };
}

/* ---------------- 空盘与已装登记 ---------------- */

/** 生成不与现有空盘、已装盘重复的默认编号，如 R1、R2 */
function nextReelId(state: FilmState): string {
  const used = new Set([
    ...state.reels.map((r) => r.id),
    ...state.loaded.map((l) => l.reelId),
  ]);
  let n = 1;
  while (used.has(`R${n}`)) n++;
  return `R${n}`;
}

export function addReel(state: FilmState): FilmState {
  if (state.reels.length >= MAX_REELS) return state;
  const reel: Reel = { id: nextReelId(state), capacity: 50 };
  return { ...state, reels: [...state.reels, reel] };
}

export function removeReel(state: FilmState, index: number): FilmState {
  return { ...state, reels: state.reels.filter((_, i) => i !== index) };
}

export interface ReelPatchResult {
  state: FilmState;
  /** 被拒原因；为空表示已写入 */
  error?: string;
}

/**
 * 修改空盘。编号须非空且不与其它空盘/已装盘重复（同一盘只用一次）；
 * 容量须为正整数（厘米）。
 */
export function updateReel(
  state: FilmState,
  index: number,
  patch: Partial<Reel>,
): ReelPatchResult {
  const cur = state.reels[index];
  if (!cur) return { state };
  const next: Reel = { ...cur, ...patch };

  if (patch.id !== undefined) {
    const id = patch.id.trim();
    if (!id) return { state, error: '盘编号不能为空。' };
    const dup =
      state.reels.some((r, i) => i !== index && r.id === id) ||
      state.loaded.some((l) => l.reelId === id);
    if (dup) {
      return { state, error: `盘编号「${id}」已存在（或已装用掉），同一盘只用一次。` };
    }
    next.id = id;
  }
  if (patch.capacity !== undefined) {
    const c = patch.capacity;
    if (!Number.isInteger(c) || c <= 0) {
      return { state, error: '盘容量须为正整数（厘米）。' };
    }
  }
  const reels = state.reels.map((r, i) => (i === index ? next : r));
  return { state: { ...state, reels } };
}

/**
 * 按当前余片方案登记「下一盘已装」：
 * 取方案第一组，把该盘从空盘移入已装登记（保存盘号、段序、物理朝向）。
 * 已用的盘随即从空盘列表移除，不能再次领用。
 */
export function registerNextReel(state: FilmState): ApproveResult {
  const plan = planRemaining(state);
  if (!plan.ok) return { state, error: plan.reason };
  if (plan.groups.length === 0) {
    return { state, error: '余片已全部装完，没有可登记的盘。' };
  }
  const g = plan.groups[0];
  const reels = state.reels.filter((r) => r !== g.reel);
  const loaded = [
    ...state.loaded,
    { reelId: g.reel.id, capacity: g.reel.capacity, placements: g.placements },
  ];
  return { state: { ...state, reels, loaded } };
}

export type { EndId, Side, ProjectionMode };
