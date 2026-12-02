// 一周工况推演引擎 —— 纯 TS, 同一份代码跑在 Web Worker 与 Node 校验脚本中
import type {
  DefrostRecord,
  DefrostStrategy,
  DefrostType,
  EvaporatorConfig,
  SimSnapshot,
  WarehouseConfig,
  WorkingCondition,
} from '../types';
import {
  CAL,
  CP_AIR,
  RHO_AIR,
  RHO_ICE,
  airflowRatio,
  cellBlockage,
  coilGeometry,
  coilPerformance,
  depositionFlux,
  doorInfiltration,
  faceVelocity,
  finSurfaceTemp,
  growFrostCell,
  heatTransferCoeff,
  humidityRatio,
  makeFrostGrid,
  refrigerationCop,
  rhFromW,
  rowDepthFactor,
  specificMeltEnergyJkg,
  type FrostCell,
} from './physics';

export const GRID_ROWS = 8;
export const GRID_COLS = 10;
export const GRID_N = GRID_ROWS * GRID_COLS;

interface EngineState {
  simMin: number;
  roomTempC: number;
  wAir: number; // 含湿量 kg/kg
  grid: FrostCell[];
  mode: 'cooling' | 'defrost' | 'drain';
  modeUntilMin: number;
  defrostType: DefrostType;
  nextScheduledMin: number;
  armed: boolean; // 按需触发防抖
  totalEnergyKwh: number;
  defrostEnergyKwh: number;
  coolingEnergyKwh: number;
  fanEnergyKwh: number;
  defrosts: DefrostRecord[];
  /** 当前除霜已融化质量 kg */
  meltAccumKg: number;
  /** 当前除霜开始时平均霜厚 */
  defrostStartFrostMm: number;
  defrostStartMin: number;
  defrostEnergyAccum: number;
  /** 房间湿质量缓冲 kg(空气+壁面吸附) */
  moistureBufferKg: number;
}

export interface EngineCallbacks {
  onSnapshot?: (s: SimSnapshot) => void;
  gridEvery: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const kwh = (kw: number, h: number) => kw * h;

export class SimulationEngine {
  private wh: WarehouseConfig;
  private ev: EvaporatorConfig;
  private wc: WorkingCondition;
  private st: DefrostStrategy;
  private geo;
  private state: EngineState;
  private totalMin: number;
  private stepMin: number;
  private airMassKg: number;

  constructor(
    wh: WarehouseConfig,
    ev: EvaporatorConfig,
    wc: WorkingCondition,
    st: DefrostStrategy,
    stepMin: number,
  ) {
    this.wh = wh;
    this.ev = ev;
    this.wc = wc;
    this.st = st;
    this.stepMin = stepMin;
    this.geo = coilGeometry(ev, GRID_N);
    this.totalMin = wc.days * 24 * 60;
    const roomVol = wh.length * wh.width * wh.height;
    // 货物占用的体积不计入空气
    this.airMassKg = roomVol * (1 - wh.cargoOccupancy) * RHO_AIR;
    const w0 = humidityRatio(wc.baseTempC, wc.baseHumidity / 100);
    this.state = {
      simMin: 0,
      roomTempC: wc.baseTempC,
      wAir: w0,
      grid: makeFrostGrid(GRID_ROWS, GRID_COLS),
      mode: 'cooling',
      modeUntilMin: 0,
      defrostType: st.type,
      nextScheduledMin: st.intervalHours * 60,
      armed: true,
      totalEnergyKwh: 0,
      defrostEnergyKwh: 0,
      coolingEnergyKwh: 0,
      fanEnergyKwh: 0,
      defrosts: [],
      meltAccumKg: 0,
      defrostStartFrostMm: 0,
      defrostStartMin: 0,
      defrostEnergyAccum: 0,
      moistureBufferKg: 0,
    };
  }

  /** 当前小时的温度/湿度(日模板按天循环) */
  private ambientAt(min: number): { tempC: number; rh: number } {
    const day = Math.floor(min / 1440) % Math.max(1, this.wc.patterns.length);
    const pattern = this.wc.patterns[day] ?? this.wc.patterns[0];
    const hour = Math.floor((min % 1440) / 60);
    const tempC = pattern.tempProfile?.[hour] ?? this.wc.baseTempC;
    const rh = (pattern.humidityProfile?.[hour] ?? this.wc.baseHumidity) / 100;
    return { tempC, rh: clamp(rh, 0.1, 1) };
  }

  /** 当前步是否有开门/进货事件 */
  private activeEvents(min: number): { door: boolean; inboundKg: number; inboundTemp: number } {
    const day = Math.floor(min / 1440);
    const hour = (min % 1440) / 60;
    let door = false;
    let inboundKg = 0;
    let inboundTemp = this.wh.inboundTemp;
    for (const p of this.wc.patterns) {
      for (const ev of p.events) {
        const within = hour >= ev.hour && hour < ev.hour + ev.durationMin / 60;
        if (!within) continue;
        if (ev.type === 'door') door = true;
        if (ev.type === 'inbound') {
          inboundKg += (ev.massKg ?? 0) / Math.max(1, Math.ceil(ev.durationMin / this.stepMin));
          inboundTemp = ev.tempC ?? inboundTemp;
        }
      }
    }
    for (const b of this.wc.inboundBatches) {
      if (b.day === day && Math.abs(hour - b.hour) < this.stepMin / 60) {
        inboundKg += b.massKg;
        inboundTemp = b.tempC;
      }
    }
    return { door, inboundKg, inboundTemp };
  }

  private gridStats(): {
    frostMm: number;
    frostMaxMm: number;
    density: number;
    blockage: number;
    totalFrostKg: number;
  } {
    let sumD = 0;
    let maxD = 0;
    let sumRho = 0;
    let sumBeta = 0;
    let mass = 0;
    for (const c of this.state.grid) {
      sumD += c.thickness;
      maxD = Math.max(maxD, c.thickness);
      sumRho += c.density;
      sumBeta += c.blockage;
      mass += c.massPerArea * this.geo.cellAreaM2;
    }
    const n = this.state.grid.length;
    return {
      frostMm: (sumD / n) * 1000,
      frostMaxMm: maxD * 1000,
      density: sumRho / n,
      blockage: sumBeta / n,
      totalFrostKg: mass,
    };
  }

  /** 制冷模式一步 */
  private stepCooling(dtH: number): void {
    const s = this.state;
    const dt = dtH * 3600;
    const amb = this.ambientAt(s.simMin);
    const ev = this.ev;
    const wh = this.wh;
    const events = this.activeEvents(s.simMin);

    const stats = this.gridStats();
    const qRatio = airflowRatio(stats.blockage, ev.coilResistanceK);
    const vFace = faceVelocity(ev, this.geo, qRatio);
    const h = heatTransferCoeff(vFace);

    // 单元霜厚/密度有空间差异(迎风侧更强), 取平均求壁温
    const meanFrostM = stats.frostMm / 1000;
    const finTemp = finSurfaceTemp(
      s.roomTempC,
      ev.evapTempC,
      h,
      meanFrostM,
      stats.density,
    );

    // ---- 房间热平衡(显热, W) ----
    const envelopeGain = 0.35 * (wh.length * wh.width + 2 * (wh.length + wh.width) * wh.height); // 围护结构
    const fanHeat = ev.fanPowerKw * 1000 * ev.fanCount * qRatio ** 2; // 风机功耗全部化为热
    let heatLoadW = envelopeGain + fanHeat;
    let moistureInKgS = 0;

    if (events.door) {
      const inf = doorInfiltration(s.roomTempC, s.wAir > 0 ? rhFromW(s.roomTempC, s.wAir) : 0.8);
      heatLoadW += inf.heatW;
      moistureInKgS += inf.moistureKgS;
    }
    if (events.inboundKg > 0) {
      // 进货热量摊到冷却时长
      const rate =
        (events.inboundKg * wh.cargoSpecificHeat * 1000 * (events.inboundTemp - s.roomTempC)) /
        (CAL.inboundCoolingMin * 60);
      heatLoadW += Math.max(0, rate);
    }

    // ---- 盘管换热与结霜 ----
    const perf = coilPerformance(
      ev,
      this.geo,
      qRatio,
      s.roomTempC,
      rhFromW(s.roomTempC, s.wAir),
      meanFrostM,
      stats.density,
      finTemp,
      h,
    );

    // 网格逐单元生长: 迎风排(row 0)沉积最强, 列方向给轻微不均匀
    const newGrid = s.grid.map((cell, idx) => {
      const row = Math.floor(idx / GRID_COLS);
      const col = idx % GRID_COLS;
      const depthF = rowDepthFactor(row, GRID_ROWS);
      const lateralF = 0.85 + 0.15 * Math.sin((col / (GRID_COLS - 1)) * Math.PI);
      const localFin = finSurfaceTemp(
        s.roomTempC,
        ev.evapTempC,
        h,
        cell.thickness,
        cell.density,
      );
      const flux = depositionFlux(
        h,
        s.roomTempC,
        rhFromW(s.roomTempC, s.wAir),
        localFin,
        depthF * lateralF,
      );
      const grown = growFrostCell(cell, flux, localFin, rhFromW(s.roomTempC, s.wAir), dt);
      grown.blockage = cellBlockage(grown.thickness, this.geo.freeGapM);
      return grown;
    });
    s.grid = newGrid;

    // ---- 房间温湿度积分 ----
    const netHeatW = heatLoadW - perf.qSensibleW;
    s.roomTempC += (netHeatW * dt) / (wh.cargoMassKg * wh.cargoSpecificHeat * 1000 + this.airMassKg * CP_AIR);
    s.roomTempC = clamp(s.roomTempC, -30, 15);

    // 湿平衡: 盘管析湿 + 开门渗湿 + 壁面缓冲
    const moistureOutKg = perf.frostRateKgS * dt;
    const moistureInKg = moistureInKgS * dt;
    const wNet = (moistureInKg - moistureOutKg) / this.airMassKg;
    s.wAir = clamp(s.wAir + wNet, 0.0004, 0.006);
    // 与模板目标湿度做松弛(人员/呼吸/蒸发散湿的等效项)
    const targetW = humidityRatio(amb.tempC, amb.rh);
    s.wAir += (targetW - s.wAir) * Math.min(1, dtH / 2);

    // ---- 能耗 ----
    const cop = refrigerationCop(ev.evapTempC);
    const compressorKw = perf.qTotalW / 1000 / Math.max(0.8, cop);
    const fanKw = ev.fanPowerKw * ev.fanCount * qRatio ** 2;
    s.coolingEnergyKwh += kwh(compressorKw, dtH);
    s.fanEnergyKwh += kwh(fanKw, dtH);
    s.totalEnergyKwh += kwh(compressorKw + fanKw, dtH);

    // ---- 除霜调度 ----
    this.maybeStartDefrost(qRatio);
  }

  private maybeStartDefrost(qRatio: number): void {
    const s = this.state;
    const st = this.st;
    if (st.kind === 'scheduled') {
      if (s.simMin >= s.nextScheduledMin) {
        this.startDefrost('scheduled');
        s.nextScheduledMin += st.intervalHours * 60;
      }
    } else {
      if (qRatio <= st.airflowTrigger && s.armed) {
        this.startDefrost('onDemand');
        s.armed = false;
      }
    }
  }

  private startDefrost(trigger: 'scheduled' | 'onDemand'): void {
    const s = this.state;
    const stats = this.gridStats();
    if (stats.totalFrostKg < 0.05) return; // 无霜不除
    s.mode = 'defrost';
    s.defrostType = this.st.type;
    s.defrostStartMin = s.simMin;
    s.defrostStartFrostMm = stats.frostMm;
    s.meltAccumKg = 0;
    s.defrostEnergyAccum = 0;
    // 不同方式的预计时长(min), 由剩余霜质量动态退出
    const duration =
      this.st.type === 'electric' ? 30 : this.st.type === 'hotgas' ? 30 : 25;
    s.modeUntilMin = s.simMin + duration;
    void trigger;
  }

  /** 除霜模式一步: 霜层质量按加热功率融化 */
  private stepDefrost(dtH: number): void {
    const s = this.state;
    const ev = this.ev;
    const dt = dtH * 3600;
    const stats0 = this.gridStats();

    // 三种除霜的有效加热功率 kW
    let powerKw: number;
    if (s.defrostType === 'electric') {
      powerKw = (ev.electricDefrostWm2 * this.geo.areaM2) / 1000;
    } else if (s.defrostType === 'hotgas') {
      powerKw = ev.hotGasPowerKw;
    } else {
      // 水冲: 按迎风面积配水(L/(m2·min)), 水显热 + 接触利用率
      const waterKgS = (ev.waterSprayRate * this.geo.faceAreaM2) / 60;
      const utilization = 0.7;
      powerKw = ((waterKgS * 4186 * Math.max(1, ev.waterTempC - 1)) / 1000) * utilization;
    }
    const energyJ = powerKw * 1000 * dt;
    s.defrostEnergyAccum += energyJ / 3.6e6;

    // 可融化质量(冰升温+潜热), 水冲额外给 50% 机械冲刷/对流强化增益
    const eSpec = specificMeltEnergyJkg(ev.evapTempC);
    const gain = s.defrostType === 'water' ? 1.5 : 1.0;
    const meltKg = Math.min(stats0.totalFrostKg, (energyJ / eSpec) * gain);
    s.meltAccumKg += meltKg;

    // 网格均匀减质量, 厚度同步下降; 水冲更快(顶部优先, 这里简化为均匀)
    if (stats0.totalFrostKg > 0) {
      const frac = meltKg / stats0.totalFrostKg;
      s.grid = s.grid.map((c) => {
        const massPerArea = Math.max(0, c.massPerArea * (1 - frac));
        const thickness = massPerArea / c.density;
        return {
          ...c,
          massPerArea,
          thickness,
          blockage: cellBlockage(thickness, this.geo.freeGapM),
        };
      });
    }

    // 除霜期间风机停, 热量使库温回升
    const heatToRoomW = powerKw * 1000 * 0.35;
    s.roomTempC +=
      (heatToRoomW * dt) /
      (this.wh.cargoMassKg * this.wh.cargoSpecificHeat * 1000 + this.airMassKg * CP_AIR);
    s.roomTempC = clamp(s.roomTempC, -30, 15);

    const stats = this.gridStats();
    const timeUp = s.simMin >= s.modeUntilMin;
    if (stats.totalFrostKg < 0.02 || timeUp) {
      // 结束除霜, 进入滴水/恢复
      s.mode = 'drain';
      s.modeUntilMin = s.simMin + this.st.drainMin;
      s.defrosts.push({
        startMin: s.defrostStartMin,
        endMin: s.simMin,
        type: s.defrostType,
        energyKwh: s.defrostEnergyAccum,
        startFrostMm: s.defrostStartFrostMm,
        meltWaterL: s.meltAccumKg, // 冰密度近似 1 kg/L 水
        trigger: this.st.kind === 'scheduled' ? 'scheduled' : 'onDemand',
      });
      s.defrostEnergyKwh += s.defrostEnergyAccum;
      s.totalEnergyKwh += s.defrostEnergyAccum;
      // 残余水膜: 滴水期重新冻结为薄霜(水冲排水好, 重冻率低)
      const refreezeFrac = s.defrostType === 'water' ? 0.03 : 0.08;
      const residual = s.meltAccumKg * refreezeFrac;
      if (residual > 0) {
        const perCell = residual / s.grid.length / this.geo.cellAreaM2;
        s.grid = s.grid.map((c) => {
          const massPerArea = c.massPerArea + perCell;
          const density = Math.min(RHO_ICE * 0.7, c.density + 40);
          const thickness = massPerArea / density;
          return { ...c, massPerArea, density, thickness, blockage: cellBlockage(thickness, this.geo.freeGapM) };
        });
      }
    }
  }

  /** 滴水恢复: 风机低速, 不结霜 */
  private stepDrain(dtH: number): void {
    const s = this.state;
    const fanKw = this.ev.fanPowerKw * this.ev.fanCount * 0.3 ** 2;
    s.fanEnergyKwh += kwh(fanKw, dtH);
    s.totalEnergyKwh += kwh(fanKw, dtH);
    if (s.simMin >= s.modeUntilMin) {
      s.mode = 'cooling';
      // 除霜结束、霜已清除, 重新武装按需触发
      s.armed = true;
    }
  }

  private snapshot(stepIndex: number, cb: EngineCallbacks): SimSnapshot {
    const s = this.state;
    const stats = this.gridStats();
    const qRatio = airflowRatio(stats.blockage, this.ev.coilResistanceK);
    const rh = rhFromW(s.roomTempC, s.wAir) * 100;
    const vFace = faceVelocity(this.ev, this.geo, qRatio);
    const h = heatTransferCoeff(vFace);
    const finTemp = finSurfaceTemp(s.roomTempC, this.ev.evapTempC, h, stats.frostMm / 1000, stats.density);
    const perf = coilPerformance(
      this.ev,
      this.geo,
      qRatio,
      s.roomTempC,
      rh / 100,
      stats.frostMm / 1000,
      stats.density,
      finTemp,
      h,
    );
    const cop = refrigerationCop(this.ev.evapTempC);
    const includeGrid = stepIndex % cb.gridEvery === 0;
    return {
      simMin: s.simMin,
      roomTempC: s.roomTempC,
      humidity: rh,
      frostMm: stats.frostMm,
      frostMaxMm: stats.frostMaxMm,
      frostDensity: stats.density,
      blockage: stats.blockage,
      airflowRatio: qRatio,
      airflowM3h: this.ev.ratedAirflow * this.ev.fanCount * qRatio,
      coolingKw: s.mode === 'cooling' ? perf.qTotalW / 1000 : 0,
      compressorKw: s.mode === 'cooling' ? perf.qTotalW / 1000 / Math.max(0.8, cop) : 0,
      fanKw:
        s.mode === 'cooling'
          ? this.ev.fanPowerKw * this.ev.fanCount * qRatio ** 2
          : s.mode === 'drain'
            ? this.ev.fanPowerKw * this.ev.fanCount * 0.09
            : 0,
      finTempC: finTemp,
      mode: s.mode,
      grid: includeGrid ? s.grid.map((c) => c.thickness * 1000) : [],
      totalEnergyKwh: s.totalEnergyKwh,
      defrostEnergyKwh: s.defrostEnergyKwh,
    };
  }

  run(cb: EngineCallbacks): {
    snapshots: SimSnapshot[];
    defrosts: DefrostRecord[];
    coolingEnergyKwh: number;
    fanEnergyKwh: number;
    totalFrostKg: number;
  } {
    const snapshots: SimSnapshot[] = [];
    const steps = Math.ceil(this.totalMin / this.stepMin);
    const dtH = this.stepMin / 60;
    for (let i = 0; i < steps; i++) {
      if (this.state.mode === 'cooling') this.stepCooling(dtH);
      else if (this.state.mode === 'defrost') this.stepDefrost(dtH);
      else this.stepDrain(dtH);
      this.state.simMin += this.stepMin;
      const snap = this.snapshot(i, cb);
      snapshots.push(snap);
      cb.onSnapshot?.(snap);
    }
    return {
      snapshots,
      defrosts: this.state.defrosts,
      coolingEnergyKwh: this.state.coolingEnergyKwh,
      fanEnergyKwh: this.state.fanEnergyKwh,
      totalFrostKg: this.gridStats().totalFrostKg,
    };
  }
}

// 供 UI 显示霜层颜色时复用
export function frostColorForDensity(rho: number): { r: number; g: number; b: number } {
  const t = clamp((rho - 150) / 450, 0, 1);
  // 低密度: 不透明白; 高密度: 偏蓝的透明冰
  return {
    r: Math.round(235 - 25 * t),
    g: Math.round(245 - 30 * t),
    b: Math.round(255 - 10 * t),
  };
}
