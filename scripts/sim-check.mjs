// Node 侧仿真校验: 物理关系单调性、霜厚-风量耦合、一周推演耗时
// 用法: node scripts/sim-check.mjs
import { build } from 'esbuild';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const outDir = resolve(root, 'node_modules/.sim-cache');
mkdirSync(outDir, { recursive: true });
const entry = resolve(outDir, 'bundle.mjs');

await build({
  entryPoints: [
    resolve(root, 'src/sim/engine.ts'),
    resolve(root, 'src/sim/physics.ts'),
    resolve(root, 'src/data/defaults.ts'),
  ],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outdir: outDir,
  logLevel: 'warning',
});

const enginePath = resolve(outDir, 'sim/engine.js');
const defaultsPath = resolve(outDir, 'data/defaults.js');
const { SimulationEngine, GRID_N } = await import(pathToFileURL(enginePath).href);
const { defaultWarehouse, defaultEvaporator, defaultCondition, defaultStrategies } = await import(
  pathToFileURL(defaultsPath).href
);
const physicsPath = resolve(outDir, 'sim/physics.js');
const physics = await import(pathToFileURL(physicsPath).href);

let failures = 0;
function assert(cond, label, extra = '') {
  if (cond) console.log(`  PASS  ${label} ${extra}`);
  else {
    failures++;
    console.error(`  FAIL  ${label} ${extra}`);
  }
}

// ---------- 1. 风量-堵塞关系 ----------
console.log('\n[1] 霜厚/堵塞 -> 风量衰减关系');
const ev = defaultEvaporator();
const freeGap = ev.finSpacingMm / 1000 - ev.finThicknessMm / 1000;
const k = ev.coilResistanceK;
const q0 = physics.airflowRatio(0, k);
assert(Math.abs(q0 - 1) < 1e-9, 'β=0 时风量比 q=1(设计工况自洽)', `q=${q0.toFixed(4)}`);
let monotonic = true;
let prev = 2;
const table = [];
for (const beta of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
  const q = physics.airflowRatio(beta, k);
  const deltaMm = (beta * freeGap) / 2 * 1000; // β=2δ/gap => δ
  table.push({ beta, deltaMm: deltaMm.toFixed(2), q: q.toFixed(3) });
  if (q >= prev) monotonic = false;
  prev = q;
}
assert(monotonic, '风量随堵塞率单调下降');
assert(physics.airflowRatio(0.92, k) < 0.25, 'β=0.92 时风量低于额定 25%', `q=${physics.airflowRatio(0.92, k).toFixed(3)}`);
console.table(table);
// 与霜厚的直接对应
const bAt = (mm) => physics.cellBlockage(mm / 1000, freeGap);
assert(Math.abs(bAt(1) - 2 / (freeGap * 1000)) < 1e-9, '单元堵塞率 β=2δ/自由间隙 几何关系正确');
console.log(`  自由间隙 ${(freeGap * 1000).toFixed(2)} mm; 霜厚 1mm -> β=${(bAt(1) * 100).toFixed(1)}%, 2mm -> β=${(bAt(2) * 100).toFixed(1)}%, 3.8mm -> β=${(bAt(3.8) * 100).toFixed(1)}%`);

// ---------- 2. 湿空气与沉积 ----------
console.log('\n[2] 湿空气物理');
const pvNeg = physics.satVaporPressurePa(-28);
assert(pvNeg > 0 && pvNeg < 611, '负温冰面饱和压力合理', `Ps(-28℃)=${pvNeg.toFixed(1)} Pa`);
const flux = physics.depositionFlux(40, -22, 0.9, -28, 1);
assert(flux > 0 && flux < 1e-4, '结霜质量通量为正且量级合理', `m″=${(flux * 3600 * 1000).toFixed(2)} g/(m²·h)`);
const fluxWarm = physics.depositionFlux(40, 5, 0.6, -28, 1);
assert(fluxWarm > flux, '高温高湿工况沉积更强(开门后霜加速)');

// ---------- 3. 一周推演 ----------
console.log('\n[3] 一周工况推演(10 min 步长)');
const wh = defaultWarehouse();
const wc = defaultCondition();
const strategies = defaultStrategies();
const summaries = [];

for (const st of strategies) {
  const engine = new SimulationEngine(wh, ev, wc, st, 10);
  const t0 = performance.now();
  const out = engine.run({ gridEvery: 6 });
  const elapsed = performance.now() - t0;
  const snaps = out.snapshots;

  // 冷却区间内霜厚单调(除霜之间)
  let frostMono = true;
  let lastFrost = -1;
  let inCooling = true;
  for (const s of snaps) {
    if (s.mode !== 'cooling') {
      inCooling = false;
      continue;
    }
    if (!inCooling) {
      lastFrost = -1;
      inCooling = true;
    }
    if (s.frostMm < lastFrost - 1e-6) frostMono = false;
    lastFrost = s.frostMm;
  }
  assert(frostMono, `[${st.name}] 冷却段霜厚单调增长`);

  const maxBlock = Math.max(...snaps.map((s) => s.blockage));
  const minQ = Math.min(...snaps.map((s) => s.airflowRatio));
  const maxFrost = Math.max(...snaps.map((s) => s.frostMm));
  const qAtMaxFrost = snaps.find((s) => s.frostMm === maxFrost)?.airflowRatio ?? 0;
  // 风量与堵塞一致性: q 完全由 β 决定
  let consistent = true;
  for (const s of snaps) {
    if (Math.abs(physics.airflowRatio(s.blockage, k) - s.airflowRatio) > 1e-12) consistent = false;
  }
  assert(consistent, `[${st.name}] 快照风量与堵塞率严格满足耦合公式`);
  assert(elapsed < 120000, `[${st.name}] 推演耗时 < 120s`, `${elapsed.toFixed(0)} ms`);
  assert(out.defrosts.length > 0, `[${st.name}] 发生除霜`, `${out.defrosts.length} 次`);
  assert(minQ < 0.95, `[${st.name}] 风量出现可见衰减`, `minQ=${minQ.toFixed(3)}`);

  summaries.push({
    strategy: st.name,
    elapsedMs: Math.round(elapsed),
    defrosts: out.defrosts.length,
    maxFrostMm: maxFrost.toFixed(2),
    maxBlockPct: (maxBlock * 100).toFixed(1),
    minAirflow: minQ.toFixed(3),
    qAtMaxFrost: qAtMaxFrost.toFixed(3),
    totalKwh: Math.round(snaps.at(-1).totalEnergyKwh),
    defrostKwh: Math.round(snaps.at(-1).defrostEnergyKwh),
    coolingKwh: Math.round(out.coolingEnergyKwh),
    fanKwh: Math.round(out.fanEnergyKwh),
    avgRoomTemp: (snaps.reduce((a, s) => a + s.roomTempC, 0) / snaps.length).toFixed(1),
  });
}
console.table(summaries);

// ---------- 4. 网格空间不均匀性 ----------
console.log('\n[4] 翅片网格结霜分布');
const engine = new SimulationEngine(wh, ev, wc, strategies[0], 10);
const out = engine.run({ gridEvery: 999999 });
const last = out.snapshots.at(-1);
assert(last.grid.length === 0 || last.grid.length === GRID_N, '稀疏网格快照长度正确');
const withGrid = out.snapshots.find((s) => s.grid.length === GRID_N);
if (withGrid) {
  const front = withGrid.grid.slice(0, 10);
  const back = withGrid.grid.slice(-10);
  const frontAvg = front.reduce((a, b) => a + b, 0) / 10;
  const backAvg = back.reduce((a, b) => a + b, 0) / 10;
  assert(frontAvg > backAvg, '迎风侧霜厚大于深处管排', `front=${frontAvg.toFixed(3)}mm back=${backAvg.toFixed(3)}mm`);
}

// ---------- 5. 步长敏感性 ----------
console.log('\n[5] 步长敏感性(5/10/20 min)');
const ref = new SimulationEngine(wh, ev, wc, strategies[0], 10).run({ gridEvery: 999999 });
for (const step of [5, 20]) {
  const r = new SimulationEngine(wh, ev, wc, strategies[0], step).run({ gridEvery: 999999 });
  const eRef = ref.snapshots.at(-1).totalEnergyKwh;
  const e = r.snapshots.at(-1).totalEnergyKwh;
  const diff = Math.abs(e - eRef) / eRef;
  assert(diff < 0.08, `步长 ${step}min 与 10min 周能耗偏差 < 8%`, `${(diff * 100).toFixed(2)}%`);
}

console.log(`\n${failures === 0 ? '✅ 全部校验通过' : `❌ ${failures} 项失败`}`);
process.exit(failures === 0 ? 0 : 1);
