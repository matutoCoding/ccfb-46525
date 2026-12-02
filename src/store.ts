// 全局内存状态: 配置实体的缓存与当前选中项, 持久化由 IndexedDB 负责
import type {
  DefrostStrategy,
  EvaporatorConfig,
  SimResult,
  WarehouseConfig,
  WorkingCondition,
} from './types';
import { repo, seedIfEmpty } from './db';

interface AppState {
  warehouses: WarehouseConfig[];
  evaporators: EvaporatorConfig[];
  conditions: WorkingCondition[];
  strategies: DefrostStrategy[];
  results: SimResult[];
  selected: {
    warehouseId: string;
    evaporatorId: string;
    conditionId: string;
    strategyId: string;
  };
  /** 最近一次仿真结果(结霜/能耗页共享) */
  latestResult: SimResult | null;
}

export const state: AppState = {
  warehouses: [],
  evaporators: [],
  conditions: [],
  strategies: [],
  results: [],
  selected: { warehouseId: '', evaporatorId: '', conditionId: '', strategyId: '' },
  latestResult: null,
};

type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(): void {
  listeners.forEach((fn) => fn());
}

export async function loadAll(): Promise<void> {
  await seedIfEmpty();
  const [warehouses, evaporators, conditions, strategies, results] = await Promise.all([
    repo.warehouse.all(),
    repo.evaporator.all(),
    repo.condition.all(),
    repo.strategy.all(),
    repo.result.all(),
  ]);
  state.warehouses = warehouses;
  state.evaporators = evaporators;
  state.conditions = conditions;
  // IndexedDB getAll 按主键排序, 种子数据需按业务顺序排回(定时电热 -> 按需热气 -> 水冲)
  state.strategies = strategies.sort((a, b) => strategyOrder(a.id) - strategyOrder(b.id));
  state.results = results;
  state.selected.warehouseId = warehouses[0]?.id ?? '';
  state.selected.evaporatorId = evaporators[0]?.id ?? '';
  state.selected.conditionId = conditions[0]?.id ?? '';
  state.selected.strategyId = state.strategies[0]?.id ?? '';
  emit();
}

function strategyOrder(id: string): number {
  if (id.startsWith('ds_sched_elec')) return 0;
  if (id.startsWith('ds_demand')) return 1;
  return 2;
}

export function getSelected(): {
  warehouse: WarehouseConfig | undefined;
  evaporator: EvaporatorConfig | undefined;
  condition: WorkingCondition | undefined;
  strategy: DefrostStrategy | undefined;
} {
  return {
    warehouse: state.warehouses.find((x) => x.id === state.selected.warehouseId),
    evaporator: state.evaporators.find((x) => x.id === state.selected.evaporatorId),
    condition: state.conditions.find((x) => x.id === state.selected.conditionId),
    strategy: state.strategies.find((x) => x.id === state.selected.strategyId),
  };
}

export async function saveWarehouse(v: WarehouseConfig): Promise<void> {
  await repo.warehouse.save(v);
  const i = state.warehouses.findIndex((x) => x.id === v.id);
  if (i >= 0) state.warehouses[i] = v;
  else state.warehouses.push(v);
  emit();
}
export async function saveEvaporator(v: EvaporatorConfig): Promise<void> {
  await repo.evaporator.save(v);
  const i = state.evaporators.findIndex((x) => x.id === v.id);
  if (i >= 0) state.evaporators[i] = v;
  else state.evaporators.push(v);
  emit();
}
export async function saveCondition(v: WorkingCondition): Promise<void> {
  await repo.condition.save(v);
  const i = state.conditions.findIndex((x) => x.id === v.id);
  if (i >= 0) state.conditions[i] = v;
  else state.conditions.push(v);
  emit();
}
export async function saveStrategy(v: DefrostStrategy): Promise<void> {
  await repo.strategy.save(v);
  const i = state.strategies.findIndex((x) => x.id === v.id);
  if (i >= 0) state.strategies[i] = v;
  else state.strategies.push(v);
  emit();
}

export async function deleteWarehouse(id: string): Promise<void> {
  await repo.warehouse.remove(id);
  state.warehouses = state.warehouses.filter((x) => x.id !== id);
  emit();
}
export async function deleteEvaporator(id: string): Promise<void> {
  await repo.evaporator.remove(id);
  state.evaporators = state.evaporators.filter((x) => x.id !== id);
  emit();
}
export async function deleteCondition(id: string): Promise<void> {
  await repo.condition.remove(id);
  state.conditions = state.conditions.filter((x) => x.id !== id);
  emit();
}
export async function deleteStrategy(id: string): Promise<void> {
  await repo.strategy.remove(id);
  state.strategies = state.strategies.filter((x) => x.id !== id);
  emit();
}

export async function saveResult(r: SimResult): Promise<void> {
  const id = r.id ?? `result_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const withId: SimResult = { ...r, id };
  await repo.result.save(withId);
  state.results.unshift(withId);
  state.latestResult = withId;
  if (state.results.length > 20) {
    const old = state.results.pop();
    if (old?.id) await repo.result.remove(old.id);
  }
  emit();
}
