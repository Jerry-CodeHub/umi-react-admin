import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, navigate, signIn, test } from './fixtures';

/**
 * 地图八页截图与粗测帧率（只在 map-shots 工作流里跑：MAP_SHOTS=1 时才执行，平时整组跳过）。
 * CI 没有显卡，Cesium 走软件渲染：截图用来看布局和数据是否到位，帧率只用于同一环境下改前改后的相对对比，
 * 不代表真实设备上的体验。
 */
const OUT = process.env.MAP_SHOTS_DIR ?? 'map-shots';
const PAGES = [
  ['amap', '/map/amap'],
  ['openlayers', '/map/openlayers'],
  ['cesium-geohash', '/map/cesium/geohash'],
  ['cesium-direction', '/map/cesium/direction'],
  ['cesium-heatmap', '/map/cesium/heatmap'],
  ['cesium-trajectory', '/map/cesium/trajectory'],
  ['cesium-select', '/map/cesium/select'],
  ['cesium-situation', '/map/cesium/situation'],
] as const;

test.describe('地图截图', () => {
  test.skip(!process.env.MAP_SHOTS, '只在 map-shots 工作流里跑');
  // 每页一个用例、各自限时：一页卡住不拖垮其余几页。每页的帧率写成一行 <name>.tsv，工作流再拼成 perf.tsv
  test.describe.configure({ timeout: 300_000 });

  for (const [name, path] of PAGES) {
    test(name, async ({ page }) => {
      mkdirSync(OUT, { recursive: true });
      await signIn(page);
      await page.evaluate(() => {
        const w = window as unknown as { __lt: number[] };
        w.__lt = [];
        try {
          new PerformanceObserver((list) => list.getEntries().forEach((e) => w.__lt.push(e.duration))).observe({
            type: 'longtask',
          });
        } catch {
          /* 不支持就留空 */
        }
      });
      // 诊断：按域名统计瓦片等请求的状态码，和控制台报错一起落盘，查三维底图为什么没铺上
      const net = new Map<string, number>();
      page.on('response', (res) => {
        const key = `${new URL(res.url()).host} ${res.status()}`;
        net.set(key, (net.get(key) ?? 0) + 1);
      });
      const failedUrls: string[] = [];
      page.on('requestfailed', (req) => {
        const key = `${new URL(req.url()).host} FAILED ${req.failure()?.errorText ?? ''}`;
        net.set(key, (net.get(key) ?? 0) + 1);
        if (failedUrls.length < 12) failedUrls.push(`${req.resourceType()} ${req.url().slice(0, 160)}`);
      });
      const consoleErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error' || msg.type() === 'warning') consoleErrors.push(msg.text().slice(0, 300));
      });
      // 与显卡无关的指标：主线程 JS 耗时（CDP Performance 指标），软件渲染慢不影响它
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      const metrics = async () => {
        const { metrics: list } = await cdp.send('Performance.getMetrics');
        return Object.fromEntries(list.map((m) => [m.name, m.value])) as Record<string, number>;
      };
      const started = Date.now();
      await navigate(page, path);
      const canvas = page.locator('main canvas, .ant-layout-content canvas').first();
      await canvas.waitFor({ state: 'visible', timeout: 45_000 }).catch(() => undefined);
      const firstCanvas = Date.now() - started;
      // Cesium 等进场镜头结束；2D 等瓦片
      await page
        .waitForFunction(() => document.querySelector('[data-cesium-entry-done="1"]') !== null, undefined, {
          timeout: path.includes('cesium') ? 30_000 : 1_000,
        })
        .catch(() => undefined);
      // Cesium 再等地球瓦片铺满（软件渲染很慢），最多 60 秒；等不到也照拍，表里会看得出
      if (path.includes('cesium'))
        await page
          .waitForFunction(() => document.querySelector('[data-cesium-tiles="1"]') !== null, undefined, {
            timeout: 60_000,
          })
          .catch(() => undefined);
      await page.waitForTimeout(path.includes('cesium') ? 3_000 : 4_000);
      await page.screenshot({ path: join(OUT, `${name}.png`) });
      const tilesFlag = await page.evaluate(() =>
        document.querySelector('[data-cesium-tiles]')?.getAttribute('data-cesium-tiles'),
      );
      writeFileSync(
        join(OUT, `${name}.net.txt`),
        [
          `tiles flag: ${tilesFlag ?? 'none'}`,
          ...[...net].sort().map(([k, v]) => `${k}\t${v}`),
          '--- failed',
          ...failedUrls,
          '--- console',
          ...consoleErrors.slice(0, 40),
        ].join('\n'),
      );

      // 软件渲染下一帧可能很久：采样按墙钟时间截止，不等 rAF 回来
      const sample = (ms: number) =>
        page.evaluate(
          (duration) =>
            new Promise<number[]>((resolve) => {
              const gaps: number[] = [];
              let last = performance.now();
              const tick = (now: number) => {
                gaps.push(now - last);
                last = now;
                requestAnimationFrame(tick);
              };
              requestAnimationFrame(tick);
              setTimeout(() => resolve(gaps), duration);
            }),
          ms,
        );
      const fps = (gaps: number[]) => {
        const sorted = [...gaps].sort((a, b) => a - b);
        const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] || NaN;
        return [1000 / at(0.5), 1000 / at(0.95)].map((v) => v.toFixed(1));
      };
      const m0 = await metrics();
      const idle = fps(await sample(4_000));
      const m1 = await metrics();
      const box = await canvas.boundingBox().catch(() => null);
      let drag = ['', ''];
      if (box) {
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        const dragging = sample(4_000);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        for (let i = 0; i < 30; i += 1) {
          await page.mouse.move(cx + Math.sin(i / 4) * 200, cy + Math.cos(i / 4) * 120, { steps: 2 });
        }
        await page.mouse.up();
        drag = fps(await dragging);
      }
      const m2 = await metrics();
      // 滚轮缩放：先放大 6 格再缩小 6 格，量这 3 秒里的主线程 JS 耗时
      let m3 = m2;
      let m4 = m2;
      if (box) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        m3 = await metrics();
        const zoomStart = Date.now();
        for (let i = 0; i < 12; i += 1) {
          await page.mouse.wheel(0, i < 6 ? -240 : 240);
          await page.waitForTimeout(120);
        }
        await page.waitForTimeout(Math.max(0, 3_000 - (Date.now() - zoomStart)));
        m4 = await metrics();
      }
      // 悬停：不按键在地图上来回移动 3 秒（悬停拾取、提示卡片的开销），量主线程 JS 耗时
      let m5 = m4;
      let m6 = m4;
      if (box) {
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        await page.mouse.move(cx, cy);
        m5 = await metrics();
        const hoverStart = Date.now();
        for (let i = 0; Date.now() - hoverStart < 3_000; i += 1) {
          await page.mouse.move(cx + Math.sin(i / 5) * 260, cy + Math.cos(i / 7) * 160, { steps: 3 });
          await page.waitForTimeout(30);
        }
        m6 = await metrics();
      }
      const perSec = (a: Record<string, number>, b: Record<string, number>, key: string) =>
        b.Timestamp > a.Timestamp ? (((b[key] ?? 0) - (a[key] ?? 0)) * 1000) / (b.Timestamp - a.Timestamp) : NaN;
      const bytes = await page.evaluate(() => {
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
        const sum = (f: (e: PerformanceResourceTiming) => boolean) =>
          Math.round(entries.filter(f).reduce((n, e) => n + (e.encodedBodySize || 0), 0) / 1024);
        return {
          js: sum((e) => e.initiatorType === 'script' || /\.js(\?|$)/.test(e.name)),
          data: sum((e) => e.name.includes('/data/map/')),
        };
      });
      const cpuRow = [
        name,
        bytes.js,
        bytes.data,
        perSec(m0, m1, 'ScriptDuration').toFixed(0),
        perSec(m1, m2, 'ScriptDuration').toFixed(0),
        perSec(m3, m4, 'ScriptDuration').toFixed(0),
        perSec(m1, m2, 'TaskDuration').toFixed(0),
        perSec(m5, m6, 'ScriptDuration').toFixed(0),
        ((m6.JSHeapUsedSize ?? 0) / 1048576).toFixed(0),
      ];
      writeFileSync(join(OUT, `${name}.cpu`), `${cpuRow.join('\t')}\n`);
      const longTasks = await page.evaluate(() => (window as unknown as { __lt: number[] }).__lt ?? []);
      const row = [name, firstCanvas, ...idle, ...drag, longTasks.length, Math.round(Math.max(0, ...longTasks))];
      writeFileSync(join(OUT, `${name}.tsv`), `${row.join('\t')}\n`);
      expect(row.length).toBe(8);
    });
  }
});
