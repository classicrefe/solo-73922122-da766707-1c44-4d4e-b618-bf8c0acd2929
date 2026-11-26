import type { FilmState, Placement, Reel, ApprovedJoin } from './types';
import { endId } from './types';
import { solve, walkApprovedPrefix } from './solver';

/**
 * 分盘入库的核心规划逻辑。
 *
 * 业务规则：
 * - 整卷核定完（从卷首沿核定接缝闭合到卷尾、每段恰好一次）且能成卷后，
 *   才按卷序给出用盘最少的完整方案；
 * - 每盘只装相邻的完整片段，只能在「允许拆开」的核定接缝处分盘，同一盘只用一次；
 * - 已装登记是既成事实：改接或空盘变动时只重排余片，已用的盘不能再次领用；
 * - 已装段序/朝向对不上现卷卷首、整卷未核定完、余片装不下时，
 *   保留已装登记、撤下余片方案并说明原因。
 */

/** 一只盘的分盘方案：盘 + 片段序列 + 合计长度 */
export interface ReelPlanGroup {
  reel: Reel;
  placements: Placement[];
  /** 本组装片长度合计（厘米） */
  totalLength: number;
}

export interface RemainingPlan {
  ok: boolean;
  /** 余片方案（按卷序，已装部分不在其中） */
  groups: ReelPlanGroup[];
  /** 已装登记覆盖的片段数（余片从卷序第 loadedSegments 段之后开始） */
  loadedSegments: number;
  /** 方案被撤下的原因 */
  reason?: string;
}

/**
 * 求整卷的卷序摆放（从卷首到卷尾）。
 * 仅当整卷核定完且能成卷时成功；否则给出原因。
 */
export function rollOrder(
  state: FilmState,
): { ok: true; placements: Placement[] } | { ok: false; reason: string } {
  if (!state.reelHead || !state.reelTail) {
    return { ok: false, reason: '请先指定整卷的卷首端与卷尾端。' };
  }
  const walk = walkApprovedPrefix(state);
  if (walk.error) return { ok: false, reason: walk.error };
  if (walk.openEnd) {
    return {
      ok: false,
      reason: `整卷未核定完：断口 ${walk.openEnd} 尚未核定接缝。`,
    };
  }
  if (walk.chain.length !== state.segments.length) {
    return { ok: false, reason: '整卷未核定完：仍有胶片段未编入卷链。' };
  }
  // 记号可能在核定后被改动，需再确认整卷能成卷
  const res = solve(state, 1);
  if (!res.solvable) {
    return { ok: false, reason: `整卷不能成卷：${res.reason ?? '条件冲突。'}` };
  }
  return { ok: true, placements: walk.chain };
}

/**
 * 校验已装登记是否与现卷卷首一致（段序与物理朝向逐段比对）。
 */
export function checkLoadedPrefix(
  state: FilmState,
  order: Placement[],
): { ok: true; loadedSegments: number } | { ok: false; reason: string } {
  const flat: Placement[] = [];
  for (const l of state.loaded) flat.push(...l.placements);
  if (flat.length > order.length) {
    return {
      ok: false,
      reason: `已装登记共 ${flat.length} 段，超过现卷总段数 ${order.length}，对不上现卷卷首。`,
    };
  }
  for (let i = 0; i < flat.length; i++) {
    const got = flat[i];
    const want = order[i];
    if (got.segmentId !== want.segmentId || got.reversed !== want.reversed) {
      const dir = (r: boolean) => (r ? '反向' : '正向');
      return {
        ok: false,
        reason:
          `已装段序或朝向对不上现卷卷首：卷序第 ${i + 1} 段登记为 ` +
          `S${got.segmentId}（${dir(got.reversed)}），现卷该位置为 ` +
          `S${want.segmentId}（${dir(want.reversed)}）。`,
      };
    }
  }
  return { ok: true, loadedSegments: flat.length };
}

/** 接缝查找键：两个端 id 排序后拼接（与方向无关） */
function joinKey(a: string, b: string): string {
  return [a, b].sort().join('|');
}

function buildJoinIndex(joins: ApprovedJoin[]): Map<string, ApprovedJoin> {
  const map = new Map<string, ApprovedJoin>();
  for (const j of joins) map.set(joinKey(j.a, j.b), j);
  return map;
}

function popcount(x: number): number {
  let c = 0;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

/**
 * 用「位置 × 已用盘子集」的动态规划求用盘最少的分盘方案。
 * 段数 ≤ 12、空盘 ≤ 8，状态规模可忽略。
 *
 * @param placements 余片（卷序）
 * @param lens       段 id → 长度
 * @param reels      可用空盘
 * @param breakableAfter breakableAfter[i]：余片第 i 段之后是否允许分盘
 * @returns 方案；余片装不下时返回 null
 */
function planGroups(
  placements: Placement[],
  lens: Map<number, number>,
  reels: Reel[],
  breakableAfter: boolean[],
): ReelPlanGroup[] | null {
  const m = placements.length;
  const R = reels.length;
  // dp[pos] = 覆盖余片前 pos 段的所有「已用盘子集」
  const dp: Set<number>[] = Array.from({ length: m + 1 }, () => new Set<number>());
  const parent: Map<
    number,
    { prevPos: number; prevMask: number; reelIdx: number }
  >[] = Array.from({ length: m + 1 }, () => new Map());
  dp[0].add(0);

  for (let pos = 0; pos < m; pos++) {
    for (const mask of dp[pos]) {
      for (let r = 0; r < R; r++) {
        if (mask & (1 << r)) continue; // 同一盘只用一次
        let sum = 0;
        for (let j = pos; j < m; j++) {
          sum += lens.get(placements[j].segmentId) ?? 0;
          if (sum > reels[r].capacity) break; // 只装相邻完整片段，超长即止
          const endPos = j + 1;
          if (endPos < m && !breakableAfter[j]) continue; // 此处不许分盘
          const nm = mask | (1 << r);
          if (!dp[endPos].has(nm)) {
            dp[endPos].add(nm);
            parent[endPos].set(nm, { prevPos: pos, prevMask: mask, reelIdx: r });
          }
        }
      }
    }
  }

  let best: number | null = null;
  for (const mask of dp[m]) {
    if (best === null || popcount(mask) < popcount(best)) best = mask;
  }
  if (best === null) return null;

  // 回溯出一组方案
  const groups: ReelPlanGroup[] = [];
  let pos = m;
  let mask = best;
  while (pos > 0) {
    const p = parent[pos].get(mask)!;
    const slice = placements.slice(p.prevPos, pos);
    groups.unshift({
      reel: reels[p.reelIdx],
      placements: slice,
      totalLength: slice.reduce(
        (s, pl) => s + (lens.get(pl.segmentId) ?? 0),
        0,
      ),
    });
    pos = p.prevPos;
    mask = p.prevMask;
  }
  return groups;
}

/**
 * 汇总分盘入库状态：校验整卷、校验已装登记、重排余片。
 * 任何一步不满足都返回 ok:false 与原因（已装登记始终保留在 state 中）。
 */
export function planRemaining(state: FilmState): RemainingPlan {
  const order = rollOrder(state);
  if (!order.ok) {
    return { ok: false, groups: [], loadedSegments: 0, reason: order.reason };
  }
  const check = checkLoadedPrefix(state, order.placements);
  if (!check.ok) {
    return { ok: false, groups: [], loadedSegments: 0, reason: check.reason };
  }
  const remaining = order.placements.slice(check.loadedSegments);
  if (remaining.length === 0) {
    return { ok: true, groups: [], loadedSegments: check.loadedSegments };
  }

  const lens = new Map<number, number>();
  for (const s of state.segments) lens.set(s.id, s.length);

  // 余片内部的分盘点：相邻两段在现卷中的核定接缝须「允许拆开」
  const joinIdx = buildJoinIndex(state.joins);
  const breakableAfter: boolean[] = [];
  for (let i = 0; i < remaining.length - 1; i++) {
    const gi = check.loadedSegments + i; // 在整卷卷序中的下标
    const down = endId(
      order.placements[gi].segmentId,
      order.placements[gi].downstreamSide,
    );
    const up = endId(
      order.placements[gi + 1].segmentId,
      order.placements[gi + 1].upstreamSide,
    );
    const join = joinIdx.get(joinKey(down, up));
    breakableAfter.push(join?.breakable === true);
  }

  const groups = planGroups(remaining, lens, state.reels, breakableAfter);
  if (!groups) {
    const need = remaining.reduce((s, p) => s + (lens.get(p.segmentId) ?? 0), 0);
    const have = state.reels.reduce((s, r) => s + r.capacity, 0);
    return {
      ok: false,
      groups: [],
      loadedSegments: check.loadedSegments,
      reason:
        `余片装不下：余片共 ${remaining.length} 段 ${need}cm，` +
        `空盘 ${state.reels.length} 只总容量 ${have}cm` +
        `（容量不足，或受可拆开接缝位置限制）。`,
    };
  }
  return { ok: true, groups, loadedSegments: check.loadedSegments };
}
