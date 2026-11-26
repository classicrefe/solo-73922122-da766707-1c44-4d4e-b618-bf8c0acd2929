import { describe, it, expect } from 'vitest';
import type { FilmState } from '../src/core/types';
import {
  rollOrder,
  planRemaining,
  checkLoadedPrefix,
} from '../src/core/reels';
import {
  approveJoin,
  toggleJoinBreakable,
  registerNextReel,
  addReel,
  removeReel,
  updateReel,
} from '../src/core/actions';
import { defaultState } from '../src/core/state';

/** 走完示例数据的 3 条核定，得到核定完的整卷（卷序 S1→S3→S2→S4，均正向） */
function approvedState(): FilmState {
  let s = defaultState();
  s = approveJoin(s, '1-R', '3-L').state;
  s = approveJoin(s, '3-R', '2-L').state;
  s = approveJoin(s, '2-R', '4-L').state;
  return s;
}

/** 核定完 + 全部接缝标为可拆开 */
function breakableState(): FilmState {
  let s = approvedState();
  for (let i = 0; i < s.joins.length; i++) s = toggleJoinBreakable(s, i);
  return s;
}

describe('整卷卷序', () => {
  it('整卷未核定完时不能分盘并说明原因', () => {
    const plan = planRemaining(defaultState());
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/整卷未核定完/);
  });

  it('核定完后给出卷序摆放（S1→S3→S2→S4，均正向）', () => {
    const order = rollOrder(approvedState());
    expect(order.ok).toBe(true);
    if (order.ok) {
      expect(order.placements.map((p) => p.segmentId)).toEqual([1, 3, 2, 4]);
      expect(order.placements.every((p) => !p.reversed)).toBe(true);
    }
  });
});

describe('用盘最少的分盘方案', () => {
  it('全部接缝可拆：130cm 用 2 只 70cm 盘（S1+S3、S2+S4）', () => {
    const plan = planRemaining(breakableState());
    expect(plan.ok).toBe(true);
    expect(plan.groups).toHaveLength(2);
    expect(plan.groups[0].reel.id).toBe('R1');
    expect(plan.groups[0].placements.map((p) => p.segmentId)).toEqual([1, 3]);
    expect(plan.groups[0].totalLength).toBe(65);
    expect(plan.groups[1].reel.id).toBe('R2');
    expect(plan.groups[1].placements.map((p) => p.segmentId)).toEqual([2, 4]);
  });

  it('没有可拆接缝时每段需独占一盘，盘不够则撤下方案', () => {
    // 核定完但均未标可拆：4 段需 4 盘，只有 3 只空盘
    const plan = planRemaining(approvedState());
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/余片装不下/);
  });

  it('只能在允许拆开的接缝处分盘', () => {
    // 只标第一口（1-R↔3-L）可拆：S1=40 独占一盘后余 90cm 无盘可装
    let s = toggleJoinBreakable(approvedState(), 0);
    const plan = planRemaining(s);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/余片装不下/);

    // 只标中间口（3-R↔2-L）可拆：[S1+S3]=65、[S2+S4]=65，正好 2 盘
    s = toggleJoinBreakable(approvedState(), 1);
    const plan2 = planRemaining(s);
    expect(plan2.ok).toBe(true);
    expect(plan2.groups).toHaveLength(2);
  });

  it('同一盘只用一次：容量够但盘数不够时撤下方案', () => {
    let s = breakableState();
    // 只留一只 70cm 盘：两段组合 65+65 需要两只
    s = { ...s, reels: [{ id: 'R1', capacity: 70 }] };
    const plan = planRemaining(s);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/余片装不下/);
  });
});

describe('逐盘登记已装', () => {
  it('登记后盘号、段序、物理朝向入册，该盘从空盘移除', () => {
    let s = breakableState();
    const r1 = registerNextReel(s);
    expect(r1.error).toBeUndefined();
    s = r1.state;
    expect(s.loaded).toHaveLength(1);
    expect(s.loaded[0].reelId).toBe('R1');
    expect(s.loaded[0].placements.map((p) => p.segmentId)).toEqual([1, 3]);
    expect(s.loaded[0].placements.every((p) => !p.reversed)).toBe(true);
    expect(s.reels.map((r) => r.id)).toEqual(['R2', 'R3']);

    // 余片方案只剩第二盘
    const plan = planRemaining(s);
    expect(plan.ok).toBe(true);
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].reel.id).toBe('R2');

    // 再登记一次后全部装完
    const r2 = registerNextReel(s);
    s = r2.state;
    expect(s.loaded).toHaveLength(2);
    const done = planRemaining(s);
    expect(done.ok).toBe(true);
    expect(done.groups).toHaveLength(0);

    // 无片可装时再登记报错
    expect(registerNextReel(s).error).toMatch(/全部装完/);
  });

  it('装完首盘后调整空盘：只重排余片，已装登记保留', () => {
    let s = breakableState();
    s = registerNextReel(s).state; // R1 已装 S1+S3
    // 撤掉 R2：余片 65cm 只剩 R3=40cm，装不下
    s = removeReel(s, 0);
    const plan = planRemaining(s);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/余片装不下/);
    expect(s.loaded).toHaveLength(1); // 已装登记保留

    // 补一只 65cm 空盘：余片方案恢复
    let t = addReel(s);
    t = updateReel(t, t.reels.length - 1, { capacity: 65 }).state;
    const plan2 = planRemaining(t);
    expect(plan2.ok).toBe(true);
    expect(plan2.groups).toHaveLength(1);
    expect(plan2.groups[0].totalLength).toBe(65);
  });

  it('改接使整卷未核定完：撤下余片方案、保留已装登记', () => {
    let s = breakableState();
    s = registerNextReel(s).state;
    // 撤销最后一条核定接缝
    s = { ...s, joins: s.joins.slice(0, -1) };
    const plan = planRemaining(s);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/整卷未核定完/);
    expect(s.loaded).toHaveLength(1);
  });
});

describe('已装登记与现卷卷首的一致性', () => {
  it('已装段序或朝向对不上现卷卷首时撤下方案并说明', () => {
    let s = breakableState();
    s = registerNextReel(s).state; // 已装 S1(正向)、S3(正向)
    // 把 S3 的卷首所在端改到 R：卷序中 S3 变为反向，与已装登记不符
    s = {
      ...s,
      segments: s.segments.map((x) =>
        x.id === 3 ? { ...x, headSide: 'R' as const } : x,
      ),
    };
    const plan = planRemaining(s);
    expect(plan.ok).toBe(false);
    expect(plan.reason).toMatch(/对不上现卷卷首/);
    expect(s.loaded).toHaveLength(1);
  });

  it('checkLoadedPrefix 逐段比对段序与朝向', () => {
    const s = breakableState();
    const order = rollOrder(s);
    expect(order.ok).toBe(true);
    if (!order.ok) return;
    const bad: FilmState = {
      ...s,
      loaded: [
        {
          reelId: 'R9',
          capacity: 70,
          placements: [{ ...order.placements[0] }, { ...order.placements[1], reversed: true }],
        },
      ],
    };
    const check = checkLoadedPrefix(bad, order.placements);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/S3/);
  });
});

describe('空盘录入校验', () => {
  it('最多 8 只空盘', () => {
    let s = defaultState(); // 预置 3 只
    for (let i = 0; i < 10; i++) s = addReel(s);
    expect(s.reels).toHaveLength(8);
  });

  it('编号不能为空、不得与现有空盘或已装盘重复', () => {
    let s = breakableState();
    s = registerNextReel(s).state; // R1 已装
    expect(updateReel(s, 0, { id: '  ' }).error).toMatch(/不能为空/);
    expect(updateReel(s, 0, { id: 'R3' }).error).toMatch(/已存在/);
    expect(updateReel(s, 0, { id: 'R1' }).error).toMatch(/已存在/); // 已装盘同样不可再领
    expect(updateReel(s, 0, { id: 'R9' }).error).toBeUndefined();
  });

  it('容量须为正整数', () => {
    const s = defaultState();
    expect(updateReel(s, 0, { capacity: 0 }).error).toMatch(/正整数/);
    expect(updateReel(s, 0, { capacity: 12.5 }).error).toMatch(/正整数/);
    expect(updateReel(s, 0, { capacity: 80 }).error).toBeUndefined();
  });
});
