// 能耗页: 一周能耗构成、每日分项、除霜记录与 CSV 导出
import type { SimResult } from '../types';
import { state } from '../store';
import { h, toast, fmt, clockText, download } from '../ui/dom';
import { mountPage } from '../router';
import { barChart, lineChart, type BarItem, type LineSeries } from '../ui/chart';

const TYPE_LABEL: Record<string, string> = { electric: '电热', hotgas: '热气', water: '水冲' };

export function renderEnergyPage(main: HTMLElement): void {
  const wrap = h('div');
  const result = state.latestResult ?? state.results[0];

  if (!result) {
    mountPage(
      main,
      '能耗',
      '',
      h('div', { class: 'empty' }, '尚无仿真结果, 请先到「结霜仿真」页运行一周推演'),
    );
    return;
  }

  // ---------- 总览 KPI ----------
  const defrostPct = (result.defrostEnergyKwh / result.totalEnergyKwh) * 100;
  const kpiRow = h(
    'div',
    { class: 'kpi-row' },
    kpi('一周总能耗', fmt(result.totalEnergyKwh, 0), 'kWh', 'accent'),
    kpi('制冷压缩能耗', fmt(result.coolingEnergyKwh, 0), 'kWh'),
    kpi('风机能耗', fmt(result.fanEnergyKwh, 0), 'kWh'),
    kpi('除霜能耗', fmt(result.defrostEnergyKwh, 0), 'kWh', defrostPct > 25 ? 'danger' : 'warn'),
    kpi('除霜能耗占比', fmt(defrostPct, 1), '%', defrostPct > 25 ? 'danger' : 'ok'),
    kpi('除霜次数', String(result.defrostCount), '次'),
  );

  // ---------- 每日分项能耗 ----------
  const dayCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const days = result.snapshots[result.snapshots.length - 1].simMin / 1440;
  const perDay = aggregateDaily(result);
  const itemsCool: BarItem[] = perDay.map((d, i) => ({ label: `D${i + 1}`, value: d.cooling, color: '#38bdf8', sub: `D${i + 1}` }));
  const itemsFan: BarItem[] = perDay.map((d, i) => ({ label: `D${i + 1}`, value: d.fan, color: '#34d399', sub: `D${i + 1}` }));
  const itemsDef: BarItem[] = perDay.map((d, i) => ({ label: `D${i + 1}`, value: d.defrost, color: '#f87171', sub: `D${i + 1}` }));
  const daySelect = h(
    'select',
    {},
    h('option', { value: 'total' }, '日总能耗'),
    h('option', { value: 'cooling' }, '制冷分项'),
    h('option', { value: 'fan' }, '风机分项'),
    h('option', { value: 'defrost' }, '除霜分项'),
  ) as HTMLSelectElement;
  const drawDay = (which: string) => {
    const map: Record<string, BarItem[]> = { total: sumItems(perDay), cooling: itemsCool, fan: itemsFan, defrost: itemsDef };
    requestAnimationFrame(() => barChart(dayCanvas, map[which], 220));
  };
  daySelect.addEventListener('change', () => drawDay(daySelect.value));

  // ---------- 累计能耗曲线 ----------
  const cumCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const t = result.snapshots.map((s) => s.simMin);
  const cumTotal: LineSeries = { label: '累计总能耗 kWh', color: '#38bdf8', data: result.snapshots.map((s) => s.totalEnergyKwh), fill: true };
  const cumDefrost: LineSeries = { label: '累计除霜能耗 kWh', color: '#f87171', data: result.snapshots.map((s) => s.defrostEnergyKwh) };
  requestAnimationFrame(() => lineChart(cumCanvas, [cumTotal, cumDefrost], { timeAxis: t, height: 220 }));

  // ---------- 除霜记录表 ----------
  const recordTable = h(
    'table',
    {},
    h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, '开始时间'), h('th', {}, '结束时间'), h('th', {}, '方式'), h('th', {}, '触发'), h('th', { class: 'num' }, '起始霜厚(mm)'), h('th', { class: 'num' }, '融水(L)'), h('th', { class: 'num' }, '能耗(kWh)'))),
    h(
      'tbody',
      {},
      ...result.defrosts.map((d, i) =>
        h(
          'tr',
          {},
          h('td', { class: 'num mono' }, String(i + 1)),
          h('td', { class: 'mono' }, clockText(d.startMin)),
          h('td', { class: 'mono' }, clockText(d.endMin)),
          h('td', {}, TYPE_LABEL[d.type] ?? d.type),
          h('td', {}, d.trigger === 'scheduled' ? '定时' : '按需'),
          h('td', { class: 'num mono' }, fmt(d.startFrostMm, 2)),
          h('td', { class: 'num mono' }, fmt(d.meltWaterL, 0)),
          h('td', { class: 'num mono' }, fmt(d.energyKwh, 2)),
        ),
      ),
    ),
  );

  // ---------- 导出 ----------
  const exportEnergy = h('button', {}, '导出一周能耗 CSV');
  exportEnergy.addEventListener('click', () => {
    const rows = [
      ['日期(第N天)', '制冷能耗kWh', '风机能耗kWh', '除霜能耗kWh', '日总能耗kWh', '除霜次数'],
      ...perDay.map((d, i) => [String(i + 1), d.cooling.toFixed(2), d.fan.toFixed(2), d.defrost.toFixed(2), (d.cooling + d.fan + d.defrost).toFixed(2), String(d.count)]),
      [],
      ['一周合计', result.coolingEnergyKwh.toFixed(2), result.fanEnergyKwh.toFixed(2), result.defrostEnergyKwh.toFixed(2), result.totalEnergyKwh.toFixed(2), String(result.defrostCount)],
    ];
    download(`一周能耗_${result.strategyName}_${Date.now()}.csv`, rows.map((r) => r.join(',')).join('\n'));
    toast('能耗 CSV 已导出');
  });
  const exportDefrost = h('button', { class: 'secondary' }, '导出除霜记录 CSV');
  exportDefrost.addEventListener('click', () => {
    const rows = [
      ['序号', '开始(min)', '开始时间', '结束(min)', '结束时间', '除霜方式', '触发方式', '起始霜厚mm', '融水L', '能耗kWh'],
      ...result.defrosts.map((d, i) => [
        String(i + 1),
        String(d.startMin),
        clockText(d.startMin),
        String(d.endMin),
        clockText(d.endMin),
        TYPE_LABEL[d.type] ?? d.type,
        d.trigger === 'scheduled' ? '定时' : '按需',
        d.startFrostMm.toFixed(3),
        d.meltWaterL.toFixed(1),
        d.energyKwh.toFixed(3),
      ]),
    ];
    download(`除霜记录_${result.strategyName}_${Date.now()}.csv`, rows.map((r) => r.join(',')).join('\n'));
    toast('除霜记录 CSV 已导出');
  });

  const meta = h(
    'div',
    { class: 'hint', style: 'margin-bottom:12px' },
    `结果: ${result.warehouseName} / ${result.evaporatorName} / ${result.conditionName} / ${result.strategyName} · 推演 ${result.steps} 步 · 引擎耗时 ${fmt(result.elapsedMs, 0)} ms · 推演天数 ${fmt(days, 0)} 天`,
  );

  wrap.append(
    meta,
    kpiRow,
    h('div', { class: 'chart-wrap' }, h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, h('h3', {}, '每日能耗分项(kWh)'), daySelect), dayCanvas),
    h('div', { class: 'chart-wrap' }, h('h3', {}, '累计能耗曲线'), cumCanvas),
    h('div', { class: 'card' }, h('h2', {}, `除霜记录(共 ${result.defrosts.length} 次)`), result.defrosts.length ? recordTable : h('div', { class: 'empty' }, '本次推演无除霜事件')),
    h('div', { class: 'btn-row' }, exportEnergy, exportDefrost),
  );
  mountPage(main, '能耗', '一周能耗分项、除霜占比与明细记录, 支持 CSV 导出供运维台账使用', wrap);
  drawDay('total');
}

interface DayAgg {
  cooling: number;
  fan: number;
  defrost: number;
  count: number;
}

function aggregateDaily(r: SimResult): DayAgg[] {
  const days = Math.max(1, Math.ceil(r.snapshots[r.snapshots.length - 1].simMin / 1440));
  const out: DayAgg[] = Array.from({ length: days }, () => ({ cooling: 0, fan: 0, defrost: 0, count: 0 }));
  let prevDef = 0;
  // 快照里只有总/除霜累计; 制冷与风机按当步功率×步长拆分到天
  for (const s of r.snapshots) {
    const day = Math.min(days - 1, Math.floor(s.simMin / 1440));
    const stepH = (r.config.stepMin ?? 10) / 60;
    if (s.mode === 'cooling') out[day].cooling += s.compressorKw * stepH;
    out[day].fan += s.fanKw * stepH;
    const defDelta = s.defrostEnergyKwh - prevDef;
    if (defDelta > 0) out[day].defrost += defDelta;
    prevDef = s.defrostEnergyKwh;
  }
  // 用结果级总量校正(快照拆分有模式切换误差)
  const sumCool = out.reduce((a, d) => a + d.cooling, 0);
  const sumFan = out.reduce((a, d) => a + d.fan, 0);
  if (sumCool > 0) {
    const kc = r.coolingEnergyKwh / sumCool;
    out.forEach((d) => (d.cooling *= kc));
  }
  if (sumFan > 0) {
    const kf = r.fanEnergyKwh / sumFan;
    out.forEach((d) => (d.fan *= kf));
  }
  for (const rec of r.defrosts) {
    const day = Math.min(days - 1, Math.floor(rec.startMin / 1440));
    out[day].count += 1;
  }
  return out;
}

function sumItems(perDay: DayAgg[]): BarItem[] {
  return perDay.map((d, i) => ({
    label: `D${i + 1}`,
    value: d.cooling + d.fan + d.defrost,
    color: '#38bdf8',
    sub: `D${i + 1}`,
  }));
}

function kpi(label: string, value: string, unit: string, tone = ''): HTMLElement {
  return h('div', { class: `kpi ${tone}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value, h('small', {}, ` ${unit}`)));
}
