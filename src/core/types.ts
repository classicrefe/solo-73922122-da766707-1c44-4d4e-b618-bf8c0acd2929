/** 放映方向：正向、双向、反向 */
export type ProjectionMode = 'forward' | 'both' | 'reverse';

/** 物理端：L = 左端，R = 右端 */
export type Side = 'L' | 'R';

export interface Segment {
  id: number;
  /** 左端候选接缝记号（原始输入文本，展示用） */
  marksL: string;
  /** 右端候选接缝记号（原始输入文本，展示用） */
  marksR: string;
  /** 卷首（片首）所在的物理端 */
  headSide: Side;
  /** 允许的放映方向 */
  mode: ProjectionMode;
  /** 本段长度（厘米，正整数） */
  length: number;
}

/** 已核定接缝：两个不同胶片段上的端 */
export interface ApprovedJoin {
  a: EndId;
  b: EndId;
  /** 分盘入库时是否允许在此接缝处拆开 */
  breakable: boolean;
}

/** 一只空盘（待用的片盘） */
export interface Reel {
  /** 盘编号 */
  id: string;
  /** 容量（厘米，正整数） */
  capacity: number;
}

/** 一条已装登记：盘号 + 段序 + 物理朝向（按卷首到卷尾顺序） */
export interface LoadedReel {
  reelId: string;
  /** 登记时的容量快照（厘米，展示用） */
  capacity: number;
  /** 装到该盘上的片段（含摆放朝向） */
  placements: Placement[];
}

/** 全局状态 */
export interface FilmState {
  segments: Segment[];
  /** 全卷卷首所在端 */
  reelHead: EndId | null;
  /** 全卷卷尾所在端 */
  reelTail: EndId | null;
  joins: ApprovedJoin[];
  /** 空盘（最多 8 只；已装用掉的盘不在其中，不能再次领用） */
  reels: Reel[];
  /** 已装登记（从卷首逐盘） */
  loaded: LoadedReel[];
}

/** 空盘数量上限 */
export const MAX_REELS = 8;

/** 端标识：段序号-物理端，如 "3-L" */
export type EndId = string;

export function endId(segmentId: number, side: Side): EndId {
  return `${segmentId}-${side}`;
}

export function parseEndId(id: EndId): { segmentId: number; side: Side } {
  const [seg, side] = id.split('-');
  return { segmentId: Number(seg), side: side as Side };
}

/** 一段胶片在整卷中的摆放朝向 */
export interface Placement {
  segmentId: number;
  /** true 表示摆放时翻转（胶片的物理端与接片流向相反） */
  reversed: boolean;
  /** 朝向卷首一侧的物理端 */
  upstreamSide: Side;
  /** 朝向卷尾一侧的物理端 */
  downstreamSide: Side;
}

/** 一条完整的拼卷方案 */
export interface Solution {
  placements: Placement[];
}
