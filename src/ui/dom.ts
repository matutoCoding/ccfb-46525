// 通用 DOM 辅助
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | undefined | Record<string, string>> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (typeof v === 'object') el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

export function toast(message: string, isError = false): void {
  const t = h('div', { class: `toast${isError ? ' err' : ''}` }, message);
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}

export function fmt(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
}

/** 仿真分钟 -> 第N天 HH:MM */
export function clockText(simMin: number): string {
  const day = Math.floor(simMin / 1440) + 1;
  const rem = simMin % 1440;
  const hh = String(Math.floor(rem / 60)).padStart(2, '0');
  const mm = String(rem % 60).padStart(2, '0');
  return `第${day}天 ${hh}:${mm}`;
}

export function download(filename: string, content: string, mime = 'text/csv'): void {
  const blob = new Blob(['﻿' + content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename }) as HTMLAnchorElement;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function field(
  label: string,
  input: HTMLElement,
  unit?: string,
  hint?: string,
): HTMLDivElement {
  const wrap = h('div', { class: 'field' }, h('label', {}, label, unit ? h('span', { class: 'unit' }, ` (${unit})`) : null), input);
  if (hint) wrap.append(h('div', { class: 'hint' }, hint));
  return wrap;
}

export function numInput(value: number, step = 'any'): HTMLInputElement {
  const i = h('input', { type: 'number', step, value: String(value) }) as HTMLInputElement;
  return i;
}
