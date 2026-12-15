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
  test.describe.configure({ mode: 'serial', timeout: 600_000 });

  test('八页截图和帧率', async ({ page }) => {
    mkdirSync(OUT, { recursive: true });
    await signIn(page);
    const rows: string[] = [
      '页面\t首个画布(ms)\t静止帧率中位\t静止最低5%\t拖动帧率中位\t拖动最低5%\t长任务数\t最长任务(ms)',
    ];
    for (const [name, path] of PAGES) {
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
      const started = Date.now();
      await navigate(page, path);
      const canvas = page.locator('main canvas, .ant-layout-content canvas').first();
      await canvas.waitFor({ state: 'visible', timeout: 60_000 }).catch(() => undefined);
      const firstCanvas = Date.now() - started;
      // Cesium 等进场镜头结束；2D 等瓦片
      await page
        .waitForFunction(() => document.querySelector('[data-cesium-entry-done="1"]') !== null, undefined, {
          timeout: 45_000,
        })
        .catch(() => undefined);
      await page.waitForTimeout(path.includes('cesium') ? 8_000 : 4_000);
      await page.screenshot({ path: join(OUT, `${name}.png`) });

      const sample = (ms: number) =>
        page.evaluate(
          (duration) =>
            new Promise<number[]>((resolve) => {
              const gaps: number[] = [];
              let last = performance.now();
              const end = last + duration;
              const tick = (now: number) => {
                gaps.push(now - last);
                last = now;
                if (now < end) requestAnimationFrame(tick);
                else resolve(gaps);
              };
              requestAnimationFrame(tick);
            }),
          ms,
        );
      const fps = (gaps: number[]) => {
        const sorted = [...gaps].sort((a, b) => a - b);
        const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] || NaN;
        return [1000 / at(0.5), 1000 / at(0.95)].map((v) => v.toFixed(1));
      };
      const idle = fps(await sample(5_000));
      const box = await canvas.boundingBox().catch(() => null);
      let drag = ['', ''];
      if (box) {
        const cx = box.x + box.width / 2;
        const cy = box.y + box.height / 2;
        const dragging = sample(5_000);
        await page.mouse.move(cx, cy);
        await page.mouse.down();
        for (let i = 0; i < 40; i += 1) {
          await page.mouse.move(cx + Math.sin(i / 4) * 200, cy + Math.cos(i / 4) * 120, { steps: 2 });
        }
        await page.mouse.up();
        drag = fps(await dragging);
      }
      const longTasks = await page.evaluate(() => (window as unknown as { __lt: number[] }).__lt ?? []);
      rows.push(
        [name, firstCanvas, ...idle, ...drag, longTasks.length, Math.round(Math.max(0, ...longTasks))].join('\t'),
      );
    }
    writeFileSync(join(OUT, 'perf.tsv'), `${rows.join('\n')}\n`);
    expect(rows.length).toBe(PAGES.length + 1);
  });
});
