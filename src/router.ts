// 极简 hash 路由
import { h, clear } from './ui/dom';

export type RouteKey = 'warehouse' | 'evaporator' | 'condition' | 'frost' | 'strategy' | 'energy';

const NAV: { key: RouteKey; label: string; icon: string }[] = [
  { key: 'warehouse', label: '库房', icon: '🏭' },
  { key: 'evaporator', label: '蒸发器', icon: '🌀' },
  { key: 'condition', label: '工况', icon: '🌡️' },
  { key: 'frost', label: '结霜仿真', icon: '❄️' },
  { key: 'strategy', label: '除霜策略', icon: '🔥' },
  { key: 'energy', label: '能耗', icon: '⚡' },
];

export function currentRoute(): RouteKey {
  const k = location.hash.replace('#/', '') as RouteKey;
  return NAV.some((n) => n.key === k) ? k : 'warehouse';
}

export function navigate(key: RouteKey): void {
  location.hash = `#/${key}`;
}

/** 构建侧边栏外壳(不含 main), 并绑定 hashchange; 首次路由同步触发 */
export function buildShell(onRoute: (key: RouteKey) => void): HTMLElement {
  const nav = h(
    'nav',
    {},
    ...NAV.map((n) =>
      h(
        'a',
        { href: `#/${n.key}`, dataset: { route: n.key } },
        h('span', { class: 'nav-icon' }, n.icon),
        n.label,
      ),
    ),
  );
  const aside = h(
    'aside',
    {},
    h(
      'div',
      { class: 'logo' },
      '冷库结霜仿真',
      h('small', {}, '蒸发器霜层生长 · 除霜 · 能耗'),
    ),
    nav,
    h('div', { class: 'side-foot' }, '物理引擎本地运行 · 数据存 IndexedDB'),
  );

  const sync = () => {
    const cur = currentRoute();
    nav.querySelectorAll('a').forEach((a: HTMLAnchorElement) => a.classList.toggle('active', a.dataset.route === cur));
    onRoute(cur);
  };
  window.addEventListener('hashchange', sync);
  sync();
  return aside;
}

export function mountPage(main: HTMLElement, title: string, sub: string, content: Node): void {
  clear(main);
  main.append(
    h('div', { class: 'page-head' }, h('h1', {}, title), h('div', { class: 'sub' }, sub)),
    content,
  );
}
