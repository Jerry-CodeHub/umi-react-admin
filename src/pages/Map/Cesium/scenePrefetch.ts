/**
 * 三维场景的预取：路由 chunk + 页面数据。
 *
 * - 进入场景壳（Layout）就开始取当前场景的数据，和场景 chunk 的下载、解析并行，
 *   不再等 5 MB 的场景 chunk 跑完、页面挂载后才发请求；
 * - 鼠标移到场景条某一项上就取那一项（chunk + 数据），点下去时多半已经到位；
 * - 停在某个场景几秒后，浏览器空闲时依次取其余场景，一次只取一个，不和当前页抢网络和主线程；
 * - 一进场景壳就预连底图瓦片主机和 Cesium 静态资源 CDN（DNS + TLS 握手提前做完）。
 *
 * 数据加载函数本身是模块级 Promise 缓存（整个会话只下载、解码一次），这里重复调用没有代价。
 * chunk 名与 umi 生成的路由懒加载一致（.umi/core/route.tsx 里的 webpackChunkName），
 * 打包器把两处 import() 合成同一个 chunk，不会多出一份。
 */
import { loadAis } from '../Shared/aisData';
import { loadCells } from '../Shared/cellData';
import { loadDrive } from '../Shared/driveData';
import { loadUsDensity } from '../Shared/usGridData';

interface ScenePrefetch {
  page: () => Promise<unknown>;
  data: () => Promise<unknown>;
}

export const SCENE_PREFETCH: Record<string, ScenePrefetch> = {
  '/map/cesium/geohash': {
    page: () => import(/* webpackChunkName: "p__Map__Cesium__GeoHash" */ './GeoHash'),
    data: loadUsDensity,
  },
  '/map/cesium/direction': {
    page: () => import(/* webpackChunkName: "p__Map__Cesium__Direction" */ './Direction'),
    data: loadAis,
  },
  '/map/cesium/heatmap': {
    page: () => import(/* webpackChunkName: "p__Map__Cesium__Heatmap" */ './Heatmap'),
    data: loadCells,
  },
  '/map/cesium/trajectory': {
    page: () => import(/* webpackChunkName: "p__Map__Cesium__Trajectory" */ './Trajectory'),
    data: () => Promise.all([loadDrive(), loadCells()]),
  },
  '/map/cesium/select': {
    page: () => import(/* webpackChunkName: "p__Map__Cesium__BoxSelect" */ './BoxSelect'),
    data: loadCells,
  },
  '/map/cesium/situation': {
    page: () => import(/* webpackChunkName: "p__Map__Cesium__Situation" */ './Situation'),
    data: loadAis,
  },
};

/** 路径末尾的斜杠不算 */
const sceneOf = (path: string) => SCENE_PREFETCH[path.replace(/\/+$/, '')];

type NetworkInformationLike = { saveData?: boolean; effectiveType?: string };
/** 省流量模式、2G 网络不做投机预取（用户点进去时照常加载） */
export const canPrefetch = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  return !connection?.saveData && !/(^|-)2g$/.test(connection?.effectiveType ?? '');
};

/** 预取失败不报错：页面自己加载时会重试并展示错误（加载函数失败后会清掉缓存） */
const quietly = (start: () => Promise<unknown>) => {
  try {
    return start().then(
      () => undefined,
      () => undefined,
    );
  } catch {
    return Promise.resolve();
  }
};

/** 取某个场景的数据（当前场景用：页面 chunk 由路由自己加载） */
export const prefetchSceneData = (path: string) => {
  const scene = sceneOf(path);
  return scene ? quietly(scene.data) : Promise.resolve();
};

const pagesStarted = new Set<string>();
/** 取某个场景的 chunk 和数据；同一场景的 chunk 只发起一次 */
export const prefetchScene = (path: string) => {
  const key = path.replace(/\/+$/, '');
  const scene = SCENE_PREFETCH[key];
  if (!scene) return Promise.resolve();
  const tasks = [quietly(scene.data)];
  if (!pagesStarted.has(key)) {
    pagesStarted.add(key);
    tasks.push(quietly(scene.page));
  }
  return Promise.all(tasks).then(() => undefined);
};

type IdleHandle = { cancel: () => void };
const whenIdle = (fn: () => void): IdleHandle => {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(fn, { timeout: 5000 });
    return { cancel: () => window.cancelIdleCallback(id) };
  }
  const id = setTimeout(fn, 200);
  return { cancel: () => clearTimeout(id) };
};

/** 停留多久后才开始空闲预取：让当前场景的瓦片、入场镜头先跑完 */
export const IDLE_PREFETCH_DELAY_MS = 4000;

/**
 * 停在 current 场景 delayMs 后，浏览器空闲时依次预取其余场景（按场景条顺序，一次一个）。
 * 返回取消函数：离开地图组或换场景时调用，已发出的请求照常完成并进缓存。
 */
export const prefetchScenesWhenIdle = (current: string, delayMs = IDLE_PREFETCH_DELAY_MS) => {
  if (!canPrefetch()) return () => undefined;
  const self = current.replace(/\/+$/, '');
  const queue = Object.keys(SCENE_PREFETCH).filter((path) => path !== self);
  let cancelled = false;
  let pending: IdleHandle | undefined;
  const next = () => {
    pending = undefined;
    const path = queue.shift();
    if (cancelled || !path) return;
    void prefetchScene(path).then(() => {
      if (!cancelled && queue.length) pending = whenIdle(next);
    });
  };
  const timer = setTimeout(() => {
    if (!cancelled) pending = whenIdle(next);
  }, delayMs);
  return () => {
    cancelled = true;
    clearTimeout(timer);
    pending?.cancel();
  };
};

/** 底图瓦片主机（OSM「夜航滤镜」底图，免凭据产线的默认底图，见 CesiumViewer/index.tsx） */
const TILE_ORIGIN = 'https://tile.openstreetmap.org';
const preconnected = new Set<string>();

/** Cesium Workers / Assets 走 CDN 时（GitHub Pages 产线，config/staticCdn.ts）的源；自托管时为空 */
export const cesiumAssetOrigin = (base: string = typeof CESIUM_BASE_URL === 'string' ? CESIUM_BASE_URL : '') => {
  try {
    const url = new URL(base);
    return url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
};

/**
 * 提前和三维场景马上要用的跨域主机建连（rel=preconnect，只做 DNS + TCP + TLS，不下载任何东西）：
 * 场景 chunk 还在下载、解析时就把握手做完，第一批瓦片和 Worker 脚本少等一两个往返。
 * 瓦片与 Worker 都是 CORS 请求，所以带 crossorigin。每个源只加一次。
 */
export const preconnectSceneHosts = (origins: readonly string[] = [TILE_ORIGIN, cesiumAssetOrigin()]) => {
  if (typeof document === 'undefined') return;
  for (const origin of origins) {
    if (!origin || preconnected.has(origin)) continue;
    preconnected.add(origin);
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    link.crossOrigin = 'anonymous';
    document.head.append(link);
  }
};
