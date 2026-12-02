import './styles.css';
import { buildShell, currentRoute, type RouteKey } from './router';
import { loadAll } from './store';
import { renderWarehousePage } from './pages/warehouse';
import { renderEvaporatorPage } from './pages/evaporator';
import { renderConditionPage } from './pages/condition';
import { renderFrostPage } from './pages/frost';
import { renderStrategyPage } from './pages/strategy';
import { renderEnergyPage } from './pages/energy';

const mount = document.getElementById('app')!;
const main = document.createElement('main');
main.id = 'view';

const pages: Record<RouteKey, (el: HTMLElement) => void> = {
  warehouse: renderWarehousePage,
  evaporator: renderEvaporatorPage,
  condition: renderConditionPage,
  frost: renderFrostPage,
  strategy: renderStrategyPage,
  energy: renderEnergyPage,
};

function route(key: RouteKey): void {
  pages[key](main);
}

// buildShell 内部同步首跳 route, 此时 pages/main 均已初始化
mount.append(buildShell(route), main);

loadAll()
  .then(() => route(currentRoute()))
  .catch((err) => {
    main.textContent = `初始化失败: ${err instanceof Error ? err.message : String(err)}`;
  });
