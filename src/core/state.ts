import type { FilmState, Segment, ProjectionMode, Side, EndId, Reel } from './types';
import { endId } from './types';

let nextId = 1;

export function makeSegment(partial?: Partial<Segment>): Segment {
  const id = partial?.id ?? nextId++;
  return {
    id,
    marksL: partial?.marksL ?? '',
    marksR: partial?.marksR ?? '',
    headSide: partial?.headSide ?? 'L',
    mode: partial?.mode ?? 'both',
    length: partial?.length ?? 30,
  };
}

function defaultReels(): Reel[] {
  return [
    { id: 'R1', capacity: 70 },
    { id: 'R2', capacity: 70 },
    { id: 'R3', capacity: 40 },
  ];
}

/**
 * 预置示例：4 段胶片。
 * 唯一完整拼法为 S1 → S3 → S2 → S4；
 * 其中 1-R 与 2-L 虽有共同记号 A，但直接相接会把 S3 晾在链外，是死路陷阱。
 * 段长 40/30/25/35cm，空盘 70/70/40cm：全部接缝允许拆开时，
 * 用盘最少的方案为 2 盘（S1+S3=65cm、S2+S4=65cm）。
 */
export function defaultState(): FilmState {
  nextId = 1;
  const s1 = makeSegment({ id: 1, marksL: '★', marksR: 'A B', headSide: 'L', mode: 'both', length: 40 });
  const s2 = makeSegment({ id: 2, marksL: 'A X', marksR: 'C', headSide: 'L', mode: 'forward', length: 30 });
  const s3 = makeSegment({ id: 3, marksL: 'B', marksR: 'X Y', headSide: 'L', mode: 'both', length: 25 });
  const s4 = makeSegment({ id: 4, marksL: 'C Y', marksR: '■', headSide: 'L', mode: 'both', length: 35 });
  nextId = 5;
  return {
    segments: [s1, s2, s3, s4],
    reelHead: endId(1, 'L'), // ★ 端
    reelTail: endId(4, 'R'), // ■ 端
    joins: [],
    reels: defaultReels(),
    loaded: [],
  };
}

const STORAGE_KEY = 'film-splice-bench:v1';

/** 正整数校验（长度/容量，厘米） */
function positiveInt(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : fallback;
}

export function loadState(): FilmState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as FilmState;
    if (!Array.isArray(parsed.segments) || parsed.segments.length === 0) {
      return defaultState();
    }
    nextId = parsed.segments.reduce((m, s) => Math.max(m, s.id), 0) + 1;
    return {
      // 兼容旧存档：缺省补长度、可拆标记、空盘与已装登记
      segments: parsed.segments.map((s) => ({
        ...s,
        length: positiveInt(s.length, 30),
      })),
      reelHead: parsed.reelHead ?? null,
      reelTail: parsed.reelTail ?? null,
      joins: Array.isArray(parsed.joins)
        ? parsed.joins.map((j) => ({ ...j, breakable: j.breakable === true }))
        : [],
      reels: Array.isArray(parsed.reels)
        ? parsed.reels
            .filter((r) => r && typeof r.id === 'string' && r.id.trim())
            .map((r) => ({ id: r.id, capacity: positiveInt(r.capacity, 50) }))
        : defaultReels(),
      loaded: Array.isArray(parsed.loaded) ? parsed.loaded : [],
    };
  } catch {
    return defaultState();
  }
}

export function saveState(state: FilmState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式等场景忽略写入失败
  }
}

export function clearStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export type { FilmState, Segment, ProjectionMode, Side, EndId };
