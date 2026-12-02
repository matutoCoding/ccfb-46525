// 全局领域模型与仿真类型定义

/** 库房配置 */
export interface WarehouseConfig {
  id: string;
  name: string;
  /** 长 m */
  length: number;
  /** 宽 m */
  /** 高 m */
  height: number;
  width: number;
  /** 库温设定点 ℃ */
  tempSetpoint: number;
  /** 相对湿度 % */
  humidity: number;
  /** 开门次数 次/天 */
  doorOpenPerDay: number;
  /** 每次开门持续时间 min */
  doorDurationMin: number;
  /** 货物堆放占用率 0-1 */
  cargoOccupancy: number;
  /** 货物比热 kJ/(kg·K) */
  cargoSpecificHeat: number;
  /** 每日进货量 kg/天 */
  dailyInboundKg: number;
  /** 进货温度 ℃ */
  inboundTemp: number;
  /** 库内货物总量 kg */
  cargoMassKg: number;
}

/** 蒸发器型号参数 */
export interface EvaporatorConfig {
  id: string;
  name: string;
  /** 翅片间距 mm */
  finSpacingMm: number;
  /** 翅片厚度 mm */
  finThicknessMm: number;
  /** 管排数 */
  tubeRows: number;
  /** 每排管数 */
  tubesPerRow: number;
  /** 铜管外径 mm */
  tubeDiameterMm: number;
  /** 管间距(横向) mm */
  tubePitchMm: number;
  /** 翅片片距方向总宽 m */
  coilWidthM: number;
  /** 盘管面高 m */
  coilHeightM: number;
  /** 盘管进深(沿气流) m */
  coilDepthM: number;
  /** 额定量 m3/h */
  ratedAirflow: number;
  /** 风机额定全压 Pa */
  fanPressurePa: number;
  /** 风机功率 kW */
  fanPowerKw: number;
  /** 风机台数 */
  fanCount: number;
  /** 蒸发温度 ℃ */
  evapTempC: number;
  /** 盘管阻力系数(无量纲, 标定用) */
  coilResistanceK: number;
  /** 电热除霜功率密度 W/m2(翅片面积) */
  electricDefrostWm2: number;
  /** 热气除霜额定加热功率 kW(等效) */
  hotGasPowerKw: number;
  /** 水冲除霜流量 L/(m2·min) */
  waterSprayRate: number;
  /** 冲水温度 ℃ */
  waterTempC: number;
}

/** 工况事件(开门/进货) */
export interface ConditionEvent {
  /** 相对当天的小时 0-24 */
  hour: number;
  type: 'door' | 'inbound';
  /** 持续 min */
  durationMin: number;
  /** 进货量 kg(inbound 时有效) */
  massKg?: number;
  /** 进货温度 ℃ */
  tempC?: number;
}

/** 一天的工况模板, 推演时按天重复 */
export interface DayPattern {
  id: string;
  name: string;
  /** 24 小时库温曲线(可选, 缺省用设定点) */
  tempProfile?: number[];
  /** 24 小时相对湿度曲线 % */
  humidityProfile: number[];
  /** 当日事件 */
  events: ConditionEvent[];
}

/** 工况批次(录入数据) */
export interface WorkingCondition {
  id: string;
  name: string;
  createdAt: number;
  /** 基准库温 ℃ */
  baseTempC: number;
  /** 基准相对湿度 % */
  baseHumidity: number;
  /** 推演天数 */
  days: number;
  /** 日模板 */
  patterns: DayPattern[];
  /** 进货批次汇总记录 */
  inboundBatches: InboundBatch[];
}

export interface InboundBatch {
  id: string;
  /** 计划到货日(第几天, 0 起) */
  day: number;
  hour: number;
  massKg: number;
  tempC: number;
  note?: string;
}

export type DefrostType = 'electric' | 'hotgas' | 'water';
export type DefrostStrategyKind = 'scheduled' | 'onDemand';

export interface DefrostStrategy {
  id: string;
  name: string;
  kind: DefrostStrategyKind;
  /** 定时: 间隔 h; 按需: 不使用 */
  intervalHours: number;
  /** 按需触发: 风量比衰减到该阈值触发 0-1 */
  airflowTrigger: number;
  /** 除霜方式 */
  type: DefrostType;
  /** 滴水/恢复时间 min */
  drainMin: number;
}

export interface SimConfig {
  warehouseId: string;
  evaporatorId: string;
  conditionId: string;
  strategyId: string;
  /** 仿真步长 min */
  stepMin: number;
}

/** 翅片网格上的一个霜单元 */
export interface FrostCell {
  /** 厚度 m */
  thickness: number;
  /** 密度 kg/m3 */
  density: number;
  /** 累计霜质量 kg/m2 */
  massPerArea: number;
  /** 局部堵塞率 0-1 */
  blockage: number;
}

/** 除霜记录 */
export interface DefrostRecord {
  startMin: number;
  endMin: number;
  type: DefrostType;
  /** 除霜能耗 kWh */
  energyKwh: number;
  /** 除霜开始时平均霜厚 mm */
  startFrostMm: number;
  /** 融霜水量 L */
  meltWaterL: number;
  /** 触发原因 */
  trigger: 'scheduled' | 'onDemand';
}

/** 一个仿真步的快照(Worker -> 主线程) */
export interface SimSnapshot {
  /** 仿真内分钟 */
  simMin: number;
  /** 库温 ℃ */
  roomTempC: number;
  /** 相对湿度 % */
  humidity: number;
  /** 平均霜厚 mm */
  frostMm: number;
  /** 最大霜厚 mm */
  frostMaxMm: number;
  /** 平均密度 kg/m3 */
  frostDensity: number;
  /** 堵塞率 0-1 */
  blockage: number;
  /** 风量比(相对额定) 0-1 */
  airflowRatio: number;
  /** 当前风量 m3/h */
  airflowM3h: number;
  /** 制冷量 kW */
  coolingKw: number;
  /** 压缩机功率 kW */
  compressorKw: number;
  /** 风机功率 kW */
  fanKw: number;
  /** 翅片表面温度 ℃ */
  finTempC: number;
  /** 是否处于除霜/滴水 */
  mode: 'cooling' | 'defrost' | 'drain';
  /** 网格霜厚(稀疏采样, 供 3D 渲染) */
  grid: number[];
  /** 累计能耗 kWh */
  totalEnergyKwh: number;
  /** 累计除霜能耗 kWh */
  defrostEnergyKwh: number;
}

export interface SimResult {
  /** IndexedDB 主键(保存时赋值) */
  id?: string;
  config: SimConfig;
  warehouseName: string;
  evaporatorName: string;
  conditionName: string;
  strategyName: string;
  snapshots: SimSnapshot[];
  defrosts: DefrostRecord[];
  totalEnergyKwh: number;
  defrostEnergyKwh: number;
  coolingEnergyKwh: number;
  fanEnergyKwh: number;
  /** 总霜质量 kg */
  totalFrostKg: number;
  /** 除霜次数 */
  defrostCount: number;
  /** 墙钟耗时 ms */
  elapsedMs: number;
  /** 仿真步总数 */
  steps: number;
}

export interface WorkerRequest {
  type: 'run';
  warehouse: WarehouseConfig;
  evaporator: EvaporatorConfig;
  condition: WorkingCondition;
  strategy: DefrostStrategy;
  stepMin: number;
  /** 每隔 N 步回传一次快照网格(全量快照始终回传标量) */
  gridEvery: number;
}

export interface WorkerProgress {
  type: 'progress';
  percent: number;
  snapshot: SimSnapshot;
}

export interface WorkerDone {
  type: 'done';
  result: SimResult;
}

export interface WorkerError {
  type: 'error';
  message: string;
}

export type WorkerMessage = WorkerProgress | WorkerDone | WorkerError;

export interface DbRecord<T> {
  data: T;
  updatedAt: number;
}
