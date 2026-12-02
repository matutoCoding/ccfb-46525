// 主线程仿真服务: 封装 Worker 生命周期与进度回调
import type {
  DefrostStrategy,
  EvaporatorConfig,
  SimResult,
  SimSnapshot,
  WarehouseConfig,
  WorkingCondition,
  WorkerMessage,
} from './types';

export interface RunOptions {
  warehouse: WarehouseConfig;
  evaporator: EvaporatorConfig;
  condition: WorkingCondition;
  strategy: DefrostStrategy;
  stepMin?: number;
  gridEvery?: number;
  onProgress?: (percent: number, snapshot: SimSnapshot) => void;
}

export function runSimulation(opts: RunOptions): Promise<SimResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new Error('仿真超时(>5 分钟)'));
    }, 5 * 60 * 1000);

    worker.onmessage = (ev: MessageEvent<WorkerMessage>) => {
      const msg = ev.data;
      if (msg.type === 'progress') {
        opts.onProgress?.(msg.percent, msg.snapshot);
      } else if (msg.type === 'done') {
        clearTimeout(timer);
        worker.terminate();
        resolve(msg.result);
      } else {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (e) => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error(e.message));
    };
    worker.postMessage({
      type: 'run',
      warehouse: opts.warehouse,
      evaporator: opts.evaporator,
      condition: opts.condition,
      strategy: opts.strategy,
      stepMin: opts.stepMin ?? 10,
      gridEvery: opts.gridEvery ?? 6,
    });
  });
}
