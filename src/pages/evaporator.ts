// 蒸发器页: 翅片/管排/风机型号配置 + 几何派生量 + 霜厚-风量特性曲线
import type { EvaporatorConfig } from '../types';
import { deleteEvaporator, saveEvaporator, state } from '../store';
import { h, field, numInput, toast, fmt, fmtInt } from '../ui/dom';
import { mountPage } from '../router';
import { createFrostViewer } from '../ui/frostViewer';
import { airflowRatio, coilGeometry } from '../sim/physics';
import { lineChart, type LineSeries } from '../ui/chart';

export function renderEvaporatorPage(main: HTMLElement): void {
  const wrap = h('div');
  const ev = state.evaporators.find((x) => x.id === state.selected.evaporatorId) ?? state.evaporators[0];
  if (!ev) {
    mountPage(main, '蒸发器', '', h('div', { class: 'empty' }, '暂无蒸发器配置'));
    return;
  }

  const viewerHost = h('div', { class: 'viewer' });
  const curveCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;

  const geo = coilGeometry(ev, 80);
  const stats = h(
    'div',
    { class: 'kpi-row' },
    kpi('翅片数', fmtInt(geo.finCount), '片'),
    kpi('总换热面积', fmt(geo.areaM2, 0), 'm²'),
    kpi('翅片自由间隙', fmt(geo.freeGapM * 1000, 2), 'mm'),
    kpi('总额定风量', fmtInt(ev.ratedAirflow * ev.fanCount), 'm³/h'),
  );

  const { body, collect } = makeBody(ev);
  const selector = h(
    'select',
    {},
    ...state.evaporators.map((e) => h('option', { value: e.id, selected: e.id === ev.id ? true : undefined }, e.name)),
  ) as HTMLSelectElement;
  selector.addEventListener('change', () => {
    state.selected.evaporatorId = selector.value;
    renderEvaporatorPage(main);
  });

  const saveBtn = h('button', {}, '保存型号');
  saveBtn.addEventListener('click', async () => {
    const v = collect(ev);
    if (v.finSpacingMm <= v.finThicknessMm) return toast('翅片间距必须大于翅片厚度', true);
    if (v.finSpacingMm > 20) return toast('翅片间距过大, 冷风机通常 4~12mm', true);
    await saveEvaporator(v);
    toast('蒸发器型号已保存');
    renderEvaporatorPage(main);
  });
  const delBtn = h('button', { class: 'danger small' }, '删除');
  delBtn.addEventListener('click', async () => {
    if (state.evaporators.length <= 1) return toast('至少保留一个型号', true);
    await deleteEvaporator(ev.id);
    state.selected.evaporatorId = state.evaporators[0]?.id ?? '';
    renderEvaporatorPage(main);
  });

  wrap.append(
    h('div', { class: 'flex-between' }, h('div', { style: 'display:flex;gap:10px;align-items:center' }, h('label', { class: 'muted' }, '选择型号'), selector), delBtn),
    stats,
    h('div', { class: 'split' }, h('div', { class: 'card' }, h('h2', {}, '结构与风机参数'), body, h('div', { class: 'btn-row' }, saveBtn)), h('div', {}, h('div', { class: 'card' }, h('h2', {}, '蒸发器三维模型(初始无霜状态)'), viewerHost), h('div', { class: 'chart-wrap' }, h('h3', {}, '霜厚 → 堵塞率 → 风量衰减特性(该型号)'), curveCanvas))),
  );
  mountPage(main, '蒸发器', '按型号建立翅片间距、管排与风机; 下方曲线即霜厚-风量耦合关系', wrap);

  drawCurve(ev, curveCanvas);
  requestAnimationFrame(() => {
    const handle = createFrostViewer(viewerHost, ev);
    handle.update(
      {
        simMin: 0, roomTempC: -22, humidity: 90, frostMm: 0, frostMaxMm: 0, frostDensity: 200,
        blockage: 0, airflowRatio: 1, airflowM3h: ev.ratedAirflow, coolingKw: 0, compressorKw: 0,
        fanKw: 0, finTempC: ev.evapTempC, mode: 'cooling', grid: [], totalEnergyKwh: 0, defrostEnergyKwh: 0,
      },
      200,
    );
    window.addEventListener('resize', () => handle.resize(), { once: true });
  });
}

function drawCurve(ev: EvaporatorConfig, canvas: HTMLCanvasElement): void {
  const geo = coilGeometry(ev, 80);
  const pts = 40;
  const blockSeries: number[] = [];
  const airflowSeries: number[] = [];
  for (let i = 0; i <= pts; i++) {
    const delta = (geo.freeGapM * 1000 * 0.46 * i) / pts; // 到 β≈0.92
    const beta = Math.min(0.92, (2 * delta) / (geo.freeGapM * 1000));
    blockSeries.push(beta * 100);
    airflowSeries.push(airflowRatio(beta, ev.coilResistanceK) * 100);
  }
  const series: LineSeries[] = [
    { label: '风量比 %', color: '#38bdf8', data: airflowSeries },
    { label: '堵塞率 %', color: '#f87171', data: blockSeries, dashed: true },
  ];
  requestAnimationFrame(() => lineChart(canvas, series, { yMin: 0, yMax: 100, height: 210 }));
}

function kpi(label: string, value: string, unit: string): HTMLElement {
  return h('div', { class: 'kpi accent' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value, h('small', {}, ` ${unit}`)));
}

function makeBody(ev: EvaporatorConfig): { body: HTMLElement; collect: (base: EvaporatorConfig) => EvaporatorConfig } {
  const inputs: Record<string, HTMLInputElement> = {};
  const add = (key: keyof EvaporatorConfig, label: string, unit: string) => {
    const inp = numInput(Number(ev[key]));
    inputs[key] = inp;
    return field(label, inp, unit);
  };
  const nameInp = h('input', { value: ev.name }) as HTMLInputElement;

  const body = h(
    'div',
    {},
    field('型号名称', nameInp),
    h('h2', { style: 'margin-top:14px' }, '翅片与盘管'),
    h(
      'div',
      { class: 'grid-3' },
      add('finSpacingMm', '翅片间距', 'mm'),
      add('finThicknessMm', '翅片厚度', 'mm'),
      add('tubeDiameterMm', '铜管外径', 'mm'),
    ),
    h(
      'div',
      { class: 'grid-3' },
      add('tubeRows', '管排数', '排'),
      add('tubesPerRow', '每排管数', '根'),
      add('tubePitchMm', '管间距', 'mm'),
    ),
    h(
      'div',
      { class: 'grid-3' },
      add('coilWidthM', '盘管宽', 'm'),
      add('coilHeightM', '盘管高', 'm'),
      add('coilDepthM', '盘管进深', 'm'),
    ),
    h('h2', { style: 'margin-top:14px' }, '风机与制冷'),
    h(
      'div',
      { class: 'grid-3' },
      add('ratedAirflow', '单机额定风量', 'm³/h'),
      add('fanCount', '风机台数', '台'),
      add('fanPowerKw', '单机功率', 'kW'),
    ),
    h(
      'div',
      { class: 'grid-3' },
      add('fanPressurePa', '风机全压', 'Pa'),
      add('evapTempC', '蒸发温度', '℃'),
      add('coilResistanceK', '盘管阻力系数 K', ''),
    ),
    h('div', { class: 'hint' }, 'K 决定霜堵对风量的影响强度: K 越大, 同样堵塞率下风量衰减越剧烈, 典型 0.12~0.25'),
    h('h2', { style: 'margin-top:14px' }, '除霜能力'),
    h(
      'div',
      { class: 'grid-3' },
      add('electricDefrostWm2', '电热功率密度', 'W/m²'),
      add('hotGasPowerKw', '热气等效功率', 'kW'),
      add('waterSprayRate', '冲水流量', 'L/(m²·min)'),
    ),
    h('div', { class: 'grid-3' }, add('waterTempC', '冲水温度', '℃')),
  );

  return {
    body,
    collect: (base) => {
      const num = (k: keyof EvaporatorConfig) => Number(inputs[k].value);
      return {
        ...base,
        name: nameInp.value || base.name,
        finSpacingMm: num('finSpacingMm'),
        finThicknessMm: num('finThicknessMm'),
        tubeRows: num('tubeRows'),
        tubesPerRow: num('tubesPerRow'),
        tubeDiameterMm: num('tubeDiameterMm'),
        tubePitchMm: num('tubePitchMm'),
        coilWidthM: num('coilWidthM'),
        coilHeightM: num('coilHeightM'),
        coilDepthM: num('coilDepthM'),
        ratedAirflow: num('ratedAirflow'),
        fanPressurePa: num('fanPressurePa'),
        fanPowerKw: num('fanPowerKw'),
        fanCount: num('fanCount'),
        evapTempC: num('evapTempC'),
        coilResistanceK: num('coilResistanceK'),
        electricDefrostWm2: num('electricDefrostWm2'),
        hotGasPowerKw: num('hotGasPowerKw'),
        waterSprayRate: num('waterSprayRate'),
        waterTempC: num('waterTempC'),
      };
    },
  };
}
