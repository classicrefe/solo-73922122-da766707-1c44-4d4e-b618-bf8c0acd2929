import type { FilmState, Placement } from '../core/types';
import { MAX_REELS } from '../core/types';
import { planRemaining } from '../core/reels';
import {
  addReel,
  removeReel,
  updateReel,
  registerNextReel,
} from '../core/actions';
import type { AppCtx } from './types';

/** 片段序列展示：S1(正向) → S3(反向) */
function placementsLabel(placements: Placement[]): string {
  return placements
    .map((p) => `S${p.segmentId}(${p.reversed ? '反向' : '正向'})`)
    .join(' → ');
}

export function renderArchive(
  root: HTMLElement,
  state: FilmState,
  ctx: AppCtx,
): void {
  root.innerHTML = '';
  const panel = document.createElement('section');
  panel.className = 'panel';
  panel.innerHTML = '<h2>④ 分盘入库</h2>';

  const plan = planRemaining(state);

  panel.appendChild(renderStatus(state, plan));
  panel.appendChild(renderLoaded(state));
  panel.appendChild(renderPlan(state, plan, ctx));
  panel.appendChild(renderReels(state, ctx));

  root.appendChild(panel);
}

function renderStatus(
  state: FilmState,
  plan: ReturnType<typeof planRemaining>,
): HTMLElement {
  const div = document.createElement('div');
  div.classList.add('status-line', 'archive-status');
  if (plan.ok) {
    if (plan.groups.length > 0) {
      div.classList.add('ok');
      div.textContent =
        `整卷已核定完且能成卷：余片 ${state.segments.length - plan.loadedSegments} 段，` +
        `用盘最少的方案需 ${plan.groups.length} 只盘。`;
    } else {
      div.classList.add('ok');
      div.textContent = '全部片段已按卷序装完入库。';
    }
  } else {
    div.classList.add(state.loaded.length > 0 ? 'err' : 'warn');
    div.textContent =
      (state.loaded.length > 0
        ? `已保留 ${state.loaded.length} 条已装登记；余片方案已撤下：`
        : '暂不能分盘：') + (plan.reason ?? '');
  }
  return div;
}

function renderLoaded(state: FilmState): HTMLElement {
  const wrap = document.createElement('div');
  const h = document.createElement('h3');
  h.textContent = `已装登记（${state.loaded.length}）`;
  wrap.appendChild(h);

  if (state.loaded.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent = '尚无已装登记。整卷核定完后，按下方方案从卷首逐盘登记。';
    wrap.appendChild(p);
    return wrap;
  }

  state.loaded.forEach((l, i) => {
    const row = document.createElement('div');
    row.className = 'loaded-row';
    const total = l.placements.reduce(
      (s, p) =>
        s + (state.segments.find((x) => x.id === p.segmentId)?.length ?? 0),
      0,
    );
    row.innerHTML =
      `<strong>第 ${i + 1} 盘 · 盘号 ${l.reelId}</strong>` +
      `<span class="via">（容量 ${l.capacity}cm，实装 ${total}cm）</span>` +
      `<div class="via">${placementsLabel(l.placements)}</div>`;
    wrap.appendChild(row);
  });
  return wrap;
}

function renderPlan(
  state: FilmState,
  plan: ReturnType<typeof planRemaining>,
  ctx: AppCtx,
): HTMLElement {
  const wrap = document.createElement('div');
  const h = document.createElement('h3');
  h.textContent = plan.ok
    ? `余片方案（用盘 ${plan.groups.length} 只，按卷序）`
    : '余片方案（已撤下）';
  wrap.appendChild(h);

  if (!plan.ok || plan.groups.length === 0) {
    const p = document.createElement('p');
    p.className = 'empty-hint';
    p.textContent = plan.ok
      ? '余片已全部装完。'
      : '原因见上方状态行；已装登记不受影响。';
    wrap.appendChild(p);
    return wrap;
  }

  plan.groups.forEach((g, i) => {
    const row = document.createElement('div');
    row.className = 'plan-row';
    row.innerHTML =
      `<strong>第 ${state.loaded.length + i + 1} 盘 · 盘号 ${g.reel.id}</strong>` +
      `<span class="via">（${g.totalLength}/${g.reel.capacity}cm）</span>` +
      `<div class="via">${placementsLabel(g.placements)}</div>`;
    wrap.appendChild(row);
  });

  const btn = document.createElement('button');
  btn.className = 'primary';
  btn.id = 'register-next-btn';
  btn.textContent = `登记已装下一盘（盘 ${plan.groups[0].reel.id}）`;
  btn.onclick = () => {
    const res = registerNextReel(state);
    if (res.error) {
      ctx.flashError();
      ctx.notify(res.error);
    }
    ctx.update(res.state);
  };
  wrap.appendChild(btn);
  return wrap;
}

function renderReels(state: FilmState, ctx: AppCtx): HTMLElement {
  const wrap = document.createElement('div');
  const h = document.createElement('h3');
  h.textContent = `空盘（${state.reels.length}/${MAX_REELS}）`;
  wrap.appendChild(h);

  state.reels.forEach((reel, i) => {
    const row = document.createElement('div');
    row.className = 'reel-row';

    const idInput = document.createElement('input');
    idInput.type = 'text';
    idInput.className = 'reel-id';
    idInput.value = reel.id;
    idInput.placeholder = '盘编号';
    idInput.onchange = () => {
      const res = updateReel(state, i, { id: idInput.value });
      if (res.error) ctx.notify(res.error);
      ctx.update(res.state);
    };

    const capInput = document.createElement('input');
    capInput.type = 'number';
    capInput.className = 'reel-cap';
    capInput.min = '1';
    capInput.step = '1';
    capInput.value = String(reel.capacity);
    capInput.title = '容量（厘米，正整数）';
    capInput.onchange = () => {
      const res = updateReel(state, i, { capacity: Number(capInput.value) });
      if (res.error) ctx.notify(res.error);
      ctx.update(res.state);
    };

    const unit = document.createElement('span');
    unit.className = 'via';
    unit.textContent = 'cm';

    const del = document.createElement('button');
    del.className = 'tiny danger';
    del.textContent = '删除';
    del.onclick = () => ctx.update(removeReel(state, i));

    row.append(idInput, capInput, unit, del);
    wrap.appendChild(row);
  });

  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  const add = document.createElement('button');
  add.className = 'tiny primary';
  add.textContent = '＋ 添加空盘';
  add.disabled = state.reels.length >= MAX_REELS;
  add.onclick = () => ctx.update(addReel(state));
  toolbar.appendChild(add);
  wrap.appendChild(toolbar);

  const hint = document.createElement('p');
  hint.className = 'empty-hint';
  hint.style.marginBottom = '0';
  hint.textContent =
    '注：最多 8 只空盘；登记装片后该盘从列表移除，不能再次领用。' +
    '改动空盘或接缝只重排余片，已装登记保留。';
  wrap.appendChild(hint);
  return wrap;
}
