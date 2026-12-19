import { usePreferences } from '@/hooks/usePreferences';
import { buildAntdTheme } from '@/styles/appTheme';
import { readBuildGlobal } from '@/utils/buildGlobals';
import { history, useIntl } from '@umijs/max';
import { Alert, Button, ConfigProvider, Grid, Result, Spin, theme } from 'antd';
import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import * as mgrsModule from 'mgrs';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { markMapRender, perfEnabled } from '../MapPerf/perfStore';
import { SceneStatusBar } from './StatusBar';
import './cesium.css';
import { installNavigation, MAX_ZOOM_M, setHomePose } from './navigation';
import { nightLightsAlpha } from './nightLights';
import { renderPixelRatio } from './renderBudget';
import { observeTileFailures } from './tileFailures';

/* mgrs 互操作加固：ESM 入口是命名导出，UMD 构建挂在 default 上。
   不能写 `import { default as … } from 'mgrs'`：webpack 取的 ESM 入口没有 default 导出，生产构建直接报错 */
const mgrsForward = (position: [number, number], precision: number): string => {
  const ns = mgrsModule as unknown as Record<string, unknown>;
  const fn = (ns.forward ?? (ns.default as Record<string, unknown> | undefined)?.forward) as
    typeof mgrsModule.forward | undefined;
  return typeof fn === 'function' ? fn(position, precision) : '';
};
/** 状态栏的 MGRS 读数（1 m 精度会太长，取 10 m：五位数对，如 51R UQ 4567 8912） */
const toMgrs = (lng: number, lat: number) => {
  const raw = mgrsForward([lng, lat], 4);
  // 51RUQ45678912 → 51R UQ 4567 8912（分组显示，与军用格网参考的书写习惯一致）
  const m = /^(\d{1,2}[C-X])([A-Z]{2})(\d+)$/.exec(raw);
  if (!m) return raw;
  const half = m[3].length / 2;
  return `${m[1]} ${m[2]} ${m[3].slice(0, half)} ${m[3].slice(half)}`;
};

/** 演示页通用的 Viewer 控件配置：关闭原生动画/时间轴/信息框等（自绘 TimeDeck），保留 2D/3D 切换。
 *  天空与大气保持默认开启（省略该键即启用）：这是 Cesium「旋转的蓝色星球」观感的来源，
 *  关掉后瓦片未覆盖的区域就是一片黑幕。星空（skyBox）也保留，只是延后到瓦片铺满或空闲时再挂（见 deferSkyBox）。
 *  sceneModePicker 保留：2D/哥伦布视图切换是 Cesium 页的既有功能，按钮本身不增加加载量 */
const DEMO_VIEWER_OPTIONS: Cesium.Viewer.ConstructorOptions = {
  animation: false,
  infoBox: false,
  sceneModePicker: true,
  selectionIndicator: false,
  timeline: false,
  navigationHelpButton: false,
  navigationInstructionsInitiallyVisible: false,
  shouldAnimate: true,
  vrButton: false,
  baseLayerPicker: false,
  // 关掉多重采样抗锯齿（Cesium 默认 4 倍）：MSAA 让每帧的颜色/深度缓冲按 4 倍样本绘制再解析，
  // 是拖动、缩放时 GPU 负担的大头。边缘平滑交给下面已开启的 FXAA 后处理（单遍全屏着色，开销小得多）
  msaaSamples: 1,
};

let configured = false;
/** 是否用 ion 默认影像（需要 token 且安全上下文）；否则用无需凭据的暗色底图 */
export const shouldUseIonImagery = () => {
  const token = readBuildGlobal('CESIUM_ION_TOKEN');
  // localhost 属于安全上下文（window.isSecureContext = true），本地 dev 也能用 ion 影像；
  // http 内网部署（非 localhost）不算安全上下文，仍走免凭据底图
  const secureContext = typeof window === 'undefined' || window.isSecureContext;
  return !!token && secureContext;
};

/** 全局一次：设置 ion token（未配置时为空串）。
 *  不再挂 window.Cesium：把整个命名空间当作值使用会让打包器保留 Cesium 的全部导出（摇树失效），
 *  而仓库里没有任何插件读这个全局。各处只按 `Cesium.Xxx` 访问成员，打包器只留用到的模块 */
const configureCesium = () => {
  if (configured) return;
  configured = true;
  Cesium.Ion.defaultAccessToken = readBuildGlobal('CESIUM_ION_TOKEN');
};

/** 「夜航滤镜」OSM：标准 OSM 瓦片 + 影像层调色（压暗/降饱和）。
 *  无 token 时的底图与 ion 失败后的回落层——OSM 直连是被验证可用性最广的免凭据瓦片源，
 *  滤镜保住暗色观感（实测均值亮度 ~40）。曾在探针通过后升级 CartoDB 暗色瓦片，但 CartoDB
 *  改为要 API key 后返回「API KEY REQUIRED」水印图，升级链路已整体移除。 */
const createGradedOsmLayer = () => {
  const layer = new Cesium.ImageryLayer(
    new Cesium.OpenStreetMapImageryProvider({ url: 'https://tile.openstreetmap.org/' }),
  );
  layer.brightness = 0.42;
  layer.contrast = 1.12;
  layer.saturation = 0.55;
  layer.hue = -0.02;
  return layer;
};

/** 按需渲染（requestRenderMode）的场景只在相机、实体、瓦片变化时出帧；走 Primitive API 或改图层
 *  透明度这类 Cesium 不会自动察觉的改动，要显式请求一帧。普通连续渲染的场景调用它没有代价 */
export const requestFrame = (viewer: Cesium.Viewer | null | undefined) => {
  if (!viewer || viewer.isDestroyed()) return;
  (viewer.scene as { requestRender?: () => void } | undefined)?.requestRender?.();
};

/** 静态为主的场景（GeoHash、热力）开启按需渲染：画面没变时不出帧，空闲时 GPU/主线程几乎为零。
 *  时钟照常走（TimeDeck、onTick 不受影响），只是时钟推进本身不再触发出帧 */
export const ON_DEMAND_RENDERING: Cesium.Viewer.ConstructorOptions = {
  requestRenderMode: true,
  // 兜底：即使漏了某处显式请求，时钟每走 1 秒也会补一帧（空闲约 1 帧/秒，而不是 60）
  maximumRenderTimeChange: 1,
};

/** 按需渲染下，Entity 的增删改不会自己请求出帧：监听所有实体集合（含之后加入的数据源），
 *  有变化就请求一帧。异步三角化完成、瓦片到达由 Cesium 自己请求，不用管 */
const requestFramesOnEntityChanges = (instance: Cesium.Viewer) => {
  const nudge = () => requestFrame(instance);
  const watched = new Map<Cesium.EntityCollection, () => void>();
  const watch = (collection: Cesium.EntityCollection | undefined) => {
    if (!collection || watched.has(collection)) return;
    watched.set(collection, collection.collectionChanged.addEventListener(nudge));
  };
  const unwatch = (collection: Cesium.EntityCollection | undefined) => {
    if (!collection) return;
    watched.get(collection)?.();
    watched.delete(collection);
  };
  watch(instance.entities);
  for (let i = 0; i < instance.dataSources.length; i += 1) watch(instance.dataSources.get(i).entities);
  instance.dataSources.dataSourceAdded.addEventListener((_c, source: Cesium.DataSource) => {
    watch(source.entities);
    nudge();
  });
  instance.dataSources.dataSourceRemoved.addEventListener((_c, source: Cesium.DataSource) => {
    unwatch(source.entities);
    nudge();
  });
};

/** NASA「黑色大理石」夜间灯光（VIIRS Black Marble，NASA GIBS 免凭据 WMTS，美国政府作品属公有领域）：
 *  叠在底图之上，只在高空显示——从太空看是城市灯火勾出的海岸线与城市群，这是专业态势/数字孪生
 *  产品的标准远景；拉近到街区尺度时淡出，交还给 OSM 街道底图。瓦片只有 8 级（~600 m/像素），
 *  正好覆盖远景，近景不会再去请求它。GIBS 不可达时该层只是透明，不影响底图回落链。 */
const NIGHT_LIGHTS_URL =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';
const createNightLightsLayer = () => {
  const layer = new Cesium.ImageryLayer(
    new Cesium.UrlTemplateImageryProvider({
      url: NIGHT_LIGHTS_URL,
      maximumLevel: 8,
      credit: 'NASA Earth Observatory / NOAA NGDC — VIIRS Black Marble (NASA GIBS)',
    }),
  );
  layer.contrast = 1.15;
  layer.saturation = 0.85;
  return layer;
};
type NightLightsHandle = {
  detach: () => void;
  /** 暂时压住夜景层（不显示、不请求瓦片）；放开后按当前高度恢复 */
  hold: (on: boolean) => void;
};
/** Viewer → 夜景层句柄（创建与卸载在不同作用域） */
const nightLights = new WeakMap<Cesium.Viewer, NightLightsHandle>();
/** 叠加夜景层并按相机高度淡入淡出；alpha 为 0 时整层 show=false，近景不发任何 GIBS 请求。 */
const attachNightLights = (instance: Cesium.Viewer): NightLightsHandle => {
  const target = createNightLightsLayer();
  // 追加在顶部：回落链换底图时插在 0 号位，夜景层始终压在底图之上
  instance.imageryLayers.add(target);
  const camera = instance.camera as Cesium.Camera & { changed?: Cesium.Event; percentageChanged?: number };
  let held = false;
  if (!camera.changed?.addEventListener) {
    return {
      detach: () => {},
      hold: (on) => {
        held = on;
        if (on) target.show = false;
      },
    };
  }
  const sync = () => {
    if (instance.isDestroyed()) return;
    const height = camera.positionCartographic?.height ?? Number.POSITIVE_INFINITY;
    const alpha = held ? 0 : nightLightsAlpha(height);
    // 状态镜像到容器 dataset（e2e 与排查时读取），只在相机明显移动时写
    const host = instance.container as HTMLElement | undefined;
    if (host?.dataset) {
      host.dataset.cesiumNight = `${alpha.toFixed(2)}@${Math.round(height / 1000)}km/${instance.imageryLayers.length}`;
    }
    if (Math.abs(target.alpha - alpha) < 0.005 && target.show === alpha > 0.001) return;
    target.alpha = alpha;
    target.show = alpha > 0.001;
    requestFrame(instance);
  };
  camera.percentageChanged = Math.min(camera.percentageChanged ?? 0.5, 0.05);
  camera.changed.addEventListener(sync);
  // changed 按 5% 阈值触发，最后一小段移动可能不报；停稳时再同步一次，保证淡出到位
  camera.moveEnd?.addEventListener(sync);
  sync();
  return {
    detach: () => {
      if (instance.isDestroyed()) return;
      camera.changed?.removeEventListener(sync);
      camera.moveEnd?.removeEventListener(sync);
    },
    hold: (on) => {
      held = on;
      sync();
    },
  };
};

/** Viewer → 延后挂星空的撤销函数（卸载时取消还没触发的定时/空闲回调） */
const skyBoxDetachers = new WeakMap<Cesium.Viewer, () => void>();
/** 星空等多久没等到地球瓦片铺满也照样挂上（毫秒） */
const SKYBOX_FALLBACK_MS = 2500;
/** 星空背景延后加载。Cesium 默认的星空是 6 张 1024×1024 的 JPG（约 870 KB）拼成的立方体贴图，
 *  第一次出帧就去下载、解码、上传，和底图瓦片抢带宽，在软件渲染下还会拖慢头几帧。
 *  创建 Viewer 时先不要星空（skyBox:false 会连太阳、月亮一起去掉，这里立刻补回，画面其余部分不变），
 *  等地球瓦片第一次铺满、或 2.5 秒后浏览器空闲时再挂上默认星空。近景页（洛杉矶 20–30 公里高度）
 *  天空被大气遮住，几乎看不到星空；远景页只是星星晚一两秒出现。返回撤销函数 */
const deferSkyBox = (instance: Cesium.Viewer): (() => void) => {
  const scene = instance.scene;
  scene.sun = new Cesium.Sun();
  scene.moon = new Cesium.Moon();
  let done = false;
  let timer: number | undefined;
  let idle: number | undefined;
  let removeTileListener: (() => void) | undefined;
  const cancel = () => {
    done = true;
    if (timer !== undefined) window.clearTimeout(timer);
    if (idle !== undefined && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
    removeTileListener?.();
    removeTileListener = undefined;
  };
  const attach = () => {
    if (done) return;
    cancel();
    if (instance.isDestroyed()) return;
    scene.skyBox = Cesium.SkyBox.createEarthSkyBox();
    requestFrame(instance);
  };
  const attachWhenIdle = () => {
    if (done || idle !== undefined) return;
    if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(attach, { timeout: 1500 });
    else attach();
  };
  removeTileListener = scene.globe?.tileLoadProgressEvent?.addEventListener?.((queued: number) => {
    if (queued === 0 && scene.globe.tilesLoaded) attachWhenIdle();
  });
  timer = window.setTimeout(attachWhenIdle, SKYBOX_FALLBACK_MS);
  return cancel;
};

/** 底图可达性探测：超时/非 200 都视为不可达。
 *  挂起型网络封锁（DNS 黑洞/防火墙丢包）不会触发 XHR error 事件，等「三次失败」
 *  回落可能要一分钟起——探针把判定压到秒级。 */
const probeTile = async (url: string, timeoutMs = 5000): Promise<boolean> => {
  if (typeof AbortController === 'undefined') return false;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
};

const OSM_PROBE_URL = 'https://tile.openstreetmap.org/2/1/1.png';
type BasemapProvider = 'ion' | 'osm';
/** 各底图供应方的瓦片主机：网络层失败只计当前供应方（主机清单与 tileFailures.ts 的 TILE_HOSTS 对齐） */
const PROVIDER_HOSTS: Record<BasemapProvider, RegExp> = {
  ion: /\.cesium\.com|\.virtualearth\.net/,
  osm: /tile\.openstreetmap\.org/,
};
const OSM_DEAD_CACHE_KEY = 'cesium:osm:dead';
/** OSM 本会话已探测可达：切换三维场景时不再每次都多发一个探针请求（之后真不可达由「连续失败 3 次」兜住） */
const OSM_OK_CACHE_KEY = 'cesium:osm:ok';
const readSession = (key: string) => {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};
const writeSession = (key: string, on: boolean) => {
  try {
    if (on) sessionStorage.setItem(key, '1');
    else sessionStorage.removeItem(key);
  } catch {
    /* 忽略缓存失败 */
  }
};

/** 按像素预算设定出图像素比（renderBudget.ts）；画布尺寸变化时由 useCesiumViewer 的 ResizeObserver 重算 */
const applyRenderBudget = (instance: Cesium.Viewer) => {
  if (instance.isDestroyed()) return;
  const canvas = instance.scene?.canvas as HTMLCanvasElement | undefined;
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const ratio = renderPixelRatio(canvas?.clientWidth ?? 0, canvas?.clientHeight ?? 0, dpr);
  const scale = ratio / dpr;
  if (Math.abs(instance.resolutionScale - scale) > 0.01) instance.resolutionScale = scale;
};

/**
 * 创建演示页 Viewer。WebGL 不可用等初始化失败时返回 null，调用方渲染错误态而不是整块空白。
 * 注意：不要隐藏 cesiumWidget.creditContainer——Cesium ion 与影像/地形数据提供方的条款要求显示署名。
 */
export const createDemoViewer = (container: string | Element, options: Cesium.Viewer.ConstructorOptions = {}) => {
  configureCesium();
  try {
    const ion = shouldUseIonImagery();
    // 有 token（安全上下文）→ ion 影像；否则「夜航滤镜」OSM（免凭据、可用性最广）
    const baseLayer = ion ? undefined : createGradedOsmLayer();
    // 调用方没指定星空时延后加载默认星空（见 deferSkyBox）
    const deferSky = options.skyBox === undefined;
    const instance = new Cesium.Viewer(container, {
      ...DEMO_VIEWER_OPTIONS,
      geocoder: false,
      // 出图像素比由 applyRenderBudget 按像素预算决定（见 renderBudget.ts）：关掉浏览器推荐分辨率，
      // 让 resolutionScale 以设备像素为基准
      useBrowserRecommendedResolution: false,
      ...(baseLayer ? { baseLayer } : {}),
      ...(deferSky ? { skyBox: false as const } : {}),
      ...options,
    });
    if (deferSky) skyBoxDetachers.set(instance, deferSkyBox(instance));
    applyRenderBudget(instance);
    nightLights.set(instance, attachNightLights(instance));
    if (instance.scene.requestRenderMode) requestFramesOnEntityChanges(instance);
    // 瓦片缓存放大到 300（默认 100）：来回拖动、缩放时不再反复重拉、重建同一批地形/影像瓦片
    instance.scene.globe.tileCacheSize = 300;
    // 深色「夜海」兜底：瓦片未覆盖/加载中的区域不再是黑幕，而是与暗色底图同族的深海色
    instance.scene.globe.baseColor = Cesium.Color.fromCssColorString('#0a1a2f');
    instance.scene.globe.showGroundAtmosphere = true;
    instance.scene.postProcessStages.fxaa.enabled = true;
    if (ion) {
      // ion 真实影像统一调性：略降亮度，让发光图层压得住底图
      const layer = instance.imageryLayers.get(0);
      if (layer) layer.brightness = 0.72;
    }
    return instance;
  } catch (error) {
    console.error('Cesium Viewer init failed:', error);
    return null;
  }
};

export const CesiumInitError = () => {
  const intl = useIntl();
  return (
    <Result
      status="warning"
      title={intl.formatMessage({ id: 'error.webgl.title' })}
      subTitle={intl.formatMessage({ id: 'error.webgl.subTitle' })}
      // 三维场景起不来时给一条能用的路：二维地图展示同一批站点，不依赖 WebGL
      extra={
        <Button type="primary" onClick={() => history.push('/map/openlayers')}>
          {intl.formatMessage({ id: 'error.webgl.fallback' })}
        </Button>
      }
    />
  );
};

type UseCesiumViewerOptions = {
  /** 初始视角 [经度, 纬度, 高度(米)] */
  home?: [number, number, number];
  /** 入场视角的姿态（弧度）；缺省为正俯视。配合 home 组成该页的「定妆镜头」 */
  entry?: { heading?: number; pitch?: number; roll?: number };
  /** 关掉电影感入场（单测/截图等需要确定性视角时用） */
  instantEntry?: boolean;
  viewerOptions?: Cesium.Viewer.ConstructorOptions;
  /** Viewer 创建后执行一次（添加图层、事件等）；返回的函数在销毁前调用 */
  onReady?: (viewer: Cesium.Viewer) => void | (() => void);
};

/**
 * 六个 Cesium 场景共用的生命周期：创建、初始视角、错误态、卸载时销毁（含 onReady 注册的清理）。
 * 底图失败检测 = 引用计数单例（tileFailures.ts，网络层）+ 当前底图层的 provider errorEvent（HTTP 层）：
 * ion 连续失败静默回落 OSM，OSM 也不可达才置 basemapFailed
 * 交给 SceneStage 展示说明与重试。
 */
export const useCesiumViewer = ({
  home = [108, 35, 7_000_000],
  entry,
  instantEntry = false,
  viewerOptions,
  onReady,
}: UseCesiumViewerOptions = {}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState<Cesium.Viewer | null>(null);
  const [error, setError] = useState(false);
  /** 底图瓦片连续失败（离线/CSP 拦截/限流）时置位：SceneStage 展示可见说明与重试（F01） */
  const [basemapFailed, setBasemapFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  // home / viewerOptions 只在创建时读一次。调用方常在渲染里写内联对象字面量，若列进依赖会每次渲染
  // 重建 Viewer（连瓦片一起重拉）；放进 ref 后 effect 只需依赖 attempt，读到的仍是本次渲染的最新值。
  const createOptionsRef = useRef({ home, entry, instantEntry, viewerOptions });
  createOptionsRef.current = { home, entry, instantEntry, viewerOptions };

  useEffect(() => {
    if (!containerRef.current) return undefined;
    setBasemapFailed(false);
    const { home: target, entry: entryPose, instantEntry: instant, viewerOptions: options } = createOptionsRef.current;
    const instance = createDemoViewer(containerRef.current, options);
    if (!instance) {
      setError(true);
      return undefined;
    }
    // 电影感入场：先在高处落位，再缓动推近到定妆镜头（高度约 2.6 倍起步，缓入缓出 2.2 秒）
    const destination = Cesium.Cartesian3.fromDegrees(...target);
    const orientation = {
      heading: entryPose?.heading ?? 0,
      pitch: entryPose?.pitch ?? Cesium.Math.toRadians(-90),
      roll: entryPose?.roll ?? 0,
    };
    // dev 诊断：相机落位镜像到舞台 DOM 的 dataset（跨世界可读，视角问题可量化核对）
    const stageEl = containerRef.current;
    const mirrorCamera = () => {
      if (!stageEl || instance.isDestroyed()) return;
      const carto = instance.camera.positionCartographic;
      if (!carto) return; // 测试 mock 相机可能没有该属性
      stageEl.dataset.cesiumCam = `${Cesium.Math.toDegrees(carto.latitude).toFixed(2)},${Cesium.Math.toDegrees(
        carto.longitude,
      ).toFixed(2)},${Math.round(carto.height / 1000)}km`;
      stageEl.dataset.cesiumEntryDone = '1';
    };
    if (instant) {
      instance.camera.setView({ destination, orientation });
      mirrorCamera();
    } else {
      // 近景页（定妆镜头低于夜景淡入下限，如洛杉矶 20–80 公里）：入场从 600 多公里高空推近，
      // 夜景层本来会在这 2 秒里全显、请求一批 GIBS 瓦片又马上淡出，白白和街道底图抢带宽。
      // 入场期间压住夜景层，飞完（或被打断）再按高度恢复；之后用户拉远照样能看到夜景
      const night = nightLightsAlpha(target[2]) === 0 ? nightLights.get(instance) : undefined;
      night?.hold(true);
      const release = () => night?.hold(false);
      instance.camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(target[0], target[1], target[2] * 2.6 + 600_000),
        orientation,
      });
      instance.camera.flyTo({
        destination,
        orientation,
        duration: 2.2,
        easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
        complete: release,
        cancel: release,
      });
    }
    // 本页定妆镜头 + 统一镜头手感（缩放上下限、双击推近、主页按钮回本页初始视角）
    setHomePose(instance, { destination, orientation });
    // 区域场景按初始高度的 6 倍封顶（至少 300 公里）；全国、全球视角的场景本来就很高，上限自然放宽
    const removeNavigation = installNavigation(instance, {
      maxHeight: Math.min(MAX_ZOOM_M, Math.max(target[2] * 6, 300_000)),
    });
    // 相机落位镜像（moveEnd）：入场飞行、页面级 zoomTo/进场镜头、用户拖动后都会刷新
    instance.camera.moveEnd.addEventListener(mirrorCamera);
    // 截图与验收用：地球瓦片全部到位时在舞台 DOM 上标记（CI 的软件渲染要十几秒才铺满）
    const removeTileProgress = instance.scene.globe?.tileLoadProgressEvent?.addEventListener?.((queued: number) => {
      if (stageEl) stageEl.dataset.cesiumTiles = queued === 0 && instance.scene.globe.tilesLoaded ? '1' : '0';
    });
    // 窗口/侧栏变化后按新尺寸重算像素预算（初始布局完成前 clientWidth 可能为 0，这里也会补上）
    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => applyRenderBudget(instance));
    resizeObserver?.observe(stageEl);
    // 窗口拖到另一块屏（DPR 变了而 CSS 尺寸没变）ResizeObserver 不触发：监听当前 DPR 的媒体查询，
    // 变化后重算并换成新 DPR 的查询
    let dprQuery: MediaQueryList | undefined;
    const budgeted = instance;
    function onDprChange() {
      applyRenderBudget(budgeted);
      dprQuery?.removeEventListener?.('change', onDprChange);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprQuery.addEventListener?.('change', onDprChange);
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      dprQuery.addEventListener?.('change', onDprChange);
    }
    /* 底图链路（状态机）：
     * - ion（有 token + 安全上下文）：失败 3 次 → 静默回落「夜航滤镜」OSM
     * - osm-graded（默认）：OSM 探针不可达或失败 3 次 → 置 basemapFailed，页面给出底图不可用提示。
     *   不再用免 Key 的高德公共瓦片兜底：高德要求带 Key 调用，且瓦片是 GCJ-02 坐标，与业务图层有偏移 */
    let tileFailures = 0;
    let provider: BasemapProvider = shouldUseIonImagery() ? 'ion' : 'osm';
    // dev 诊断手柄：控制台读 window.__cesiumStage；同时镜像到舞台 DOM 的 dataset（跨世界可读）
    const debug: {
      provider: BasemapProvider;
      probes: Record<string, boolean>;
      tileFailures: number;
      swaps: string[];
      entryDone: boolean;
    } = { provider, probes: {}, tileFailures: 0, swaps: [], entryDone: instant };
    const mirrorDebug = () => {
      if (stageEl) {
        stageEl.dataset.cesiumProvider = debug.provider;
        stageEl.dataset.cesiumSwaps = debug.swaps.join(',') || undefined;
        stageEl.dataset.cesiumTileFailures = String(debug.tileFailures);
      }
    };
    if (process.env.NODE_ENV === 'development') {
      (window as unknown as Record<string, unknown>).__cesiumStage = debug;
    }
    mirrorDebug();
    /* 瓦片失败的两路信号汇入同一个状态机（onTileFailure）：
     * - 全局 fetch/XHR 观察（tileFailures.ts）：网络层失败（离线、CSP 拦截、连接被重置），带 URL；
     *   只计当前底图供应方的主机，换层后旧层在途请求的失败不污染新层的计数
     * - 当前底图层 imageryProvider.errorEvent：HTTP 层失败（429 限流、403、5xx），XHR 的 error 事件看不到它们。
     *   网络层失败（无状态码）两路都会报，这里跳过以免重复计数。注意 ImageryLayer 自身的 errorEvent
     *   只在 provider 异步创建失败时触发，不报瓦片失败。换层时监听随层迁移 */
    let detachProviderErrors: (() => void) | undefined;
    // 状态机依赖下方的换层函数，而换层又要给新层挂监听：先占位，定义完换层后再赋值（监听调用时读取当前绑定）
    let onTileFailure: () => void = () => undefined;
    const watchProviderErrors = (layer: Cesium.ImageryLayer | undefined) => {
      detachProviderErrors?.();
      detachProviderErrors = layer?.imageryProvider?.errorEvent?.addEventListener?.(
        (tileError: Cesium.TileProviderError) => {
          const status = (tileError?.error as { statusCode?: number } | undefined)?.statusCode;
          if (typeof status === 'number' && status > 0) onTileFailure();
        },
      );
    };
    const swapBaseLayer = (reason: string, layer: Cesium.ImageryLayer) => {
      tileFailures = 0;
      debug.swaps.push(reason);
      mirrorDebug();
      try {
        instance.imageryLayers.remove(instance.imageryLayers.get(0), true);
        instance.imageryLayers.add(layer, 0);
        watchProviderErrors(layer);
        requestFrame(instance);
      } catch {
        setBasemapFailed(true);
      }
    };
    const swapToGradedOsm = (reason: string) => {
      provider = 'osm';
      debug.provider = provider;
      swapBaseLayer(reason, createGradedOsmLayer());
    };
    onTileFailure = () => {
      if (instance.isDestroyed()) return;
      tileFailures += 1;
      debug.tileFailures = tileFailures;
      mirrorDebug();
      if (tileFailures < 3) return;
      if (provider === 'ion') {
        swapToGradedOsm('tile-errors:3');
        return;
      }
      // 「可达」的缓存作废：下次进页重新探测
      writeSession(OSM_OK_CACHE_KEY, false);
      setBasemapFailed(true);
    };
    if (provider === 'osm' && process.env.NODE_ENV !== 'test') {
      // OSM 可达 / 不可达都缓存到本会话，避免每次进页都等探针、多发请求
      if (readSession(OSM_DEAD_CACHE_KEY)) {
        setBasemapFailed(true);
      } else if (readSession(OSM_OK_CACHE_KEY)) {
        debug.probes.osm = true;
      } else {
        void probeTile(OSM_PROBE_URL).then((osmOk) => {
          debug.probes.osm = osmOk;
          if (osmOk) writeSession(OSM_OK_CACHE_KEY, true);
          if (!osmOk && !instance.isDestroyed() && provider === 'osm') {
            writeSession(OSM_DEAD_CACHE_KEY, true);
            setBasemapFailed(true);
          }
        });
      }
    }
    const stopObserving = observeTileFailures((url) => {
      if (PROVIDER_HOSTS[provider].test(url)) onTileFailure();
    });
    const onRejection = (event: PromiseRejectionEvent) => {
      if (event.reason instanceof Cesium.RequestErrorEvent) {
        event.preventDefault();
      }
    };
    window.addEventListener('unhandledrejection', onRejection);
    watchProviderErrors(instance.imageryLayers?.get(0));
    // ?perf=1 时记录真实渲染帧（requestRenderMode 下空闲不出帧，所以按 postRender 计，而不是按 rAF）
    const onPostRender = () => markMapRender('cesium', performance.now());
    const perfOn = perfEnabled() && Boolean(instance.scene?.postRender);
    if (perfOn) instance.scene.postRender.addEventListener(onPostRender);
    const teardown = (cleanup?: () => void) => {
      if (perfOn && !instance.isDestroyed()) instance.scene.postRender.removeEventListener(onPostRender);
      resizeObserver?.disconnect();
      dprQuery?.removeEventListener?.('change', onDprChange);
      stopObserving();
      if (!instance.isDestroyed()) instance.camera.moveEnd.removeEventListener(mirrorCamera);
      removeTileProgress?.();
      nightLights.get(instance)?.detach();
      skyBoxDetachers.get(instance)?.();
      window.removeEventListener('unhandledrejection', onRejection);
      detachProviderErrors?.();
      removeNavigation();
      cleanup?.();
      if (!instance.isDestroyed()) instance.destroy();
    };
    let cleanup: (() => void) | undefined;
    try {
      const result = onReadyRef.current?.(instance);
      cleanup = typeof result === 'function' ? result : undefined;
    } catch (readyError) {
      // 页面 onReady 抛错：effect 还没返回清理函数，若直接抛出，viewer、瓦片观察的引用计数与
      // unhandledrejection 监听都会泄漏。这里先照常拆除，再把异常打到控制台并进入错误态
      teardown();
      console.error('Cesium scene onReady failed:', readyError);
      setViewer(null);
      setError(true);
      return undefined;
    }
    setViewer(instance);
    return () => teardown(cleanup);
    // 只在挂载与显式重试时创建（attempt 由 retry 递增）；home / viewerOptions 经 createOptionsRef 读取
  }, [attempt]);

  const retry = () => {
    // 用户点「重试」就是认为网络已经好了：清掉「OSM 不可达」的会话缓存，重新探测，否则会立刻再次判失败
    writeSession(OSM_DEAD_CACHE_KEY, false);
    writeSession(OSM_OK_CACHE_KEY, false);
    setAttempt((n) => n + 1);
  };
  return { containerRef, viewer, error, basemapFailed, retry };
};

/* ---------------------------------- 经纬网格 ---------------------------------- */

/** 视野密度驱动的网格步长（度）：保证两轴各 ≤ 20 条线 */
const gridStepFor = (spanDeg: number) => {
  const steps = [30, 15, 10, 5, 2, 1, 0.5, 0.25, 0.1];
  return steps.find((s) => spanDeg / s <= 20) ?? 0.05;
};

/**
 * 经纬网格（graticule）：PolylineCollection 贴虚拟高度画线，视野变化（moveEnd）后按
 * 当前跨度选步长重建。赤道与本初子午线略亮。HUD 的一部分，由 SceneStage 挂载。
 */
export const addGraticule = (viewer: Cesium.Viewer) => {
  const collection = new Cesium.PolylineCollection();
  viewer.scene.primitives.add(collection);
  const rebuild = () => {
    if (viewer.isDestroyed()) return;
    collection.removeAll();
    const rect = viewer.camera.computeViewRectangle();
    if (!rect) return;
    const south = Math.max(-89, Cesium.Math.toDegrees(rect.south));
    const north = Math.min(89, Cesium.Math.toDegrees(rect.north));
    const west = Cesium.Math.toDegrees(rect.west);
    const east = Cesium.Math.toDegrees(rect.east);
    const step = gridStepFor(Math.max(east - west, north - south));
    const materialOf = (major: boolean) =>
      Cesium.Material.fromType(Cesium.Material.ColorType, {
        color: Cesium.Color.fromCssColorString(major ? 'rgba(255,255,255,0.30)' : 'rgba(255,255,255,0.12)'),
      });
    for (let lng = Math.ceil(west / step) * step; lng <= east; lng += step) {
      collection.add({
        positions: Cesium.Cartesian3.fromDegreesArray([lng, south, lng, north]),
        width: 1,
        material: materialOf(Math.abs(lng % (step * 6)) < 1e-6),
      });
    }
    for (let lat = Math.ceil(south / step) * step; lat <= north; lat += step) {
      collection.add({
        positions: Cesium.Cartesian3.fromDegreesArray([west, lat, east, lat]),
        width: 1,
        material: materialOf(Math.abs(lat % (step * 6)) < 1e-6),
      });
    }
    requestFrame(viewer);
  };
  viewer.camera.moveEnd.addEventListener(rebuild);
  rebuild();
  return () => {
    viewer.camera.moveEnd.removeEventListener(rebuild);
    if (!viewer.isDestroyed()) viewer.scene.primitives.remove(collection);
    requestFrame(viewer);
  };
};

/* ---------------------------------- 场景舞台 ---------------------------------- */

export type SceneKpi = {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'success' | 'warning' | 'danger';
};

/** 舞台内 antd 组件的暗色主题（主色沿用站点令牌，只换算法与面板底色） */
export const SCENE_THEME = {
  algorithm: theme.darkAlgorithm,
  token: { colorBgElevated: '#101b2b', colorBgContainer: '#0d1726' },
};

/**
 * 地图上深色叠加层（时间轴等）用的 antd 主题。只叠 darkAlgorithm 不够：全站浅色主题给按钮、分段控件
 * 写了组件级 token（轨道底色、文字色），嵌套的 ConfigProvider 会继承下来，结果倍速选中项黑底黑字、播放键看不见。
 * 这里与全站暗色主题用同一份 buildAntdTheme('realDark')，组件 token 一并换成暗色。
 */
export const useSceneTheme = () => {
  const { prefs } = usePreferences();
  return useMemo(() => {
    const dark = buildAntdTheme('realDark', prefs);
    return {
      ...dark,
      token: { ...dark.token, colorBgElevated: '#101b2b', colorBgContainer: '#0d1726' },
      components: {
        ...dark.components,
        // 玻璃条上的倍速分段：轨道半透明、选中项提亮一档，当前倍速一眼看得出
        Segmented: { ...dark.components?.Segmented, trackBg: 'rgba(255,255,255,0.06)', itemSelectedBg: '#2b4466' },
      },
    };
  }, [prefs]);
};

const KPI_TONE_CSS: Record<NonNullable<SceneKpi['tone']>, string> = {
  default: 'var(--scene-ink)',
  success: '#52c41a',
  warning: '#faad14',
  danger: '#ff4d4f',
};

/**
 * 六场景统一舞台：整幅场景 + 玻璃面板槽位 + HUD（罗盘/比例尺/坐标读出/经纬网格开关）。
 * 槽位约定（全部叠加在场景之上）：
 * - title/kpis：左上场景标识与实时指标；actions：右上动作工具条
 * - panels：左列面板（编成/目标列表）；rightPanels：右列面板（事件流/详情）
 * - legend：左下图例；timeDeck：底部时间轴（TimeDeck）；children 保留给Alert等旧内容
 * 设计语言见 cesium.css 的 .scene-panel / .scene-chip 玻璃拟态，颜色随 antd 主题令牌。
 */
export const SceneStage = ({
  containerRef,
  viewer,
  error,
  basemapFailed,
  onRetryBasemap,
  title,
  kpis,
  actions,
  panels,
  rightPanels,
  legend,
  timeDeck,
  children,
  style,
}: {
  containerRef: React.RefObject<HTMLDivElement | null>;
  viewer: Cesium.Viewer | null;
  error: boolean;
  /** 底图瓦片连续加载失败（useCesiumViewer 检测） */
  basemapFailed?: boolean;
  onRetryBasemap?: () => void;
  /** 场景名（左上） */
  title?: ReactNode;
  /** 实时指标芯片（左上标题下方） */
  kpis?: SceneKpi[];
  /** 右上动作工具条 */
  actions?: ReactNode;
  /** 左列面板 */
  panels?: ReactNode;
  /** 右列面板 */
  rightPanels?: ReactNode;
  /** 左下图例 */
  legend?: ReactNode;
  /** 底部时间轴（TimeDeck） */
  timeDeck?: ReactNode;
  children?: ReactNode;
  style?: CSSProperties;
}) => {
  const intl = useIntl();
  const { sm } = Grid.useBreakpoint();
  const [graticuleOn, setGraticuleOn] = useState(false);
  const removeGraticuleRef = useRef<(() => void) | undefined>(undefined);

  // 经纬网格开关
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return undefined;
    if (graticuleOn) {
      removeGraticuleRef.current = addGraticule(viewer);
      return () => {
        removeGraticuleRef.current?.();
        removeGraticuleRef.current = undefined;
      };
    }
    return undefined;
  }, [viewer, graticuleOn]);

  if (error) return <CesiumInitError />;

  /* 舞台固定为暗色「作战台」配色，不跟随站点亮/暗主题：专业三维 GIS 与数字孪生产品的叠加层
     一律深色（场景本身是夜海底图，白玻璃面板压在上面对比刺眼、读数发灰）。
     面板内的 antd 组件经嵌套 ConfigProvider 切到暗色算法，与玻璃面板同色系 */
  const stage = (
    <div className="cesium-stage" style={style}>
      <div ref={containerRef} className="absolute inset-0" />
      {!viewer && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Spin size="large" />
        </div>
      )}
      {viewer && basemapFailed && (
        // 窄屏铺满舞台宽度、重试按钮放到正文下方：w-fit 加右侧按钮在 ~300px 舞台上会把正文列挤成零宽（每行一个字母竖排）
        <div className="absolute inset-x-3 top-3 z-20 sm:inset-x-0 sm:mx-auto sm:w-fit" style={{ maxWidth: '92%' }}>
          <Alert
            type="warning"
            showIcon
            closable
            className="shadow-md"
            message={intl.formatMessage({ id: 'cesium.basemapFailed.title' })}
            description={
              <>
                {intl.formatMessage({ id: 'cesium.basemapFailed.desc' })}
                {!sm && (
                  <div className="mt-2">
                    <Button size="small" onClick={onRetryBasemap}>
                      {intl.formatMessage({ id: 'cesium.basemapFailed.retry' })}
                    </Button>
                  </div>
                )}
              </>
            }
            action={
              sm && (
                <Button size="small" onClick={onRetryBasemap}>
                  {intl.formatMessage({ id: 'cesium.basemapFailed.retry' })}
                </Button>
              )
            }
          />
        </div>
      )}
      {/* 左上：场景标识 + KPI 芯片 */}
      {(title || kpis?.length) && (
        <div className="scene-corner scene-corner-tl">
          {title && <div className="scene-title">{title}</div>}
          {kpis?.length ? (
            <div className="scene-kpis">
              {kpis.map((kpi) => (
                <span key={kpi.label} className="scene-chip" data-tour="scene-kpi">
                  <span className="scene-chip-label">{kpi.label}</span>
                  <span className="scene-chip-value" style={{ color: kpi.tone ? KPI_TONE_CSS[kpi.tone] : undefined }}>
                    {kpi.value}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
      {actions && (
        <div className="scene-corner scene-corner-tr">
          <div className="scene-actions">{actions}</div>
        </div>
      )}
      {/* 左列：面板区在上（可滚动）、图例压在列尾。图例曾单独锚在左下角，
          海空态势的长编成树与 8 行图例互相覆盖 */}
      {(panels || legend) && (
        <div className="scene-corner scene-corner-l">
          {panels && <div className="scene-corner-panels">{panels}</div>}
          {legend && <div className="scene-corner-legend">{legend}</div>}
        </div>
      )}
      {rightPanels && <div className="scene-corner scene-corner-r">{rightPanels}</div>}
      {timeDeck && <div className="scene-timedeck-slot">{timeDeck}</div>}
      <SceneStatusBar
        viewer={viewer}
        graticuleOn={graticuleOn}
        onToggleGraticule={() => setGraticuleOn((v) => !v)}
        toMgrs={toMgrs}
      />
      {children}
    </div>
  );

  return <ConfigProvider theme={SCENE_THEME}>{stage}</ConfigProvider>;
};

/** 与全站语义色一致的 Cesium 颜色 */
export const cesiumColor = (css: string, alpha = 1) => Cesium.Color.fromCssColorString(css).withAlpha(alpha);
