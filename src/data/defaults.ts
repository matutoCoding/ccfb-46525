// 出厂测试数据: 3000 m² 冷冻库 + 大型冷风机 + 一周工况
import type {
  DefrostStrategy,
  EvaporatorConfig,
  WarehouseConfig,
  WorkingCondition,
} from '../types';

export function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

export function defaultWarehouse(): WarehouseConfig {
  return {
    id: 'wh_demo_3000',
    name: '3000㎡ 低温冷冻库',
    length: 60,
    width: 50,
    height: 9,
    tempSetpoint: -22,
    humidity: 90,
    doorOpenPerDay: 8,
    doorDurationMin: 5,
    cargoOccupancy: 0.55,
    cargoSpecificHeat: 1.7,
    dailyInboundKg: 20000,
    inboundTemp: -10,
    cargoMassKg: 4_500_000,
  };
}

export function defaultEvaporator(): EvaporatorConfig {
  return {
    id: 'ev_demo_dlt',
    name: 'DLT-360 吊顶冷风机(4 风机)',
    finSpacingMm: 8,
    finThicknessMm: 0.4,
    tubeRows: 6,
    tubesPerRow: 12,
    tubeDiameterMm: 9.52,
    tubePitchMm: 25.4,
    coilWidthM: 3.6,
    coilHeightM: 1.8,
    coilDepthM: 0.6,
    ratedAirflow: 36000,
    fanPressurePa: 180,
    fanPowerKw: 2.2,
    fanCount: 4,
    evapTempC: -28,
    coilResistanceK: 0.18,
    electricDefrostWm2: 60,
    hotGasPowerKw: 70,
    waterSprayRate: 10,
    waterTempC: 8,
  };
}

export function defaultCondition(): WorkingCondition {
  // 昼夜湿度曲线: 白天作业时段湿度高
  const humidityProfile = [88, 88, 87, 87, 86, 86, 87, 88, 90, 92, 93, 91, 90, 92, 93, 92, 91, 90, 89, 88, 88, 87, 87, 86];
  const tempProfile = [-22.4, -22.5, -22.6, -22.6, -22.5, -22.4, -22.2, -22.0, -21.8, -21.6, -21.5, -21.7, -21.9, -21.6, -21.5, -21.7, -21.9, -22.1, -22.2, -22.3, -22.4, -22.4, -22.5, -22.5];
  return {
    id: 'wc_demo_week',
    name: '一周典型工况(含进货批次)',
    createdAt: Date.now(),
    baseTempC: -22,
    baseHumidity: 90,
    days: 7,
    patterns: [
      {
        id: 'dp_workday',
        name: '作业日模板',
        humidityProfile,
        tempProfile,
        events: [
          { hour: 8, type: 'door', durationMin: 5 },
          { hour: 10, type: 'inbound', durationMin: 30, massKg: 8000, tempC: -10 },
          { hour: 11, type: 'door', durationMin: 5 },
          { hour: 14, type: 'door', durationMin: 5 },
          { hour: 15, type: 'inbound', durationMin: 30, massKg: 6000, tempC: -12 },
          { hour: 17, type: 'door', durationMin: 5 },
        ],
      },
    ],
    inboundBatches: [
      { id: uid('ib'), day: 0, hour: 10, massKg: 14000, tempC: -10, note: '周一到货' },
      { id: uid('ib'), day: 2, hour: 15, massKg: 18000, tempC: -12, note: '周三到货' },
      { id: uid('ib'), day: 4, hour: 10, massKg: 12000, tempC: -8, note: '周五到货' },
    ],
  };
}

export function defaultStrategies(): DefrostStrategy[] {
  return [
    {
      id: 'ds_sched_elec',
      name: '定时除霜 · 电热(每 6h)',
      kind: 'scheduled',
      intervalHours: 6,
      airflowTrigger: 0.7,
      type: 'electric',
      drainMin: 8,
    },
    {
      id: 'ds_demand_hg',
      name: '按需除霜 · 热气(风量 70%)',
      kind: 'onDemand',
      intervalHours: 6,
      airflowTrigger: 0.7,
      type: 'hotgas',
      drainMin: 6,
    },
    {
      id: 'ds_sched_water',
      name: '定时除霜 · 水冲(每 8h)',
      kind: 'scheduled',
      intervalHours: 8,
      airflowTrigger: 0.7,
      type: 'water',
      drainMin: 10,
    },
  ];
}
