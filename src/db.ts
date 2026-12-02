// IndexedDB 轻量 Promise 封装, 按对象仓库分类存储配置与仿真记录
import type {
  DefrostStrategy,
  EvaporatorConfig,
  SimResult,
  WarehouseConfig,
  WorkingCondition,
} from './types';

const DB_NAME = 'frost-sim-db';
const DB_VERSION = 1;

export const STORES = {
  warehouse: 'warehouse',
  evaporator: 'evaporator',
  condition: 'condition',
  strategy: 'strategy',
  result: 'result',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function dbPut<T extends { id?: string }>(store: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value));
}

export async function dbGet<T>(store: string, id: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(id));
}

export async function dbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll());
}

export async function dbDelete(store: string, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export async function dbClear(store: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.clear());
}

// ---------- 业务封装 ----------
export const repo = {
  warehouse: {
    all: () => dbGetAll<WarehouseConfig>(STORES.warehouse),
    save: (v: WarehouseConfig) => dbPut(STORES.warehouse, v),
    remove: (id: string) => dbDelete(STORES.warehouse, id),
  },
  evaporator: {
    all: () => dbGetAll<EvaporatorConfig>(STORES.evaporator),
    save: (v: EvaporatorConfig) => dbPut(STORES.evaporator, v),
    remove: (id: string) => dbDelete(STORES.evaporator, id),
  },
  condition: {
    all: () => dbGetAll<WorkingCondition>(STORES.condition),
    save: (v: WorkingCondition) => dbPut(STORES.condition, v),
    remove: (id: string) => dbDelete(STORES.condition, id),
  },
  strategy: {
    all: () => dbGetAll<DefrostStrategy>(STORES.strategy),
    save: (v: DefrostStrategy) => dbPut(STORES.strategy, v),
    remove: (id: string) => dbDelete(STORES.strategy, id),
  },
  result: {
    all: () => dbGetAll<SimResult>(STORES.result),
    save: (v: SimResult) => dbPut(STORES.result, v),
    remove: (id: string) => dbDelete(STORES.result, id),
  },
};

/** 首次启动写入种子数据 */
export async function seedIfEmpty(): Promise<void> {
  const { defaultWarehouse, defaultEvaporator, defaultCondition, defaultStrategies } = await import(
    './data/defaults'
  );
  const wh = await repo.warehouse.all();
  if (wh.length === 0) {
    await repo.warehouse.save(defaultWarehouse());
    await repo.evaporator.save(defaultEvaporator());
    await repo.condition.save(defaultCondition());
    for (const s of defaultStrategies()) await repo.strategy.save(s);
  }
}
