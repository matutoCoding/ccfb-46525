// 除霜策略页: 三种除霜方式参数 + 定时 vs 按需对比推演
import type { DefrostStrategy, DefrostType, SimResult } from '../types';
import { deleteStrategy, getSelected, saveStrategy, state } from '../store';
import { h, field, numInput, toast, fmt, clockText } from '../ui/dom';
import { mountPage } from '../router';
import { runSimulation } from '../simService';
import { barChart, lineChart, type BarItem, type LineSeries } from '../ui/chart';

const TYPE_LABEL: Record<DefrostType, string> = {
  electric: '电热除霜',
  hotgas: '热气除霜',
  water: '水冲除霜',
};
const TYPE_DESC: Record<DefrostType, string> = {
  electric: '电加热管直接加热翅片, 装机简单但能耗高, 除霜时库温波动大',
  hotgas: '压缩机高温排气通入盘管, 融霜快、能效好, 需四通阀与管路改造',
  water: '温水喷淋融化霜层, 速度快且省电, 但需排水与水处理, 残水重冻风险',
};

export function renderStrategyPage(main: HTMLElement): void {
  const wrap = h('div');
  const sel = getSelected();

  // 策略列表卡片
  const listHost = h('div');
  const drawList = () => {
    listHost.replaceChildren(
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, '策略名称'), h('th', {}, '方式'), h('th', {}, '触发逻辑'), h('th', { class: 'num' }, '参数'), h('th', {}, '操作'))),
        h(
          'tbody',
          {},
          ...state.strategies.map((s) =>
            h(
              'tr',
              { style: s.id === state.selected.strategyId ? 'background:rgba(56,189,248,0.08)' : '' },
              h('td', {}, s.name),
              h('td', {}, TYPE_LABEL[s.type]),
              h('td', {}, s.kind === 'scheduled' ? `定时每 ${s.intervalHours}h` : `按需: 风量≤${(s.airflowTrigger * 100).toFixed(0)}%`),
              h('td', { class: 'num' }, `滴水 ${s.drainMin}min`),
              h(
                'td',
                {},
                (() => {
                  const use = h('button', { class: 'secondary small', style: 'margin-right:6px' }, '选用');
                  use.addEventListener('click', () => {
                    state.selected.strategyId = s.id;
                    drawList();
                    drawEditor(s);
                  });
                  const del = h('button', { class: 'danger small' }, '删除');
                  del.addEventListener('click', async () => {
                    if (state.strategies.length <= 1) return toast('至少保留一个策略', true);
                    await deleteStrategy(s.id);
                    if (state.selected.strategyId === s.id) state.selected.strategyId = state.strategies[0].id;
                    drawList();
                    drawEditor(state.strategies[0]);
                  });
                  return h('div', { style: 'display:flex' }, use, del);
                })(),
              ),
            ),
          ),
        ),
      ),
    );
  };

  // 编辑器
  const editorHost = h('div');
  const drawEditor = (s: DefrostStrategy) => {
    const nameInp = h('input', { value: s.name }) as HTMLInputElement;
    const kindSel = h('select', {}, h('option', { value: 'scheduled', selected: s.kind === 'scheduled' ? true : undefined }, '定时除霜'), h('option', { value: 'onDemand', selected: s.kind === 'onDemand' ? true : undefined }, '按需除霜')) as HTMLSelectElement;
    const typeSel = h('select', {}, ...(Object.keys(TYPE_LABEL) as DefrostType[]).map((t) => h('option', { value: t, selected: t === s.type ? true : undefined }, TYPE_LABEL[t]))) as HTMLSelectElement;
    const intervalInp = numInput(s.intervalHours, '1');
    const triggerInp = numInput(s.airflowTrigger, '0.05');
    const drainInp = numInput(s.drainMin, '1');
    const desc = h('div', { class: 'hint' }, TYPE_DESC[s.type]);
    typeSel.addEventListener('change', () => (desc.textContent = TYPE_DESC[typeSel.value as DefrostType]));

    const save = h('button', {}, '保存策略');
    save.addEventListener('click', async () => {
      const next: DefrostStrategy = {
        ...s,
        name: nameInp.value || s.name,
        kind: kindSel.value as DefrostStrategy['kind'],
        type: typeSel.value as DefrostType,
        intervalHours: Math.max(1, Number(intervalInp.value)),
        airflowTrigger: Math.min(0.95, Math.max(0.3, Number(triggerInp.value))),
        drainMin: Math.max(1, Number(drainInp.value)),
      };
      await saveStrategy(next);
      state.selected.strategyId = next.id;
      toast('策略已保存');
      drawList();
      drawEditor(next);
    });
    const copy = h('button', { class: 'secondary' }, '复制为新策略');
    copy.addEventListener('click', async () => {
      const next: DefrostStrategy = {
        ...s,
        id: `ds_${Date.now().toString(36)}`,
        name: `${s.name}(副本)`,
      };
      await saveStrategy(next);
      state.selected.strategyId = next.id;
      drawList();
      drawEditor(next);
    });

    editorHost.replaceChildren(
      h('div', { class: 'grid-2' }, field('策略名称', nameInp), field('触发方式', kindSel)),
      h('div', { class: 'grid-3', style: 'margin-top:12px' }, field('除霜方式', typeSel), field('定时间隔(h)', intervalInp), field('按需风量阈值(0-1)', triggerInp)),
      h('div', { class: 'grid-3', style: 'margin-top:12px' }, field('滴水恢复时间(min)', drainInp)),
      desc,
      h('div', { class: 'btn-row' }, save, copy),
    );
  };
  drawList();
  drawEditor(state.strategies.find((x) => x.id === state.selected.strategyId) ?? state.strategies[0]);

  // 对比区
  const compareBtn = h('button', {}, '运行定时 vs 按需对比(相同库房/蒸发器/工况)');
  const compareStatus = h('span', { class: 'muted' }, '');
  const cmpBar = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const cmpLine = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const recordHost = h('div');

  compareBtn.addEventListener('click', async () => {
    if (!sel.warehouse || !sel.evaporator || !sel.condition) return toast('基础配置不完整', true);
    compareBtn.disabled = true;
    compareStatus.textContent = '推演中…';
    try {
      const sched = state.strategies.find((x) => x.kind === 'scheduled')!;
      const demand = state.strategies.find((x) => x.kind === 'onDemand')!;
      const [r1, r2] = await Promise.all([
        runSimulation({ warehouse: sel.warehouse, evaporator: sel.evaporator, condition: sel.condition, strategy: sched, stepMin: 10 }),
        runSimulation({ warehouse: sel.warehouse, evaporator: sel.evaporator, condition: sel.condition, strategy: demand, stepMin: 10 }),
      ]);
      renderCompare(r1, r2);
      compareStatus.textContent = '对比完成';
    } catch (err) {
      compareStatus.textContent = '';
      toast(err instanceof Error ? err.message : '对比失败', true);
    } finally {
      compareBtn.disabled = false;
    }
  });

  function renderCompare(rSched: SimResult, rDemand: SimResult): void {
    const items: BarItem[] = [
      { label: '定时-总能耗', value: rSched.totalEnergyKwh, color: '#f87171', sub: 'kWh' },
      { label: '按需-总能耗', value: rDemand.totalEnergyKwh, color: '#34d399', sub: 'kWh' },
      { label: '定时-除霜能耗', value: rSched.defrostEnergyKwh, color: '#fbbf24', sub: 'kWh' },
      { label: '按需-除霜能耗', value: rDemand.defrostEnergyKwh, color: '#38bdf8', sub: 'kWh' },
    ];
    requestAnimationFrame(() => barChart(cmpBar, items, 220));

    const t = rDemand.snapshots.map((s) => s.simMin);
    const series: LineSeries[] = [
      { label: `定时风量比%(${rSched.strategyName})`, color: '#f87171', data: rSched.snapshots.map((s) => s.airflowRatio * 100), dashed: true },
      { label: '按需风量比%', color: '#34d399', data: rDemand.snapshots.map((s) => s.airflowRatio * 100) },
    ];
    requestAnimationFrame(() => lineChart(cmpLine, series, { timeAxis: t, yMin: 0, yMax: 105, height: 220 }));

    const saving = rSched.totalEnergyKwh - rDemand.totalEnergyKwh;
    recordHost.replaceChildren(
      h(
        'div',
        { class: 'kpi-row', style: 'margin-top:14px' },
        miniKpi('定时除霜次数', String(rSched.defrostCount), '次'),
        miniKpi('按需除霜次数', String(rDemand.defrostCount), '次'),
        miniKpi('定时平均风量', fmt((rSched.snapshots.reduce((a, s) => a + s.airflowRatio, 0) / rSched.snapshots.length) * 100, 1), '%'),
        miniKpi('按需平均风量', fmt((rDemand.snapshots.reduce((a, s) => a + s.airflowRatio, 0) / rDemand.snapshots.length) * 100, 1), '%'),
        miniKpi('按需相对节能', fmt(saving, 0), 'kWh', saving > 0 ? 'ok' : 'danger'),
      ),
      h('div', { class: 'hint' }, `按需策略在风量衰减到阈值时才除霜, 减少"霜没化完/白化"浪费; 节能 ${((saving / rSched.totalEnergyKwh) * 100).toFixed(1)}%`),
      h('h2', { style: 'margin-top:16px' }, '按需策略除霜记录'),
      renderRecords(rDemand),
    );
  }

  function renderRecords(r: SimResult): HTMLElement {
    return h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, '开始'), h('th', {}, '结束'), h('th', {}, '方式'), h('th', {}, '触发'), h('th', { class: 'num' }, '起始霜厚 mm'), h('th', { class: 'num' }, '融水 L'), h('th', { class: 'num' }, '能耗 kWh'))),
      h(
        'tbody',
        {},
        ...r.defrosts.map((d) =>
          h(
            'tr',
            {},
            h('td', { class: 'mono' }, clockText(d.startMin)),
            h('td', { class: 'mono' }, clockText(d.endMin)),
            h('td', {}, TYPE_LABEL[d.type]),
            h('td', {}, d.trigger === 'scheduled' ? '定时' : '按需'),
            h('td', { class: 'num mono' }, fmt(d.startFrostMm, 2)),
            h('td', { class: 'num mono' }, fmt(d.meltWaterL, 0)),
            h('td', { class: 'num mono' }, fmt(d.energyKwh, 2)),
          ),
        ),
      ),
    );
  }

  wrap.append(
    h('div', { class: 'card' }, h('h2', {}, '策略库'), listHost),
    h('div', { class: 'card' }, h('h2', {}, '策略编辑(电热/热气/水冲)'), editorHost),
    h('div', { class: 'card' }, h('h2', {}, '定时 vs 按需 对比'), h('div', { style: 'display:flex;gap:12px;align-items:center;margin-bottom:12px' }, compareBtn, compareStatus), h('div', { class: 'chart-wrap' }, h('h3', {}, '周能耗对比(kWh)'), cmpBar), h('div', { class: 'chart-wrap' }, h('h3', {}, '两种策略下风量比随时间变化'), cmpLine), recordHost),
  );
  mountPage(main, '除霜策略', '配置电热/热气/水冲三种除霜过程与定时/按需触发逻辑, 并做同工况对比推演', wrap);
}

function miniKpi(label: string, value: string, unit: string, tone = ''): HTMLElement {
  return h('div', { class: `kpi ${tone}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value, h('small', {}, ` ${unit}`)));
}
