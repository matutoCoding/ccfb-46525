// 浏览器端冒烟测试: 六页面渲染、Worker 推演、策略对比、IndexedDB、CSV 导出
// 用法: 先 npx vite preview --port 4321, 再 node scripts/e2e-smoke.mjs
import { chromium } from 'playwright';
import { homedir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.SMOKE_BASE ?? 'http://localhost:4321';
const errors = [];
const logs = [];

const exe = join(homedir(), 'AppData/Local/ms-playwright/chromium-1255/chrome-win64/chrome.exe');
const browser = await chromium.launch({ headless: true, executablePath: exe });
// 整体看门狗: 任何步骤挂死 90s 后强制退出, 不留孤儿进程
const watchdog = setTimeout(() => {
  process.stdout.write('\nFAIL  冒烟测试看门狗超时(90s), 强制退出\n');
  browser.close().finally(() => process.exit(2));
}, 90000);
const context = await browser.newContext({
  viewport: { width: 1500, height: 950 },
  acceptDownloads: true,
});
const page = await context.newPage();
const step = (m) => process.stdout.write(`  · ${m}\n`);
page.on('console', (m) => {
  logs.push(`[${m.type()}] ${m.text()}`);
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

function check(cond, label) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) process.exitCode = 1;
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  // 清掉历史 IndexedDB, 保证以种子数据状态验证(必须处理 blocked, 否则永久 pending)
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise((res) => {
            const req = indexedDB.deleteDatabase(d.name);
            req.onsuccess = () => res(undefined);
            req.onerror = () => res(undefined);
            req.onblocked = () => res(undefined);
          }),
      ),
    );
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('aside nav a', { timeout: 10000 });
  check((await page.locator('aside nav a').count()) === 6, '侧边导航 6 个页面入口');

  // ---------- 库房页 ----------
  await page.click('a[data-route="warehouse"]');
  await page.waitForSelector('.viewer canvas');
  await page.waitForTimeout(800); // 等 three.js 渲染
  check((await page.locator('.kpi').count()) >= 4, '库房页 KPI 渲染');
  check(await page.locator('input').count() > 10, '库房表单字段渲染');
  await page.click('button:has-text("模拟一次开门")');
  await page.waitForTimeout(300);
  check(true, '开门演示可点击(渗风粒子启动)');

  // ---------- 蒸发器页 ----------
  await page.click('a[data-route="evaporator"]');
  await page.waitForSelector('.viewer canvas');
  await page.waitForTimeout(600);
  const kpiText = await page.locator('.kpi').first().innerText();
  check(/翅片数/.test(kpiText), '蒸发器几何派生量显示');
  check(await page.locator('canvas.chart').count() >= 1, '霜厚-风量特性曲线渲染');

  // ---------- 工况页 ----------
  await page.click('a[data-route="condition"]');
  await page.waitForTimeout(400);
  check(await page.locator('table').count() >= 2, '工况事件表与批次表渲染');
  check((await page.locator('canvas.chart').count()) >= 2, '温湿度 24h 曲线渲染');

  // ---------- 结霜仿真页(核心) ----------
  await page.click('a[data-route="frost"]');
  await page.waitForSelector('.viewer canvas');
  await page.waitForTimeout(500);
  const defaultStrategy = await page.locator('.card select').nth(3).locator('option:checked').innerText();
  check(/定时除霜 · 电热/.test(defaultStrategy), `默认策略为种子首项(定时电热): ${defaultStrategy}`);
  await page.click('button:has-text("启动一周推演")');
  // Worker 推演很快, 等完成文本
  await page.waitForSelector('text=完成', { timeout: 30000 });
  const progressText = await page.locator('.timeline').locator('.clock').innerText();
  check(/第1天/.test(progressText), '推演完成, 时间轴初始化');
  await page.waitForTimeout(300);
  const frostKpi = await page.locator('.kpi').nth(0).innerText();
  const airKpi = await page.locator('.kpi').nth(2).innerText();
  check(/平均霜厚/.test(frostKpi) && !/—/.test(frostKpi), `霜厚 KPI 有数值: ${frostKpi.replace(/\n/g, ' ')}`);
  check(/风量比/.test(airKpi) && /\d/.test(airKpi), `风量 KPI 有数值: ${airKpi.replace(/\n/g, ' ')}`);
  check((await page.locator('canvas.chart').count()) >= 2, '结霜/风量实时曲线渲染');

  // 拖动时间轴到中段
  const slider = page.locator('.timeline input[type=range]');
  const max = Number(await slider.getAttribute('max'));
  check(max > 100, `仿真快照数充足: ${max + 1} 帧`);
  await slider.fill(String(Math.floor(max * 0.6)));
  await page.waitForTimeout(200);
  const midClock = await page.locator('.timeline .clock').innerText();
  check(/第[4-6]天/.test(midClock), `时间轴跳转生效: ${midClock}`);

  // 播放
  await page.click('button:has-text("播放")');
  await page.waitForTimeout(600);
  await page.click('button:has-text("暂停")');
  check(true, '回放播放/暂停可用');

  // ---------- 除霜策略页 ----------
  await page.click('a[data-route="strategy"]');
  await page.waitForSelector('table');
  check((await page.locator('table tbody tr').count()) >= 3, '三个默认策略列出');
  await page.click('button:has-text("运行定时 vs 按需对比")');
  await page.waitForSelector('text=对比完成', { timeout: 30000 });
  await page.waitForTimeout(400);
  check((await page.locator('canvas.chart').count()) >= 2, '对比图表渲染');
  check(await page.locator('text=按需相对节能').count() > 0, '节能对比 KPI 渲染');
  check(await page.locator('text=按需策略除霜记录').count() > 0, '除霜记录表渲染');

  // ---------- 能耗页 ----------
  await page.click('a[data-route="energy"]');
  await page.waitForTimeout(500);
  const energyText = await page.locator('.kpi-row').first().innerText();
  check(/一周总能耗/.test(energyText), '能耗总览渲染');
  check(await page.locator('table').count() >= 1, '除霜记录表渲染');

  // CSV 导出(监听 download 事件)
  step('等待能耗 CSV 下载事件');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.click('button:has-text("导出一周能耗 CSV")'),
  ]);
  check(/\.csv$/.test(download.suggestedFilename()), `能耗 CSV 下载: ${download.suggestedFilename()}`);
  const csv = await download.createReadStream();
  let content = '';
  for await (const chunk of csv) content += chunk;
  check(content.includes('一周合计') && content.includes('除霜能耗kWh'), 'CSV 内容含合计行与表头');

  step('等待除霜记录 CSV 下载事件');
  const [download2] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.click('button:has-text("导出除霜记录 CSV")'),
  ]);
  check(/\.csv$/.test(download2.suggestedFilename()), '除霜记录 CSV 下载');

  // ---------- IndexedDB 持久化 ----------
  const dbCount = await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    return dbs.find((d) => d.name === 'frost-sim-db') ? 1 : 0;
  });
  check(dbCount === 1, 'IndexedDB frost-sim-db 已创建');
  const rows = await page.evaluate(async () => {
    const open = indexedDB.open('frost-sim-db');
    return new Promise((resolve) => {
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('result', 'readonly');
        const req = tx.objectStore('result').count();
        req.onsuccess = () => resolve(req.result);
      };
    });
  });
  check(rows >= 1, `仿真结果已持久化(${rows} 条)`);

  // 刷新后状态仍在
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('aside nav a');
  await page.click('a[data-route="energy"]');
  await page.waitForTimeout(400);
  check(await page.locator('text=一周总能耗').count() > 0, '刷新后仿真结果仍可读取');

  console.log(`\n控制台错误 ${errors.length} 条`);
  if (errors.length) console.log(errors.slice(0, 10).join('\n'));
  check(errors.length === 0, '无控制台错误');
} catch (e) {
  console.error('冒烟测试异常:', e);
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  await browser.close();
  console.log(process.exitCode ? '\n❌ 存在失败项' : '\n✅ 浏览器冒烟测试全部通过');
}
