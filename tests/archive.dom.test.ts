// @vitest-environment jsdom
import { describe, it, expect, beforeEach, beforeAll, vi } from 'vitest';
import { defaultState, saveState } from '../src/core/state';

beforeAll(() => {
  // jsdom 不实现 rAF，用宏任务兜底（仅影响 SVG 连线绘制时机）
  if (!globalThis.requestAnimationFrame) {
    globalThis.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number;
  }
});

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  saveState(defaultState());
  document.body.innerHTML = '<div id="app"></div>';
});

async function boot() {
  await import('../src/main.ts'); // 导入即启动；resetModules 保证每次重新执行
  await tick();
  return document;
}

function tick(ms = 0) {
  return new Promise((r) => setTimeout(r, ms));
}

function candidateButtons(doc: Document): HTMLButtonElement[] {
  return [...doc.querySelectorAll('.candidate-row button')] as HTMLButtonElement[];
}

/** 按指引把示例数据的 3 口接缝全部核定（整卷核定完） */
async function approveAll(doc: Document) {
  candidateButtons(doc)[0].click(); // 1-R ↔ 3-L
  await tick();
  candidateButtons(doc)
    .find((b) => b.closest('.candidate-row')!.textContent!.includes('2-L'))!
    .click(); // 3-R ↔ 2-L
  await tick();
  candidateButtons(doc)[0].click(); // 2-R ↔ 4-L
  await tick();
}

/** 把全部已核定接缝标为「可拆开」 */
async function markAllBreakable(doc: Document) {
  for (let i = 0; i < 3; i++) {
    const boxes = [
      ...doc.querySelectorAll('.join-row .breakable-toggle input'),
    ] as HTMLInputElement[];
    boxes[i].click();
    await tick();
  }
}

const archiveStatus = (doc: Document) =>
  doc.querySelector('.archive-status')?.textContent ?? '';

describe('分盘入库 DOM 交互', () => {
  it('整卷核定完并标出可拆接缝后，给出用盘最少的完整方案', async () => {
    const doc = await boot();
    // 初始：整卷未核定完，不能分盘
    expect(archiveStatus(doc)).toContain('暂不能分盘');
    expect(archiveStatus(doc)).toContain('整卷未核定完');

    await approveAll(doc);
    // 核定完但未标可拆：4 段需 4 盘，只有 3 只空盘 → 装不下
    expect(archiveStatus(doc)).toContain('余片装不下');

    await markAllBreakable(doc);
    expect(archiveStatus(doc)).toContain('用盘最少的方案需 2 只盘');
    const rows = [...doc.querySelectorAll('.plan-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('R1');
    expect(rows[0].textContent).toContain('S1(正向) → S3(正向)');
    expect(rows[0].textContent).toContain('65/70cm');
    expect(rows[1].textContent).toContain('R2');
    expect(rows[1].textContent).toContain('S2(正向) → S4(正向)');
  });

  it('装完首盘后调整空盘：只重排余片，已装登记保留', async () => {
    const doc = await boot();
    await approveAll(doc);
    await markAllBreakable(doc);

    // 登记首盘（R1：S1+S3）
    (doc.getElementById('register-next-btn') as HTMLButtonElement).click();
    await tick();
    expect(doc.querySelectorAll('.loaded-row')).toHaveLength(1);
    expect(doc.querySelector('.loaded-row')!.textContent).toContain('R1');
    expect(doc.querySelector('.loaded-row')!.textContent).toContain(
      'S1(正向) → S3(正向)',
    );
    // R1 从空盘移除，不能再次领用
    const reelIds = [...doc.querySelectorAll('.reel-row .reel-id')].map(
      (i) => (i as HTMLInputElement).value,
    );
    expect(reelIds).toEqual(['R2', 'R3']);
    // 余片方案只剩 R2 一盘
    expect(doc.querySelectorAll('.plan-row')).toHaveLength(1);
    expect(doc.querySelector('.plan-row')!.textContent).toContain('R2');

    // 调整空盘：删掉 R2 → 余片 65cm 只剩 R3=40cm，装不下
    const r2row = [...doc.querySelectorAll('.reel-row')].find(
      (r) => (r.querySelector('.reel-id') as HTMLInputElement).value === 'R2',
    )!;
    (r2row.querySelector('button') as HTMLButtonElement).click();
    await tick();
    expect(archiveStatus(doc)).toContain('已保留 1 条已装登记');
    expect(archiveStatus(doc)).toContain('余片装不下');
    expect(doc.querySelectorAll('.plan-row')).toHaveLength(0);
    expect(doc.querySelectorAll('.loaded-row')).toHaveLength(1); // 已装保留

    // 补一只空盘并把容量调到 65cm → 余片方案恢复
    const addBtn = [...doc.querySelectorAll('#archive-col .toolbar button')][0] as HTMLButtonElement;
    addBtn.click();
    await tick();
    const rows = [...doc.querySelectorAll('.reel-row')];
    const newRow = rows[rows.length - 1];
    const cap = newRow.querySelector('.reel-cap') as HTMLInputElement;
    cap.value = '65';
    cap.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(doc.querySelectorAll('.plan-row')).toHaveLength(1);
    expect(doc.querySelector('.plan-row')!.textContent).toContain(
      'S2(正向) → S4(正向)',
    );
    expect(doc.querySelector('.plan-row')!.textContent).toContain('65/65cm');

    // 已装登记与空盘变动均已持久化
    await tick(320);
    const saved = JSON.parse(localStorage.getItem('film-splice-bench:v1')!);
    expect(saved.loaded).toHaveLength(1);
    expect(saved.loaded[0].reelId).toBe('R1');
    expect(saved.reels).toHaveLength(2);
  });

  it('改接使整卷未核定完：撤下余片方案、保留已装登记', async () => {
    const doc = await boot();
    await approveAll(doc);
    await markAllBreakable(doc);
    (doc.getElementById('register-next-btn') as HTMLButtonElement).click();
    await tick();
    expect(doc.querySelectorAll('.loaded-row')).toHaveLength(1);

    // 撤销最后一口接缝（2-R ↔ 4-L）
    const rows = [...doc.querySelectorAll('.join-row')];
    (rows[rows.length - 1].querySelector('button.danger') as HTMLButtonElement).click();
    await tick();
    expect(archiveStatus(doc)).toContain('整卷未核定完');
    expect(archiveStatus(doc)).toContain('已保留 1 条已装登记');
    expect(doc.querySelectorAll('.plan-row')).toHaveLength(0);
    expect(doc.querySelectorAll('.loaded-row')).toHaveLength(1);
  });

  it('已装朝向对不上现卷卷首：撤下余片方案并说明', async () => {
    const doc = await boot();
    await approveAll(doc);
    await markAllBreakable(doc);
    (doc.getElementById('register-next-btn') as HTMLButtonElement).click();
    await tick();

    // 把 S3 的卷首所在端改到右端：卷序中 S3 变为反向，与已装登记（正向）不符
    const card = doc.querySelectorAll('.seg-card')[2];
    const headSel = card.querySelectorAll('select')[0] as HTMLSelectElement;
    headSel.value = 'R';
    headSel.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(archiveStatus(doc)).toContain('对不上现卷卷首');
    expect(archiveStatus(doc)).toContain('S3');
    expect(doc.querySelectorAll('.plan-row')).toHaveLength(0);
    expect(doc.querySelectorAll('.loaded-row')).toHaveLength(1);
  });

  it('空盘录入校验：编号重复、容量非正整数被拒绝', async () => {
    const doc = await boot();
    // 编号重复
    const firstId = doc.querySelector('.reel-row .reel-id') as HTMLInputElement;
    firstId.value = 'R2';
    firstId.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect(doc.querySelector('#toast .status-line.err')?.textContent).toContain(
      '已存在',
    );
    // 容量非正整数
    const firstCap = doc.querySelector('.reel-row .reel-cap') as HTMLInputElement;
    firstCap.value = '0';
    firstCap.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    const toasts = [...doc.querySelectorAll('#toast .status-line.err')].map(
      (t) => t.textContent,
    );
    expect(toasts.some((t) => t!.includes('正整数'))).toBe(true);
    // 最多 8 只
    for (let i = 0; i < 10; i++) {
      const btn = [...doc.querySelectorAll('#archive-col .toolbar button')][0] as HTMLButtonElement;
      if (btn.disabled) break;
      btn.click();
      await tick();
    }
    expect(doc.querySelectorAll('.reel-row')).toHaveLength(8);
    const addBtn = [...doc.querySelectorAll('#archive-col .toolbar button')][0] as HTMLButtonElement;
    expect(addBtn.disabled).toBe(true);
  });
});
