// 工况页: 库温/湿度 24h 曲线、开门与进货事件、进货批次
import type { ConditionEvent, InboundBatch, WorkingCondition } from '../types';
import { deleteCondition, saveCondition, state } from '../store';
import { h, field, numInput, toast, clockText } from '../ui/dom';
import { mountPage } from '../router';
import { uid } from '../data/defaults';
import { lineChart, type LineSeries } from '../ui/chart';

export function renderConditionPage(main: HTMLElement): void {
  const wrap = h('div');
  const wc = state.conditions.find((x) => x.id === state.selected.conditionId) ?? state.conditions[0];
  if (!wc) {
    mountPage(main, '工况', '', h('div', { class: 'empty' }, '暂无工况, 系统初始化时已生成一周测试工况'));
    return;
  }
  const pattern = wc.patterns[0];

  // ---------- 曲线 ----------
  const curveCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const drawCurves = () => {
    const hours = Array.from({ length: 24 }, (_, i) => i);
    const temp: LineSeries = { label: '库温 ℃', color: '#fbbf24', data: pattern.tempProfile ?? hours.map(() => wc.baseTempC) };
    requestAnimationFrame(() =>
      lineChart(curveCanvas, [temp], { yLabel: '℃', height: 180, timeAxis: hours.map((x) => x * 60) }),
    );
  };
  const humCanvas = h('canvas', { class: 'chart' }) as HTMLCanvasElement;
  const drawHum = () => {
    const hours = Array.from({ length: 24 }, (_, i) => i);
    requestAnimationFrame(() =>
      lineChart(humCanvas, [{ label: '相对湿度 %', color: '#38bdf8', data: pattern.humidityProfile }], {
        yMin: 70,
        yMax: 100,
        height: 180,
        timeAxis: hours.map((x) => x * 60),
      }),
    );
  };

  // ---------- 基础参数 ----------
  const baseInputs: Record<string, HTMLInputElement> = {};
  const addBase = (key: keyof WorkingCondition, label: string, unit: string) => {
    const inp = numInput(Number(wc[key]));
    baseInputs[key] = inp;
    return field(label, inp, unit);
  };
  const nameInp = h('input', { value: wc.name }) as HTMLInputElement;
  const baseCard = h(
    'div',
    { class: 'card' },
    h('h2', {}, '工况基础参数'),
    h('div', { class: 'grid-3' }, field('工况名称', nameInp), addBase('baseTempC', '基准库温', '℃'), addBase('baseHumidity', '基准相对湿度', '%')),
    h('div', { class: 'grid-3' }, addBase('days', '推演天数', '天')),
  );

  // ---------- 24h 曲线编辑(表格方式, 每行 3 小时) ----------
  const humEditInputs: HTMLInputElement[] = [];
  const tempEditInputs: HTMLInputElement[] = [];
  const curveEditCard = h('div', { class: 'card' }, h('h2', {}, '24 小时温湿度曲线(可逐时编辑)'));
  const rows = h('div');
  for (let block = 0; block < 8; block++) {
    const row = h('div', { class: 'grid-4', style: 'margin-bottom:8px' });
    for (let j = 0; j < 3; j++) {
      const hr = block * 3 + j;
      const hInp = numInput(pattern.humidityProfile[hr], '1');
      humEditInputs[hr] = hInp;
      const tInp = numInput(pattern.tempProfile?.[hr] ?? wc.baseTempC, '0.1');
      tempEditInputs[hr] = tInp;
      row.append(
        h(
          'div',
          { class: 'field' },
          h('label', {}, `${String(hr).padStart(2, '0')}:00  湿度/温度`),
          h('div', { style: 'display:flex;gap:6px' }, hInp, tInp),
        ),
      );
    }
    rows.append(row);
  }
  curveEditCard.append(rows);

  // ---------- 事件表 ----------
  const eventHost = h('div');
  const drawEvents = () => {
    eventHost.replaceChildren();
    const evs = [...pattern.events].sort((a, b) => a.hour - b.hour);
    eventHost.append(
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, '类型'), h('th', { class: 'num' }, '开始时刻'), h('th', { class: 'num' }, '持续(min)'), h('th', { class: 'num' }, '进货量(kg)'), h('th', { class: 'num' }, '进货温度(℃)'), h('th', {}, '操作'))),
        h(
          'tbody',
          {},
          ...evs.map((ev) =>
            h(
              'tr',
              {},
              h('td', {}, ev.type === 'door' ? '🚪 开门' : '📦 进货'),
              h('td', { class: 'num mono' }, `${String(ev.hour).padStart(2, '0')}:00`),
              h('td', { class: 'num mono' }, String(ev.durationMin)),
              h('td', { class: 'num mono' }, ev.massKg ? String(ev.massKg) : '—'),
              h('td', { class: 'num mono' }, ev.tempC != null ? String(ev.tempC) : '—'),
              h('td', {}, (() => {
                const b = h('button', { class: 'danger small' }, '删除');
                b.addEventListener('click', () => {
                  pattern.events.splice(pattern.events.indexOf(ev), 1);
                  drawEvents();
                });
                return b;
              })()),
            ),
          ),
        ),
      ),
    );
    if (pattern.events.length === 0) eventHost.append(h('div', { class: 'empty' }, '暂无事件'));
  };
  drawEvents();

  const evType = h('select', {}, h('option', { value: 'door' }, '开门'), h('option', { value: 'inbound' }, '进货')) as HTMLSelectElement;
  const evHour = numInput(9, '1');
  const evDur = numInput(5, '1');
  const evMass = numInput(5000, '100');
  const evTemp = numInput(-10, '1');
  const addEvBtn = h('button', { class: 'secondary small' }, '添加事件');
  addEvBtn.addEventListener('click', () => {
    const type = evType.value as ConditionEvent['type'];
    const hour = Number(evHour.value);
    if (hour < 0 || hour > 23) return toast('时刻需在 0~23 之间', true);
    pattern.events.push({
      hour,
      type,
      durationMin: Math.max(1, Number(evDur.value)),
      massKg: type === 'inbound' ? Number(evMass.value) : undefined,
      tempC: type === 'inbound' ? Number(evTemp.value) : undefined,
    });
    drawEvents();
    toast('事件已加入日模板');
  });

  // ---------- 进货批次 ----------
  const batchHost = h('div');
  const drawBatches = () => {
    batchHost.replaceChildren();
    batchHost.append(
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, '到货计划'), h('th', { class: 'num' }, '货量(kg)'), h('th', { class: 'num' }, '货温(℃)'), h('th', {}, '备注'), h('th', {}, '操作'))),
        h(
          'tbody',
          {},
          ...wc.inboundBatches.map((b) =>
            h(
              'tr',
              {},
              h('td', { class: 'mono' }, `第${b.day + 1}天 ${String(b.hour).padStart(2, '0')}:00`),
              h('td', { class: 'num mono' }, b.massKg.toLocaleString()),
              h('td', { class: 'num mono' }, String(b.tempC)),
              h('td', {}, b.note ?? '—'),
              h('td', {}, (() => {
                const btn = h('button', { class: 'danger small' }, '删除');
                btn.addEventListener('click', () => {
                  wc.inboundBatches = wc.inboundBatches.filter((x) => x.id !== b.id);
                  drawBatches();
                });
                return btn;
              })()),
            ),
          ),
        ),
      ),
    );
    if (wc.inboundBatches.length === 0) batchHost.append(h('div', { class: 'empty' }, '暂无进货批次'));
  };
  drawBatches();
  const bDay = numInput(1, '1');
  const bHour = numInput(10, '1');
  const bMass = numInput(10000, '500');
  const bTemp = numInput(-10, '1');
  const bNote = h('input', { placeholder: '批次备注' }) as HTMLInputElement;
  const addBatchBtn = h('button', { class: 'secondary small' }, '添加批次');
  addBatchBtn.addEventListener('click', () => {
    const day = Number(bDay.value) - 1;
    if (day < 0 || day >= wc.days) return toast(`到货日需在 1~${wc.days} 之间`, true);
    const batch: InboundBatch = {
      id: uid('ib'),
      day,
      hour: Math.min(23, Math.max(0, Number(bHour.value))),
      massKg: Number(bMass.value),
      tempC: Number(bTemp.value),
      note: bNote.value || undefined,
    };
    wc.inboundBatches.push(batch);
    drawBatches();
    toast('进货批次已录入');
  });

  // ---------- 保存 ----------
  const saveBtn = h('button', {}, '保存工况');
  saveBtn.addEventListener('click', async () => {
    wc.name = nameInp.value || wc.name;
    wc.baseTempC = Number(baseInputs.baseTempC.value);
    wc.baseHumidity = Number(baseInputs.baseHumidity.value);
    wc.days = Math.max(1, Math.round(Number(baseInputs.days.value)));
    pattern.humidityProfile = humEditInputs.map((i) => Math.min(100, Math.max(30, Number(i.value))));
    pattern.tempProfile = tempEditInputs.map((i) => Number(i.value));
    await saveCondition(wc);
    drawCurves();
    drawHum();
    toast('工况已保存到 IndexedDB');
  });
  const delBtn = h('button', { class: 'danger small' }, '删除工况');
  delBtn.addEventListener('click', async () => {
    if (state.conditions.length <= 1) return toast('至少保留一个工况', true);
    await deleteCondition(wc.id);
    state.selected.conditionId = state.conditions[0]?.id ?? '';
    renderConditionPage(main);
  });
  const selector = h(
    'select',
    {},
    ...state.conditions.map((c) => h('option', { value: c.id, selected: c.id === wc.id ? true : undefined }, c.name)),
  ) as HTMLSelectElement;
  selector.addEventListener('change', () => {
    state.selected.conditionId = selector.value;
    renderConditionPage(main);
  });

  wrap.append(
    h('div', { class: 'flex-between' }, h('div', { style: 'display:flex;gap:10px;align-items:center' }, h('label', { class: 'muted' }, '选择工况'), selector), delBtn),
    baseCard,
    h('div', { class: 'split' }, h('div', { class: 'chart-wrap' }, h('h3', {}, '库温 24h 曲线(℃)'), curveCanvas), h('div', { class: 'chart-wrap' }, h('h3', {}, '相对湿度 24h 曲线(%)'), humCanvas)),
    curveEditCard,
    h('div', { class: 'card' }, h('h2', {}, '每日事件模板(开门/进货, 按天重复)'), eventHost, h('div', { class: 'grid-4', style: 'margin-top:12px;align-items:end' }, field('类型', evType), field('开始小时', evHour), field('持续 min', evDur), field('进货量 kg', evMass)), h('div', { class: 'grid-4', style: 'margin-top:10px;align-items:end' }, field('进货温度 ℃', evTemp), addEvBtn)),
    h('div', { class: 'card' }, h('h2', {}, '进货批次(一周计划)'), batchHost, h('div', { class: 'grid-4', style: 'margin-top:12px;align-items:end' }, field('到货日(第几天)', bDay), field('小时', bHour), field('货量 kg', bMass), field('货温 ℃', bTemp)), h('div', { style: 'display:flex;gap:10px;margin-top:10px;align-items:center' }, bNote, addBatchBtn)),
    h('div', { class: 'btn-row' }, saveBtn),
  );
  mountPage(main, '工况', '录入库温、湿度曲线与进货批次; 开门/进货事件按天重复进入推演', wrap);
  drawCurves();
  drawHum();
  void clockText;
}
