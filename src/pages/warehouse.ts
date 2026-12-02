// 库房页: 尺寸/货物/开门配置 + 库房 3D 视图
import type { WarehouseConfig } from '../types';
import { deleteWarehouse, saveWarehouse, state } from '../store';
import { h, field, numInput, toast, fmtInt } from '../ui/dom';
import { mountPage } from '../router';
import { createRoomViewer, type RoomHandle } from '../ui/roomViewer';

export function renderWarehousePage(main: HTMLElement): void {
  const wrap = h('div');
  const wh = state.warehouses.find((x) => x.id === state.selected.warehouseId) ?? state.warehouses[0];

  if (!wh) {
    mountPage(main, '库房', '', h('div', { class: 'empty' }, '暂无库房配置'));
    return;
  }

  const viewerHost = h('div', { class: 'viewer tall' });
  let room: RoomHandle | null = null;
  let doorTimer: ReturnType<typeof setTimeout> | null = null;

  const volume = wh.length * wh.width * wh.height;
  const stat = h(
    'div',
    { class: 'kpi-row' },
    kpi('占地面积', fmtInt(wh.length * wh.width), 'm²'),
    kpi('库内容积', fmtInt(volume), 'm³'),
    kpi('货物占用', (wh.cargoOccupancy * 100).toFixed(0), '%'),
    kpi('日开门次数', String(wh.doorOpenPerDay), '次/天'),
  );

  const f = makeForm(wh, () => {
    const v = readForm(wh.id, wh.name);
    const vol = v.length * v.width * v.height;
    stat.replaceChildren(
      kpi('占地面积', fmtInt(v.length * v.width), 'm²'),
      kpi('库内容积', fmtInt(vol), 'm³'),
      kpi('货物占用', (v.cargoOccupancy * 100).toFixed(0), '%'),
      kpi('日开门次数', String(v.doorOpenPerDay), '次/天'),
    );
  });

  const selector = h(
    'select',
    {},
    ...state.warehouses.map((w) =>
      h('option', { value: w.id, selected: w.id === wh.id ? true : undefined }, w.name),
    ),
  ) as HTMLSelectElement;
  selector.addEventListener('change', () => {
    state.selected.warehouseId = selector.value;
    renderWarehousePage(main);
  });

  const doorBtn = h('button', { class: 'secondary small' }, '模拟一次开门(5s)');
  doorBtn.addEventListener('click', () => {
    room?.setDoorOpen(true);
    if (doorTimer) clearTimeout(doorTimer);
    doorTimer = setTimeout(() => room?.setDoorOpen(false), 5000);
  });

  const delBtn = h('button', { class: 'danger small' }, '删除该库房');
  delBtn.addEventListener('click', async () => {
    if (state.warehouses.length <= 1) return toast('至少保留一个库房', true);
    await deleteWarehouse(wh.id);
    state.selected.warehouseId = state.warehouses[0]?.id ?? '';
    toast('库房已删除');
    renderWarehousePage(main);
  });

  wrap.append(
    h(
      'div',
      { class: 'flex-between' },
      h('div', { style: 'display:flex;gap:10px;align-items:center' }, h('label', { class: 'muted' }, '选择库房'), selector),
      h('div', { style: 'display:flex;gap:8px' }, doorBtn, delBtn),
    ),
    stat,
    h('div', { class: 'split' }, h('div', { class: 'card' }, h('h2', {}, '库房参数'), f.body, f.actions), h('div', { class: 'card viewer-card' }, h('h2', {}, '三维布局(可旋转/缩放)'), viewerHost)),
  );

  mountPage(main, '库房', '配置建筑尺寸、货物堆放与开门频率, 右侧实时呈现布局与渗风', wrap);

  requestAnimationFrame(() => {
    room = createRoomViewer(viewerHost, wh);
    const onResize = () => room?.resize();
    window.addEventListener('resize', onResize, { once: true });
  });
}

function kpi(label: string, value: string, unit: string): HTMLElement {
  return h('div', { class: 'kpi' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value, h('small', {}, ` ${unit}`)));
}

interface FormBundle {
  body: HTMLElement;
  actions: HTMLElement;
}

function makeForm(wh: WarehouseConfig, onChange: () => void): FormBundle {
  const inputs: Record<string, HTMLInputElement> = {};
  const add = (key: keyof WarehouseConfig, label: string, unit: string, step = 'any') => {
    const val = wh[key];
    const inp = numInput(Number(val), step);
    inp.addEventListener('input', onChange);
    inputs[key] = inp;
    return field(label, inp, unit);
  };

  const nameInp = h('input', { value: wh.name }) as HTMLInputElement;
  const body = h(
    'div',
    {},
    h('div', { class: 'grid-2' }, field('库房名称', nameInp), add('tempSetpoint', '库温设定点', '℃', '0.1')),
    h('h2', { style: 'margin-top:18px' }, '建筑尺寸'),
    h('div', { class: 'grid-3' }, add('length', '长', 'm', '0.5'), add('width', '宽', 'm', '0.5'), add('height', '高', 'm', '0.1')),
    h('h2', { style: 'margin-top:18px' }, '货物堆放'),
    h(
      'div',
      { class: 'grid-3' },
      add('cargoOccupancy', '体积占用率(0-1)', '', '0.05'),
      add('cargoMassKg', '货物总量', 'kg', '1000'),
      add('cargoSpecificHeat', '货物比热', 'kJ/(kg·K)', '0.05'),
    ),
    h('h2', { style: 'margin-top:18px' }, '开门与进货'),
    h(
      'div',
      { class: 'grid-3' },
      add('doorOpenPerDay', '开门频率', '次/天', '1'),
      add('doorDurationMin', '单次开门时长', 'min', '1'),
      add('humidity', '库内相对湿度', '%', '1'),
    ),
    h(
      'div',
      { class: 'grid-3' },
      add('dailyInboundKg', '每日进货量', 'kg/天', '500'),
      add('inboundTemp', '进货温度', '℃', '0.5'),
    ),
  );

  const saveBtn = h('button', {}, '保存配置');
  const resetBtn = h('button', { class: 'secondary' }, '重置');
  const actions = h('div', { class: 'btn-row' }, saveBtn, resetBtn);

  function sync(): void {
    Object.entries(inputs).forEach(([k, inp]) => {
      inp.value = String(wh[k as keyof WarehouseConfig]);
    });
    nameInp.value = wh.name;
  }
  resetBtn.addEventListener('click', () => {
    sync();
    onChange();
  });
  saveBtn.addEventListener('click', async () => {
    const v = readForm(wh.id, nameInp.value, inputs);
    if (!(v.length > 0 && v.width > 0 && v.height > 0)) return toast('尺寸必须为正数', true);
    if (v.cargoOccupancy <= 0 || v.cargoOccupancy >= 1) return toast('占用率需在 0~1 之间', true);
    await saveWarehouse(v);
    toast('库房配置已存入 IndexedDB');
  });

  return { body, actions };
}

function readForm(id: string, name: string, inputs?: Record<string, HTMLInputElement>): WarehouseConfig {
  const base = state.warehouses.find((x) => x.id === id)!;
  const num = (k: keyof WarehouseConfig) => Number(inputs?.[k]?.value ?? base[k]);
  return {
    ...base,
    name: name || base.name,
    length: num('length'),
    width: num('width'),
    height: num('height'),
    tempSetpoint: num('tempSetpoint'),
    humidity: num('humidity'),
    doorOpenPerDay: num('doorOpenPerDay'),
    doorDurationMin: num('doorDurationMin'),
    cargoOccupancy: num('cargoOccupancy'),
    cargoSpecificHeat: num('cargoSpecificHeat'),
    dailyInboundKg: num('dailyInboundKg'),
    inboundTemp: num('inboundTemp'),
    cargoMassKg: num('cargoMassKg'),
  };
}
