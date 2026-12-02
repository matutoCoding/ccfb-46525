// 结霜/除霜物理模型 —— 纯函数层, 不依赖 DOM/three.js, 可直接在 Node 中运行校验
// 参考: ASHRAE 湿空气关系、NTU 盘管换热模型、Yonkers 霜层导热系数、
// Hayakywa 质量守恒式霜层生长模型、风机-管网阻力耦合特性曲线
import type { EvaporatorConfig, FrostCell } from '../types';

export type { FrostCell };

// ---------- 常量 ----------
export const R_AIR = 287.0; // J/(kg·K)
export const R_V = 461.5; // J/(kg·K)
export const CP_AIR = 1005; // J/(kg·K)
export const P_ATM = 101325; // Pa
export const H_FUS = 334e3; // 冰融化潜热 J/kg
export const H_SUBL = 2838e3; // 水蒸气凝华潜热 J/kg
export const CP_ICE = 2100; // J/(kg·K)
export const RHO_ICE = 917; // kg/m3
export const RHO_AIR = 1.35; // 冷库空气密度近似 kg/m3

// 标定系数(工程经验集中处, 便于调参)
export const CAL = {
  /** 沉积综合有效系数(折减沿程析湿、非理想表面等,  lump 标定) */
  depositionEffectiveness: 0.9,
  /** 霜层密度趋近时间常数 min */
  densityTauMin: 30,
  /** 制冷剂侧热阻 m2·K/W */
  rRef: 0.002,
  /** 卡诺制冷机效率 */
  copEfficiency: 0.55,
  /** 冷凝温度 ℃ */
  condensingTempC: 35,
  /** 室外计算温度 ℃ */
  outdoorTempC: 30,
  /** 室外相对湿度 */
  outdoorRh: 0.7,
  /** 开门流量系数 */
  doorFlowCoeff: 0.22,
  /** 标准门洞面积 m2 */
  doorAreaM2: 2.4,
  /** 进货冷却时长 min */
  inboundCoolingMin: 360,
  /** 霜堵保护上限 */
  betaCap: 0.92,
};

// ---------- 湿空气 ----------
/** 饱和水蒸气分压力 Pa, 低于 0℃ 取冰面饱和压力 */
export function satVaporPressurePa(tempC: number): number {
  if (tempC < 0) {
    // 冰面 Magnus 式
    return 611.21 * Math.exp((22.587 * tempC) / (tempC + 273.86));
  }
  return 610.94 * Math.exp((17.625 * tempC) / (tempC + 243.04));
}

/** 水蒸气密度 kg/m3 */
export function vaporDensityKgM3(tempC: number, rh: number): number {
  const pv = rh * satVaporPressurePa(tempC);
  return pv / (R_V * (tempC + 273.15));
}

/** 含湿量 kg/kg 干空气 */
export function humidityRatio(tempC: number, rh: number): number {
  const pv = rh * satVaporPressurePa(tempC);
  return (0.62198 * pv) / (P_ATM - pv);
}

/** 由含湿量反求相对湿度 */
export function rhFromW(tempC: number, w: number): number {
  const pv = (w * P_ATM) / (0.62198 + w);
  return Math.min(1, Math.max(0.05, pv / satVaporPressurePa(tempC)));
}

/** 湿空气比焓 J/kg 干空气 */
export function moistEnthalpy(tempC: number, w: number): number {
  return CP_AIR * tempC + w * (2501e3 + 1860 * tempC);
}

// ---------- 几何 ----------
export interface CoilGeometry {
  /** 翅片数 */
  finCount: number;
  /** 总换热面积 m2(翅片+裸管) */
  areaM2: number;
  /** 迎风面积 m2 */
  faceAreaM2: number;
  /** 翅片间自由通道高度 m */
  freeGapM: number;
  /** 每个结霜网格单元的换热面积 m2 */
  cellAreaM2: number;
}

export function coilGeometry(e: EvaporatorConfig, gridCells: number): CoilGeometry {
  const fp = e.finSpacingMm / 1000;
  const ft = e.finThicknessMm / 1000;
  const finCount = Math.round(e.coilWidthM / fp);
  // 翅片双侧面积, 扣除穿管孔约 8%
  const finArea = 2 * finCount * e.coilHeightM * e.coilDepthM * 0.92;
  const tubeTotal = e.tubeRows * e.tubesPerRow;
  const tubeArea =
    Math.PI * (e.tubeDiameterMm / 1000) * tubeTotal * (e.coilWidthM - finCount * ft);
  const faceArea = e.coilHeightM * e.coilWidthM;
  return {
    finCount,
    areaM2: finArea + tubeArea,
    faceAreaM2: faceArea,
    freeGapM: fp - ft,
    cellAreaM2: (finArea + tubeArea) / gridCells,
  };
}

// ---------- 风量-堵塞耦合 ----------
/**
 * 风机特性 ΔPf = P0(1 - b·q²) 与盘管阻力 ΔPc = k·P0·q²/(1-β)² 联立:
 * β=0 时 q=1(设计工况自洽), β→1 时 q→0, 全程单调。
 * q = 1 / sqrt(1-k + k/(1-β)²)
 */
export function airflowRatio(blockage: number, k: number): number {
  const beta = Math.min(blockage, CAL.betaCap);
  const oneMinus = 1 - beta;
  const denom = 1 - k + k / (oneMinus * oneMinus);
  return 1 / Math.sqrt(denom);
}

/** 单元几何堵塞率: 霜从翅片两侧生长, β = 2δ/自由间隙 */
export function cellBlockage(thicknessM: number, freeGapM: number): number {
  return Math.min(CAL.betaCap, (2 * thicknessM) / freeGapM);
}

/** 面风速 m/s */
export function faceVelocity(e: EvaporatorConfig, geo: CoilGeometry, qRatio: number): number {
  return (e.ratedAirflow / 3600 / geo.faceAreaM2) * qRatio;
}

/** 空气侧对流换热系数 W/(m2·K), 翅片管经验关联式 h = 55·v^0.6 */
export function heatTransferCoeff(vFace: number): number {
  return 55 * Math.pow(Math.max(vFace, 0.25), 0.6);
}

/** 霜层导热系数 W/(m·K), Yonkers: λ = 0.016 + 0.00071·ρ */
export function frostConductivity(rho: number): number {
  return 0.016 + 0.00071 * rho;
}

/** 霜层目标密度 kg/m3: 壁面越暖、湿度越高, 密度越大 */
export function targetFrostDensity(finTempC: number, rh: number): number {
  const v = 150 + 12 * (finTempC + 22) + 50 * rh;
  return Math.min(550, Math.max(120, v));
}

/**
 * 一步霜层生长(质量守恒形式)
 * m' = m + mDot·dt; 密度单调趋近目标值; δ = m/ρ
 * 厚度取 max(旧厚度, m/ρ): 密度压实只压缩内部, 霜表面不回退
 */
export function growFrostCell(
  cell: FrostCell,
  massFlux: number, // kg/(m2·s)
  finTempC: number,
  rh: number,
  dtSec: number,
): FrostCell {
  const massPerArea = cell.massPerArea + massFlux * dtSec;
  const rhoTarget = targetFrostDensity(finTempC, rh);
  const approach = Math.min(1, dtSec / (CAL.densityTauMin * 60));
  const density = Math.min(RHO_ICE * 0.7, cell.density + (rhoTarget - cell.density) * approach);
  const thickness = Math.max(cell.thickness, massPerArea / density);
  return { ...cell, massPerArea, density, thickness, blockage: cell.blockage };
}

/** 翅片表面温度: 热阻分压, 霜层越厚表面越暖(生长负反馈) */
export function finSurfaceTemp(
  airTempC: number,
  evapTempC: number,
  h: number,
  frostThicknessM: number,
  frostDensity: number,
): number {
  const rAir = 1 / h;
  const rFrost = frostThicknessM / frostConductivity(frostDensity);
  const f = (CAL.rRef + rFrost) / (rAir + CAL.rRef + rFrost);
  return evapTempC + f * (airTempC - evapTempC);
}

/**
 * 沉积质量通量 kg/(m2·s)
 * Lewis 关系 hm ≈ h/(ρ·cp), 驱动势为水蒸气密度差
 */
export function depositionFlux(
  h: number,
  airTempC: number,
  rh: number,
  finTempC: number,
  rowFactor: number,
): number {
  const hm = h / (RHO_AIR * CP_AIR);
  const rhoVAir = vaporDensityKgM3(airTempC, rh);
  const rhoVSurf = vaporDensityKgM3(finTempC, 1); // 霜面视为冰面饱和
  const driving = Math.max(0, rhoVAir - rhoVSurf);
  return hm * driving * rowFactor * CAL.depositionEffectiveness;
}

/** 沿管排方向的析湿折减(深处空气已被干燥) */
export function rowDepthFactor(rowIndex: number, totalRows: number): number {
  const frac = totalRows <= 1 ? 0 : rowIndex / (totalRows - 1);
  return Math.exp(-0.55 * frac);
}

// ---------- 换热(NTU 法) ----------
export interface CoilPerformance {
  qSensibleW: number;
  qLatentW: number;
  qTotalW: number;
  frostRateKgS: number;
  effectiveness: number;
}

export function coilPerformance(
  e: EvaporatorConfig,
  geo: CoilGeometry,
  qRatio: number,
  airTempC: number,
  rh: number,
  meanFrostM: number,
  meanDensity: number,
  finTempC: number,
  h: number,
): CoilPerformance {
  const mDot = (e.ratedAirflow * qRatio * RHO_AIR) / 3600; // kg/s
  const lambdaF = frostConductivity(meanDensity);
  const uAir = 1 / (1 / h + meanFrostM / lambdaF);
  const ntu = (uAir * geo.areaM2) / (mDot * CP_AIR);
  const eps = 1 - Math.exp(-ntu);
  const qSensible = eps * mDot * CP_AIR * Math.max(0, airTempC - finTempC);
  const wIn = humidityRatio(airTempC, rh);
  const wSurf = humidityRatio(finTempC, 1);
  const frostRate = eps * mDot * Math.max(0, wIn - wSurf);
  const qLatent = frostRate * H_SUBL;
  return {
    qSensibleW: qSensible,
    qLatentW: qLatent,
    qTotalW: qSensible + qLatent,
    frostRateKgS: frostRate,
    effectiveness: eps,
  };
}

/** 制冷机 COP: 卡诺上限 × 热力效率 */
export function refrigerationCop(evapTempC: number): number {
  const tCold = evapTempC + 273.15;
  const tWarm = CAL.condensingTempC + 273.15;
  return CAL.copEfficiency * (tCold / (tWarm - tCold));
}

/** 融霜单位质量能耗 J/kg(冰升温 + 融化 + 20% 管路损失) */
export function specificMeltEnergyJkg(finTempC: number): number {
  return (CP_ICE * (0 - finTempC) + H_FUS) * 1.2;
}

// ---------- 开门渗风 ----------
export interface Infiltration {
  massFlowKgS: number;
  heatW: number;
  moistureKgS: number;
}

export function doorInfiltration(roomTempC: number, roomRh: number): Infiltration {
  const dT = Math.max(1, CAL.outdoorTempC - roomTempC);
  const mDot = CAL.doorFlowCoeff * CAL.doorAreaM2 * Math.sqrt(dT);
  const wOut = humidityRatio(CAL.outdoorTempC, CAL.outdoorRh);
  const wIn = humidityRatio(roomTempC, roomRh);
  const hOut = moistEnthalpy(CAL.outdoorTempC, wOut);
  const hIn = moistEnthalpy(roomTempC, wIn);
  return {
    massFlowKgS: mDot,
    heatW: mDot * (hOut - hIn),
    moistureKgS: mDot * Math.max(0, wOut - wIn),
  };
}

export function makeFrostGrid(rows: number, cols: number): FrostCell[] {
  return Array.from({ length: rows * cols }, () => ({
    thickness: 0,
    density: 140,
    massPerArea: 0,
    blockage: 0,
  }));
}
