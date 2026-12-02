// 仿真 Web Worker: 接收配置, 跑完整推演, 按节流频率回传进度快照
import type { SimResult, WorkerMessage, WorkerRequest } from './types';
import { SimulationEngine } from './sim/engine';

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type !== 'run') return;
  try {
    const t0 = performance.now();
    const engine = new SimulationEngine(
      msg.warehouse,
      msg.evaporator,
      msg.condition,
      msg.strategy,
      msg.stepMin,
    );
    let lastEmit = -1;
    const totalSteps = Math.ceil((msg.condition.days * 24 * 60) / msg.stepMin);
    const out = engine.run({
      gridEvery: msg.gridEvery,
      onSnapshot: (snapshot) => {
        const percent = Math.round((snapshot.simMin / (msg.condition.days * 1440)) * 100);
        if (percent !== lastEmit && percent % 2 === 0) {
          lastEmit = percent;
          const progress: WorkerMessage = { type: 'progress', percent, snapshot };
          self.postMessage(progress);
        }
      },
    });
    const elapsedMs = performance.now() - t0;
    const result: SimResult = {
      config: {
        warehouseId: msg.warehouse.id,
        evaporatorId: msg.evaporator.id,
        conditionId: msg.condition.id,
        strategyId: msg.strategy.id,
        stepMin: msg.stepMin,
      },
      warehouseName: msg.warehouse.name,
      evaporatorName: msg.evaporator.name,
      conditionName: msg.condition.name,
      strategyName: msg.strategy.name,
      snapshots: out.snapshots,
      defrosts: out.defrosts,
      totalEnergyKwh: out.snapshots[out.snapshots.length - 1]?.totalEnergyKwh ?? 0,
      defrostEnergyKwh: out.snapshots[out.snapshots.length - 1]?.defrostEnergyKwh ?? 0,
      coolingEnergyKwh: out.coolingEnergyKwh,
      fanEnergyKwh: out.fanEnergyKwh,
      totalFrostKg: out.totalFrostKg,
      defrostCount: out.defrosts.length,
      elapsedMs,
      steps: totalSteps,
    };
    const done: WorkerMessage = { type: 'done', result };
    self.postMessage(done);
  } catch (err) {
    const error: WorkerMessage = {
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(error);
  }
};
