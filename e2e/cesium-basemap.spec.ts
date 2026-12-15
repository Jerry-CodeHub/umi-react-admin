import { expect, navigate, signIn, test } from './fixtures';

/**
 * F01 回归：正式构建中六个 Cesium 场景的底图真实可加载（connect-src 已放行），
 * 且瓦片失败时出现可见说明与重试，而不是静默留下无地理参照的业务图层。
 * Cesium 无 ion token 时用「夜航滤镜」OSM（标准瓦片 + 影像调色），OSM 不可达再兜底高德——
 * OSM 是常态链路，要验证真实加载。OpenLayers 页的瓦片走 <img>（img-src），一并核对。
 */

const CESIUM_ROUTES = [
  '/map/cesium/geohash',
  '/map/cesium/direction',
  '/map/cesium/heatmap',
  '/map/cesium/trajectory',
  '/map/cesium/select',
  '/map/cesium/situation',
];

const TILE_HOSTS = /tile\.openstreetmap\.org/;

for (const path of CESIUM_ROUTES) {
  test(`Cesium 底图瓦片真实加载：${path}`, async ({ page, health }) => {
    await signIn(page);
    const tiles: string[] = [];
    page.on('response', (response) => {
      if (TILE_HOSTS.test(response.url())) tiles.push(`${response.status()}`);
    });
    await navigate(page, path);
    // 软件渲染下给足时间；真实瓦片请求以网络为准，不以 canvas 存在为满足
    await expect.poll(() => tiles.length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(tiles.every((status) => status === '200')).toBe(true);
    await expect(page.locator('.cesium-widget canvas').first()).toBeVisible();
    expect(await health.csp()).toEqual([]);
    expect(health.pageErrors).toEqual([]);
  });
}

test('Cesium 远景夜间灯光（NASA GIBS）真实加载且可跨域读作纹理', async ({ page, health }) => {
  await signIn(page);
  const tiles: number[] = [];
  const log: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('gibs.earthdata.nasa.gov')) log.push(`req ${request.url().slice(-24)}`);
  });
  page.on('requestfailed', (request) => {
    if (request.url().includes('gibs.earthdata.nasa.gov')) log.push(`failed ${request.failure()?.errorText}`);
  });
  page.on('response', (response) => {
    if (!response.url().includes('gibs.earthdata.nasa.gov')) return;
    tiles.push(response.status());
    log.push(`res ${response.status()}`);
  });
  // GeoHash 定妆镜头在 5600 km：完全是夜景层
  await navigate(page, '/map/cesium/geohash');
  let nightState: string | null = null;
  try {
    await expect
      .poll(
        async () => {
          nightState = await page.locator('[data-cesium-night]').first().getAttribute('data-cesium-night');
          return tiles.filter((status) => status === 200).length;
        },
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);
  } catch {
    // 对照：换一个连续渲染的场景，看是否同样不取夜景瓦片
    const before = log.length;
    await navigate(page, '/map/cesium/situation');
    await page.waitForTimeout(15_000);
    const situationState = await page.locator('[data-cesium-night]').first().getAttribute('data-cesium-night');
    throw new Error(
      `态势页对照：新增记录 ${log.length - before} 条（${log.slice(before, before + 6).join(' | ')}），夜景层 ${situationState}。` +
        `GIBS 无成功瓦片。网络记录：${log.slice(0, 12).join(' | ') || '没有任何请求'}；夜景层（透明度@高度/层数）：${nightState}`,
    );
  }
  // WebGL 纹理需要 CORS：在页面里以 cors 模式取一块瓦片，被 CSP 或跨域拦下都会失败
  const corsOk = await page.evaluate(async () => {
    try {
      const res = await fetch(
        'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/3/3/6.png',
        { mode: 'cors' },
      );
      return res.ok;
    } catch {
      return false;
    }
  });
  expect(corsOk).toBe(true);
  expect(await health.csp()).toEqual([]);
  expect(health.pageErrors).toEqual([]);
});

test('OpenLayers 底图瓦片加载（img-src）', async ({ page, health }) => {
  await signIn(page);
  const tiles: number[] = [];
  // 三种底图都用 OSM 标准瓦片（浅色 / 暗色是 CSS 滤镜）
  page.on('response', (response) => {
    if (TILE_HOSTS.test(response.url())) tiles.push(response.status());
  });
  await navigate(page, '/map/openlayers');
  // 至少一块瓦片真正成功（200）才算加载；失败响应不计数
  await expect.poll(() => tiles.filter((status) => status === 200).length, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await health.csp()).toEqual([]);
});

test('Cesium 瓦片失败分支：两级底图全部不可达时失败可见', async ({ page }) => {
  await signIn(page);
  // 可控失败：拦截并中断 OSM 与高德兜底两条链路（模拟离线/受限网络，不伪造加载成功）。
  // 只拦前两条时高德探针在 CI 正常网络下可达（200 + ACAO *），兜底换层成功，横幅不会出现
  await page.route(/tile\.openstreetmap\.org|\.autonavi\.com/, (route) => route.abort());
  await navigate(page, '/map/cesium/geohash');
  await expect(page.getByText('底图瓦片加载失败')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /重试底图/ })).toBeVisible();
});
