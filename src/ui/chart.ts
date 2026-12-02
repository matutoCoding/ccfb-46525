// 轻量 Canvas 折线图/柱状图, 自绘无依赖
import { clockText } from './dom';

export interface LineSeries {
  label: string;
  color: string;
  data: number[];
  dashed?: boolean;
  fill?: boolean;
}

export interface LineChartOptions {
  yLabel?: string;
  yMin?: number;
  yMax?: number;
  /** 横轴用仿真分钟, 否则用索引 */
  timeAxis?: number[];
  height?: number;
  marks?: { min: number; color: string; label: string }[];
}

export function lineChart(
  canvas: HTMLCanvasElement,
  series: LineSeries[],
  opts: LineChartOptions = {},
): void {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 600;
  const cssH = opts.height ?? (canvas.clientHeight || 220);
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = 52;
  const padR = 14;
  const padT = 12;
  const padB = 26;
  const plotW = cssW - padL - padR;
  const plotH = cssH - padT - padB;

  const n = Math.max(...series.map((s) => s.data.length));
  if (n < 2) return;
  let lo = opts.yMin;
  let hi = opts.yMax;
  if (lo === undefined || hi === undefined) {
    let autoLo = Infinity;
    let autoHi = -Infinity;
    for (const s of series)
      for (const v of s.data) {
        if (Number.isFinite(v)) {
          autoLo = Math.min(autoLo, v);
          autoHi = Math.max(autoHi, v);
        }
      }
    const span = autoHi - autoLo || 1;
    lo = lo ?? autoLo - span * 0.08;
    hi = hi ?? autoHi + span * 0.08;
  }

  // 网格 + Y 轴刻度
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.fillStyle = '#8aa2b5';
  ctx.font = '11px system-ui';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const y = padT + (plotH * i) / ticks;
    const val = hi - ((hi - lo) * i) / ticks;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.fillText(formatTick(val), padL - 7, y);
  }

  // X 轴时间标签
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xLabels = 5;
  for (let i = 0; i <= xLabels; i++) {
    const idx = Math.floor(((n - 1) * i) / xLabels);
    const x = padL + (plotW * idx) / (n - 1);
    const label = opts.timeAxis ? clockText(opts.timeAxis[idx]).replace('第', 'D').replace('天', '') : String(idx);
    ctx.fillText(label, x, padT + plotH + 7);
  }

  // 水平参考线
  for (const m of opts.marks ?? []) {
    const y = padT + plotH * (1 - (m.min - lo) / (hi - lo));
    if (y < padT || y > padT + plotH) continue;
    ctx.strokeStyle = m.color;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'left';
    ctx.fillStyle = m.color;
    ctx.fillText(m.label, padL + 4, y - 7);
  }

  const xAt = (i: number) => padL + (plotW * i) / (n - 1);
  const yAt = (v: number) => padT + plotH * (1 - (v - lo) / (hi - lo));

  for (const s of series) {
    // 填充
    if (s.fill) {
      ctx.beginPath();
      s.data.forEach((v, i) => {
        const x = xAt(i);
        const y = yAt(v);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.lineTo(xAt(s.data.length - 1), padT + plotH);
      ctx.lineTo(xAt(0), padT + plotH);
      ctx.closePath();
      ctx.fillStyle = hexA(s.color, 0.15);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.8;
    ctx.setLineDash(s.dashed ? [5, 4] : []);
    s.data.forEach((v, i) => {
      const x = xAt(i);
      const y = yAt(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 图例
  ctx.font = '11.5px system-ui';
  ctx.textBaseline = 'middle';
  let lx = padL;
  series.forEach((s) => {
    ctx.fillStyle = s.color;
    ctx.fillRect(lx, 2, 14, 3);
    ctx.fillStyle = '#b8cdda';
    ctx.textAlign = 'left';
    ctx.fillText(s.label, lx + 18, 4);
    lx += ctx.measureText(s.label).width + 34;
  });
}

export interface BarItem {
  label: string;
  value: number;
  color: string;
  sub?: string;
}

export function barChart(canvas: HTMLCanvasElement, items: BarItem[], height = 220): void {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || 600;
  canvas.width = cssW * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, height);
  if (items.length === 0) return;

  const padL = 52;
  const padR = 14;
  const padT = 14;
  const padB = 40;
  const plotW = cssW - padL - padR;
  const plotH = height - padT - padB;
  const maxV = Math.max(...items.map((i) => i.value)) * 1.12 || 1;

  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.fillStyle = '#8aa2b5';
  ctx.font = '11px system-ui';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.fillText(formatTick(maxV * (1 - i / 4)), padL - 7, y);
  }

  const slot = plotW / items.length;
  const bw = Math.min(46, slot * 0.62);
  items.forEach((it, i) => {
    const x = padL + slot * i + (slot - bw) / 2;
    const h = (it.value / maxV) * plotH;
    const y = padT + plotH - h;
    ctx.fillStyle = it.color;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, h, [4, 4, 0, 0]);
    ctx.fill();
    ctx.fillStyle = '#b8cdda';
    ctx.font = '11px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(formatTick(it.value), x + bw / 2, y - 3);
    ctx.fillStyle = '#8aa2b5';
    ctx.textBaseline = 'top';
    const label = it.sub ?? it.label;
    ctx.fillText(label, x + bw / 2, padT + plotH + 6);
  });
}

function formatTick(v: number): string {
  if (Math.abs(v) >= 10000) return `${(v / 1000).toFixed(0)}k`;
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 1) return v.toFixed(1);
  return v.toFixed(2);
}

function hexA(hex: string, alpha: number): string {
  const m = hex.replace('#', '');
  const r = parseInt(m.slice(0, 2), 16);
  const g = parseInt(m.slice(2, 4), 16);
  const b = parseInt(m.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}
