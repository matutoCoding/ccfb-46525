// 结霜仿真页: 选择配置 -> Worker 推演 -> 3D 霜层回放 + 时间轴 + 实时曲线
import type { SimResult, SimSnapshot } from '../types';
import { getSelected, saveResult, state } from '../store';
import { h, toast, fmt, clockText } from '../ui/dom';
import { mountPage } from '../router';
import { runSimulation } from '../simService';
import { createFrostViewer, type ViewerHandle } from '../ui/frostViewer';
import { lineChart, type LineSeries } from '../ui/chart';

let viewer: ViewerHandle | null = null;
let activeResult: SimResult | null = null;
let playTimer: ReturnType<typeof setInterval> | null = null;
let cursor = 0;

export function renderFrostPage(main: HTMLElement): void {
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
  viewer?.dispose();
  viewer = null;

  const sel = getSelected();
  if (!sel.warehouse || !sel.evaporator || !sel.condition || !sel.strategy) {
    mountPage(main, '结霜仿真', '', h('div', { class: 'empty' }, '配置不完整, 请先检查库房/蒸发器/工况/策略'));
    return;
  }

  const wrap = h('div');

  // 配置选择条
  const whSel = selectOf(state.warehouses, sel.warehouse.id, (id) => (state.selected.warehouseId = id));
  const evSel = selectOf(state.evaporators, sel.evaporator.id, (id) => (state.selected.evaporatorId = id));
  const wcSel = selectOf(state.conditions, sel.condition.id, (id) => (state.selected.conditionId = id));
  const stSel = selectOf(state.strategies, sel.strategy.id, (id) => (state.selected.strategyId = id));

  const stepSel = h('select', {}, h('option', { value: '10' }, '步长 10 min(标准)'), h('option', { value: '5' }, '步长 5 min(精细)'), h('option', { value: '20' }, '步长 20 min(快速)')) as HTMLSelectElement;

  const runBtn = h('button', {}, '▶ 启动一周推演');
  const progressBar = h('span') as HTMLElement;
  const progressWrap = h('div', { class: 'bar block', style: 'width:200px' }, progressBar);
  progressBar.style.width = '0%';
  const progressText = h('span', { class: 'muted mono' }, '未运行');

  // KPI
  const kFrost = kpi('平均霜厚', '—', 'mm', 'accent');
  const kBlock = kpi('风道堵塞率', '—', '%', 'warn');
  const kAir = kpi('风量比', '—', '%', 'ok');
  const kFlow = kpi('当前风量', '—', 'm³/h');
  const kTemp = kpi('库温', '—', '℃');
  const kMode = kpi('运行模式', '—', '');
  const kpiRow = h('div', { class: 'kpi-row' }, kFrost, kBlock, kAir, kFlow, kTemp, kMode);

  // 3D
  const viewerHost = h('div', { class: 'viewer tall' });
  const hud = h(
    'div',
    { class: 'viewer-hud' },
    h('div', {}, '翅片表面: ', h('b', { id: 'hud-fin' }, '—')),
    h('div', {}, '霜层密度: ', h('b', { id: 'hud-rho' }, '—')),
    h('div', {}, '最大霜厚: ', h('b', { id: 'hud-max' }, '—')),
  );
  const legend = h('div', { class: 'viewer-legend' }, '霜层颜色: 低密度(白) → 高密度冰(蓝、半透明)', h('div', { class: 'legend-gradient' }));
  viewerHost.append(hud, legend);

  // 时间轴
  const slider = h('input', { type: 'range', min: '0', max: '0', value: '0' }) as HTMLInputElement;
  const clock = h('span', { class: 'clock' }, '—');
  const playBtn = h('button', { class: 'secondary small' }, '▶ 播放');
  playBtn.disabled = true;
  const timeline = h('div', { class: 'timeline' }, playBtn, slider, clock);

  // 图表
  const frostCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const airCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;

  wrap.append(
    h(
      'div',
      { class: 'card' },
      h('h2', {}, '仿真配置(数据来自前四个页面, 存于 IndexedDB)'),
      h('div', { class: 'grid-4' }, labelSelect('库房', whSel), labelSelect('蒸发器', evSel), labelSelect('工况', wcSel), labelSelect('除霜策略', stSel)),
      h('div', { style: 'display:flex;gap:14px;align-items:center;margin-top:14px;flex-wrap:wrap' }, runBtn, stepSel, progressWrap, progressText),
    ),
    kpiRow,
    h('div', { class: 'card', style: 'padding:10px' }, viewerHost),
    timeline,
    h('div', { class: 'split' }, h('div', { class: 'chart-wrap' }, h('h3', {}, '霜厚(mm) 与堵塞率(%)随时间'), frostCanvas), h('div', { class: 'chart-wrap' }, h('h3', {}, '风量比(%) 与库温(℃)随时间'), airCanvas)),
  );
  mountPage(main, '结霜仿真', '计算在 Web Worker 中执行, 一周(1008 步)通常数十毫秒; 结束后拖动时间轴回放霜层演化', wrap);

  requestAnimationFrame(() => {
    if (sel.evaporator) {
      viewer = createFrostViewer(viewerHost, sel.evaporator);
      window.addEventListener('resize', () => viewer?.resize(), { once: true });
    }
  });

  slider.addEventListener('input', () => {
    cursor = Number(slider.value);
    showCursor();
  });
  playBtn.addEventListener('click', () => {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      playBtn.textContent = '▶ 播放';
      return;
    }
    if (!activeResult) return;
    if (cursor >= activeResult.snapshots.length - 1) cursor = 0;
    playBtn.textContent = '⏸ 暂停';
    playTimer = setInterval(() => {
      cursor = Math.min(activeResult!.snapshots.length - 1, cursor + 1);
      slider.value = String(cursor);
      showCursor();
      if (cursor >= activeResult!.snapshots.length - 1 && playTimer) {
        clearInterval(playTimer);
        playTimer = null;
        playBtn.textContent = '▶ 播放';
      }
    }, 120);
  });

  runBtn.addEventListener('click', async () => {
    const s = getSelected();
    if (!s.warehouse || !s.evaporator || !s.condition || !s.strategy) return;
    runBtn.disabled = true;
    runBtn.textContent = '推演中…';
    const t0 = performance.now();
    try {
      const result = await runSimulation({
        warehouse: s.warehouse,
        evaporator: s.evaporator,
        condition: s.condition,
        strategy: s.strategy,
        stepMin: Number(stepSel.value),
        gridEvery: 6,
        onProgress: (pct, snap) => {
          progressBar.style.width = `${pct}%`;
          progressText.textContent = `${pct}% · 当前霜厚 ${fmt(snap.frostMm, 2)} mm`;
        },
      });
      activeResult = result;
      await saveResult(result);
      const wall = performance.now() - t0;
      progressText.textContent = `完成: ${result.steps} 步, 引擎耗时 ${fmt(result.elapsedMs, 0)} ms, 墙钟 ${fmt(wall, 0)} ms`;
      slider.max = String(result.snapshots.length - 1);
      slider.value = '0';
      cursor = 0;
      playBtn.disabled = false;
      drawCharts(result);
      showCursor();
      toast(`推演完成, 除霜 ${result.defrostCount} 次, 总能耗 ${fmt(result.totalEnergyKwh, 0)} kWh`);
    } catch (err) {
      toast(err instanceof Error ? err.message : '仿真失败', true);
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = '▶ 启动一周推演';
    }
  });

  function showCursor(): void {
    if (!activeResult) return;
    const snap = activeResult.snapshots[Math.min(cursor, activeResult.snapshots.length - 1)];
    applySnapshot(snap);
  }

  function applySnapshot(snap: SimSnapshot): void {
    clock.textContent = clockText(snap.simMin);
    setKpi(kFrost, fmt(snap.frostMm, 2), 'mm');
    setKpi(kBlock, fmt(snap.blockage * 100, 1), '%', snap.blockage > 0.6 ? 'danger' : snap.blockage > 0.35 ? 'warn' : 'ok');
    setKpi(kAir, fmt(snap.airflowRatio * 100, 1), '%', snap.airflowRatio < 0.6 ? 'danger' : 'accent');
    setKpi(kFlow, fmt(snap.airflowM3h, 0), 'm³/h');
    setKpi(kTemp, fmt(snap.roomTempC, 1), '℃');
    const modeText = snap.mode === 'cooling' ? '制冷' : snap.mode === 'defrost' ? '除霜中' : '滴水恢复';
    setKpi(kMode, modeText, '');
    kMode.querySelector('.value')!.className = `value ${snap.mode === 'defrost' ? 'danger' : snap.mode === 'drain' ? 'warn' : 'ok'}`;
    const fin = viewerHost.querySelector('#hud-fin')!;
    fin.textContent = `${fmt(snap.finTempC, 1)} ℃`;
    viewerHost.querySelector('#hud-rho')!.textContent = `${fmt(snap.frostDensity, 0)} kg/m³`;
    viewerHost.querySelector('#hud-max')!.textContent = `${fmt(snap.frostMaxMm, 2)} mm`;
    // 网格稀疏: 缺网格的快照用最近一个含网格的
    let gridSnap = snap;
    if (snap.grid.length === 0 && activeResult) {
      for (let i = cursor; i >= 0; i--) {
        if (activeResult.snapshots[i].grid.length) {
          gridSnap = activeResult.snapshots[i];
          break;
        }
      }
    }
    viewer?.update(gridSnap, snap.frostDensity);
    viewer?.setDefrostMode(snap.mode, getSelected().strategy?.type);
  }

  function drawCharts(result: SimResult): void {
    const t = result.snapshots.map((s) => s.simMin);
    const frost: LineSeries = { label: '平均霜厚 mm', color: '#bfe8ff', data: result.snapshots.map((s) => s.frostMm), fill: true };
    const block: LineSeries = { label: '堵塞率 %', color: '#f87171', data: result.snapshots.map((s) => s.blockage * 100), dashed: true };
    requestAnimationFrame(() => lineChart(frostCanvas, [frost, block], { timeAxis: t, height: 220 }));
    const air: LineSeries = { label: '风量比 %', color: '#38bdf8', data: result.snapshots.map((s) => s.airflowRatio * 100), fill: true };
    const temp: LineSeries = { label: '库温 ℃', color: '#fbbf24', data: result.snapshots.map((s) => s.roomTempC), dashed: true };
    requestAnimationFrame(() =>
      lineChart(airCanvas, [air, temp], {
        timeAxis: t,
        height: 220,
        marks: [{ min: getSelected().strategy?.airflowTrigger ? getSelected().strategy!.airflowTrigger * 100 : 70, color: '#f87171', label: '按需触发线' }],
      }),
    );
  }
}

function selectOf<T extends { id: string; name: string }>(items: T[], selectedId: string, onPick: (id: string) => void): HTMLSelectElement {
  const sel = h(
    'select',
    {},
    ...items.map((x) => h('option', { value: x.id, selected: x.id === selectedId ? true : undefined }, x.name)),
  ) as HTMLSelectElement;
  sel.addEventListener('change', () => onPick(sel.value));
  return sel;
}

function labelSelect(label: string, sel: HTMLElement): HTMLElement {
  return h('div', { class: 'field' }, h('label', {}, label), sel);
}

function kpi(label: string, value: string, unit: string, tone = ''): HTMLElement {
  return h(
    'div',
    { class: `kpi ${tone}` },
    h('div', { class: 'label' }, label),
    h('div', { class: 'value' }, value, h('small', {}, unit ? ` ${unit}` : '')),
  );
}

function setKpi(el: HTMLElement, value: string, unit: string, tone?: string): void {
  const v = el.querySelector('.value')!;
  v.replaceChildren(document.createTextNode(value), h('small', {}, unit ? ` ${unit}` : ''));
  if (tone) el.className = `kpi ${tone}`;
}
