/**
 * OpenLayers：全国监测站地图（无需 Key）。
 * 交互取自同类产品里真正好用的部分（调研见 docs/map-benchmark.md）：
 * - 降饱和的浅色 / 中性暗色底图（OSM + 滤镜，无需 Key），状态色不再和杂色底图抢眼；
 * - 按状态分段的环形聚合点：全国视图一眼看出哪一簇里有故障站；
 * - 左侧异常优先的站点列表，悬停 / 点击与地图双向联动；J / K 在异常站之间跳转，Esc 关闭；
 * - 选中站画出监测覆盖圈并统计圈内邻站；故障站带脉冲光环（减少动态效果时改为静态外环）；
 * - 异常密度热力、比例尺、鼠标坐标、全屏；
 * - 视图状态写回地址栏，复制链接即分享同一画面。
 */
import DemoPage from '@/components/DemoPage';
import { DEVICE_STATUS_CSS } from '@/constants/semantic';
import { useApi } from '@/hooks/useApi';
import { useChartTheme } from '@/hooks/useChartTheme';
import { useEnums } from '@/hooks/useEnums';
import { listAllDevices } from '@/services/ops';
import type { Device } from '@/services/types';
import { AimOutlined, CloseOutlined, LinkOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { App, Button, Card, Segmented, Space, Switch, Tooltip, theme } from 'antd';
import Feature, { type FeatureLike } from 'ol/Feature';
import Map from 'ol/Map';
import Overlay from 'ol/Overlay';
import View from 'ol/View';
import { FullScreen, MousePosition, ScaleLine, defaults as defaultControls } from 'ol/control';
import { createStringXY } from 'ol/coordinate';
import { boundingExtent, getCenter } from 'ol/extent';
import Point from 'ol/geom/Point';
import { circular } from 'ol/geom/Polygon';
import HeatmapLayer from 'ol/layer/Heatmap';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import 'ol/ol.css';
import { fromLonLat, toLonLat } from 'ol/proj';
import { getVectorContext } from 'ol/render';
import Cluster from 'ol/source/Cluster';
import VectorSource from 'ol/source/Vector';
import { Circle, Fill, Stroke, Style } from 'ol/style';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StationList } from '../components/StationList';
import {
  CoordinatePrecisionNotice,
  StationCard,
  StatusFilterBar,
  StatusLegend,
  type StatusFilter,
} from '../components/StationUi';
import { countByStatus, coverageKm, neighboursWithin, stepAnomaly, triageSort } from '../components/stationGeo';
import { createBasemapSource } from './basemaps';
import { clusterStyle } from './clusterStyle';
import './openlayers.css';
import { parseViewState, roundShareCenter, serializeViewState, type Basemap } from './viewState';

/** 单站点样式：故障在最上、离线其次、在线垫底（密集处少数红点不被几百个绿点盖住） */
const STATUS_Z_INDEX: Record<string, number> = { online: 1, offline: 2, fault: 3 };
const pointStyle = (dark: boolean) =>
  Object.fromEntries(
    Object.entries(DEVICE_STATUS_CSS).map(([status, color]) => [
      status,
      new Style({
        image: new Circle({
          radius: status === 'online' ? 5 : 6.5,
          fill: new Fill({ color }),
          stroke: new Stroke({ color: dark ? '#141821' : '#fff', width: 1.5 }),
        }),
        zIndex: STATUS_Z_INDEX[status],
      }),
    ]),
  ) as Record<Device['status'], Style>;
const POINT_STYLES = { light: pointStyle(false), dark: pointStyle(true) };

/** 聚合距离（像素）：全国视图 800+ 站聚成几十簇；放大到城市级（站距 > 1km）自然散开 */
const CLUSTER_DISTANCE = 40;
/** 定位到单站时的缩放：城市级，周边站点已散开，覆盖圈完整可见 */
const FOCUS_ZOOM = 11;
const CHINA_CENTER = [108.5, 34.5];

/** 异常密度热力的权重：只看「问题集中在哪里」，在线站几乎不贡献热度 */
// OL 10 的热力图层走 WebGL；没有 WebGL 的浏览器（远程桌面、关了硬件加速）里一旦显示它，
// 整张地图的渲染循环都会卡住，所以先探测，不支持就不建这一层
const supportsWebGL = () => {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
};

const HEAT_WEIGHT: Record<Device['status'], number> = { fault: 1, offline: 0.6, online: 0.04 };

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export default function OpenLayersPage() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const enums = useEnums();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const { dark } = useChartTheme();
  const { data: devices } = useApi(listAllDevices);

  // 地址栏 → 初始视图（只在挂载时读一次；之后由地图状态单向写回）
  const [initial] = useState(() => parseViewState(window.location.search));
  const defaultBasemap: Basemap = dark ? 'dark' : 'light';
  const [basemap, setBasemap] = useState<Basemap | undefined>(initial.basemap);
  const activeBasemap = basemap ?? defaultBasemap;
  const [filter, setFilter] = useState<StatusFilter>(initial.status ?? 'all');
  const [heatSupported] = useState(supportsWebGL);
  const [heat, setHeat] = useState(() => heatSupported && Boolean(initial.heat));
  const [selected, setSelected] = useState<Device>();
  const [hoveredId, setHoveredId] = useState<string>();
  const [tooltip, setTooltip] = useState<string>();

  const containerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map>(undefined);
  const pointsRef = useRef<VectorSource>(undefined);
  const highlightRef = useRef<VectorSource>(undefined);
  const heatLayerRef = useRef<HeatmapLayer>(undefined);
  const popupOverlayRef = useRef<Overlay>(undefined);
  const tooltipOverlayRef = useRef<Overlay>(undefined);
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const faultCoordsRef = useRef<number[][]>([]);

  const filtered = useMemo(
    () => (devices ?? []).filter((device) => filter === 'all' || device.status === filter),
    [devices, filter],
  );
  const chinaExtent = useMemo(
    () => (devices?.length ? boundingExtent(devices.map((d) => fromLonLat([d.lng, d.lat]))) : undefined),
    [devices],
  );
  // 与选中站坐标完全重合的其它站（粗化坐标下同一网格）：详情卡里列出，否则地图上点不到它们
  const colocated = useMemo(
    () =>
      selected
        ? triageSort(filtered.filter((d) => d.id !== selected.id && d.lng === selected.lng && d.lat === selected.lat))
        : [],
    [selected, filtered],
  );
  const neighbours = useMemo(
    () => (selected && devices ? neighboursWithin(selected, devices) : []),
    [selected, devices],
  );

  /* ---------------- 地图实例（挂载一次） ---------------- */
  useEffect(() => {
    if (!containerRef.current || !popupRef.current || !tooltipRef.current) return undefined;
    const points = new VectorSource();
    pointsRef.current = points;
    const highlight = new VectorSource();
    highlightRef.current = highlight;
    const cluster = new Cluster({ source: points, distance: CLUSTER_DISTANCE, minDistance: 14 });

    const clusterLayer = new VectorLayer({
      source: cluster,
      style: (feature: FeatureLike) => {
        const members = feature.get('features') as Feature[];
        const isDark = darkRef.current;
        if (members.length === 1) {
          const device = members[0].get('device') as Device;
          return POINT_STYLES[isDark ? 'dark' : 'light'][device.status];
        }
        return clusterStyle(countByStatus(members.map((m) => m.get('device') as Device)), isDark);
      },
    });
    const heatLayer = heatSupported
      ? new HeatmapLayer({
          source: points,
          blur: 22,
          radius: 9,
          weight: (feature) => HEAT_WEIGHT[(feature.get('device') as Device).status],
          gradient: ['rgba(255,229,143,0)', '#ffd666', '#ffa940', '#ff4d4f', '#a8071a'],
          opacity: 0.85,
          visible: false,
        })
      : undefined;
    heatLayerRef.current = heatLayer;
    const highlightLayer = new VectorLayer({ source: highlight, zIndex: 20 });
    // 三种底图外观共用一份瓦片，切换只改外层 data-basemap 上的滤镜，不重新请求
    const baseLayer = new TileLayer({ source: createBasemapSource(), className: 'ol-layer basemap-tiles' });

    const popup = new Overlay({
      element: popupRef.current,
      positioning: 'bottom-center',
      offset: [0, -14],
      stopEvent: true,
    });
    popupOverlayRef.current = popup;
    const tip = new Overlay({
      element: tooltipRef.current,
      positioning: 'bottom-center',
      offset: [0, -14],
      stopEvent: false,
    });
    tooltipOverlayRef.current = tip;

    const view = new View({
      center: fromLonLat(initial.center ?? CHINA_CENTER),
      zoom: initial.zoom ?? 4.3,
      minZoom: 3,
      maxZoom: 18,
    });
    const map = new Map({
      target: containerRef.current,
      layers: heatLayer
        ? [baseLayer, heatLayer, clusterLayer, highlightLayer]
        : [baseLayer, clusterLayer, highlightLayer],
      overlays: [popup, tip],
      controls: defaultControls({ attributionOptions: { collapsible: true, collapsed: true } }).extend([
        new ScaleLine({ className: 'ol-scale-line' }),
        new MousePosition({
          coordinateFormat: createStringXY(4),
          projection: 'EPSG:4326',
          className: 'ol-mouse-position',
          placeholder: '',
        }),
        // 全屏的是「列表 + 地图」整块（.ol-frame），而不只是地图画布
        new FullScreen({ source: (containerRef.current.closest('.ol-frame') as HTMLElement | null) ?? undefined }),
      ]),
      view,
    });

    // 故障站脉冲光环：在聚合图层之上逐帧画扩散圈。即使故障站被聚进一簇，光环也照样指出位置。
    // 「减少动态效果」每帧现读：地图打开期间切换系统设置也立即改成静态外环
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => map.render();
    motionQuery?.addEventListener?.('change', onMotionChange);
    clusterLayer.on('postrender', (event) => {
      const coords = faultCoordsRef.current;
      if (coords.length === 0) return;
      const still = Boolean(motionQuery?.matches);
      const ctx = getVectorContext(event);
      const phase = still ? 0.55 : ((event.frameState?.time ?? 0) % 1600) / 1600;
      const style = new Style({
        image: new Circle({
          radius: 7 + phase * 16,
          stroke: new Stroke({ color: `rgba(255,77,79,${(1 - phase) * 0.75})`, width: 2 }),
        }),
      });
      ctx.setStyle(style);
      coords.forEach((coord) => ctx.drawGeometry(new Point(coord)));
      if (!still) map.render();
    });

    map.on('pointermove', (event) => {
      if (event.dragging) return;
      const feature = map.forEachFeatureAtPixel(event.pixel, (f) => f, { layerFilter: (l) => l === clusterLayer });
      (map.getTargetElement() as HTMLElement).style.cursor = feature ? 'pointer' : '';
      const members = feature?.get('features') as Feature[] | undefined;
      if (!members) {
        setTooltip(undefined);
        tip.setPosition(undefined);
        return;
      }
      setTooltip(JSON.stringify(members.map((m) => (m.get('device') as Device).id)));
      tip.setPosition(((feature as Feature).getGeometry() as Point).getCoordinates());
    });
    map.getViewport()?.addEventListener('mouseleave', () => {
      setTooltip(undefined);
      tip.setPosition(undefined);
    });

    mapRef.current = map;
    // dispose 而不是只 setTarget(undefined)：控件（全屏挂在 document 上的监听）、交互、覆盖物一并释放
    return () => {
      motionQuery?.removeEventListener?.('change', onMotionChange);
      map.dispose();
    };
    // 地图只建一次；初始视图来自挂载时的地址栏
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- 单击：簇放大 / 选站 / 空白处关闭 ---------------- */
  const select = useCallback((device: Device | undefined, fly = false) => {
    setSelected(device);
    popupOverlayRef.current?.setPosition(device ? fromLonLat([device.lng, device.lat]) : undefined);
    const map = mapRef.current;
    if (!device || !fly || !map) return;
    const view = map.getView();
    view.animate({
      center: fromLonLat([device.lng, device.lat]),
      zoom: Math.max(view.getZoom() ?? 0, FOCUS_ZOOM),
      duration: prefersReducedMotion() ? 0 : 450,
    });
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const onClick = (event: { pixel: number[] }) => {
      const feature = map.forEachFeatureAtPixel(event.pixel, (f) => (f.get('features') ? f : undefined));
      const members = feature?.get('features') as Feature[] | undefined;
      if (!members) return select(undefined);
      if (members.length === 1) return select(members[0].get('device') as Device);
      const coords = members.map((m) => (m.getGeometry() as Point).getCoordinates());
      const extent = boundingExtent(coords);
      // 簇内站点坐标完全重合（无精确坐标权限时按 0.1° 网格粗化，同格站点落在一点）：再怎么放大也分不开，
      // 直接打开最需要处理的那一个，同位置的其余站点在详情卡里列出可点
      if (extent[0] === extent[2] && extent[1] === extent[3])
        return select(triageSort(members.map((m) => m.get('device') as Device))[0]);
      // 点簇：缩放到簇内全部站点的范围；范围太小（同一栋楼的几台）就直接放大两级
      const view = map.getView();
      const duration = prefersReducedMotion() ? 0 : 450;
      if (extent[2] - extent[0] < 500 && extent[3] - extent[1] < 500)
        view.animate({ center: getCenter(extent), zoom: (view.getZoom() ?? 4) + 2, duration });
      else view.fit(extent, { padding: [80, 80, 80, 80], duration, maxZoom: 15 });
      return undefined;
    };
    map.on('singleclick', onClick);
    return () => map.un('singleclick', onClick);
  }, [select]);

  // 主题切换后点位描边和簇芯颜色跟着变
  useEffect(() => {
    mapRef.current?.getAllLayers().forEach((layer) => layer.changed());
  }, [dark]);

  useEffect(() => heatLayerRef.current?.setVisible(heat), [heat]);

  /* ---------------- 要素：按状态筛选重建 ---------------- */
  useEffect(() => {
    const source = pointsRef.current;
    if (!source) return;
    // 悬停中的点可能被这次筛选去掉：旧提示不能留在原处
    setTooltip(undefined);
    tooltipOverlayRef.current?.setPosition(undefined);
    source.clear();
    source.addFeatures(
      filtered.map((device) => new Feature({ geometry: new Point(fromLonLat([device.lng, device.lat])), device })),
    );
    faultCoordsRef.current = filtered
      .filter((device) => device.status === 'fault')
      .map((device) => fromLonLat([device.lng, device.lat]));
    mapRef.current?.render();
  }, [filtered]);

  // 当前打开的站点被筛掉了：详情卡还悬在空处，一并关掉
  useEffect(() => {
    if (selected && filter !== 'all' && selected.status !== filter) select(undefined);
  }, [filter, selected, select]);

  /* ---------------- 高亮层：覆盖圈、选中环、列表悬停环 ---------------- */
  useEffect(() => {
    const source = highlightRef.current;
    if (!source) return;
    source.clear();
    const primary = token.colorPrimary;
    if (selected) {
      const ring = circular([selected.lng, selected.lat], coverageKm(selected) * 1000, 96).transform(
        'EPSG:4326',
        'EPSG:3857',
      );
      const coverage = new Feature(ring);
      coverage.setStyle(
        new Style({
          fill: new Fill({ color: `${primary}14` }),
          stroke: new Stroke({ color: primary, width: 1.5, lineDash: [6, 6] }),
        }),
      );
      const marker = new Feature(new Point(fromLonLat([selected.lng, selected.lat])));
      marker.setStyle([
        new Style({
          image: new Circle({
            radius: 7,
            fill: new Fill({ color: DEVICE_STATUS_CSS[selected.status] }),
            stroke: new Stroke({ color: '#fff', width: 2 }),
          }),
          zIndex: 2,
        }),
        new Style({ image: new Circle({ radius: 12, stroke: new Stroke({ color: primary, width: 2.5 }) }), zIndex: 1 }),
      ]);
      source.addFeatures([coverage, marker]);
    }
    const hovered = hoveredId && hoveredId !== selected?.id ? devices?.find((d) => d.id === hoveredId) : undefined;
    if (hovered) {
      const halo = new Feature(new Point(fromLonLat([hovered.lng, hovered.lat])));
      halo.setStyle([
        new Style({
          image: new Circle({
            radius: 7,
            fill: new Fill({ color: DEVICE_STATUS_CSS[hovered.status] }),
            stroke: new Stroke({ color: '#fff', width: 2 }),
          }),
        }),
        new Style({
          image: new Circle({
            radius: 13,
            stroke: new Stroke({ color: primary, width: 2 }),
            fill: new Fill({ color: `${primary}22` }),
          }),
        }),
      ]);
      source.addFeature(halo);
    }
  }, [selected, hoveredId, devices, token.colorPrimary]);

  /* ---------------- 深链接：?focus=DEV-… 定位并打开详情卡 ---------------- */
  const focusedRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !devices || focusedRef.current) return;
    focusedRef.current = true;
    const device = initial.focus ? devices.find((item) => item.id === initial.focus) : undefined;
    if (device) {
      // 地址里同时带了排除该站的状态筛选：以定位为准
      if (filter !== 'all' && device.status !== filter) setFilter('all');
      if (!initial.center) {
        const [dLng, dLat] = initial.offset ?? [0, 0];
        map.getView().setCenter(fromLonLat([device.lng + dLng, device.lat + dLat]));
        map.getView().setZoom(initial.zoom ?? FOCUS_ZOOM);
      }
      select(device);
    } else if (!initial.center && chinaExtent) {
      map.getView().fit(chinaExtent, { padding: [40, 40, 40, 40] });
      // 链接只带了缩放：中心取全部站点的范围中心，缩放保留链接里的值
      if (initial.zoom !== undefined) map.getView().setZoom(initial.zoom);
    }
  }, [devices, chinaExtent, initial, filter, select]);

  /* ---------------- 视图状态写回地址栏 ---------------- */
  /** 写回地址栏并返回完整链接；站点数据还没到（初始视图未定）时返回 undefined，不产生过期链接 */
  const writeUrl = useCallback((): string | undefined => {
    const map = mapRef.current;
    if (!map || !focusedRef.current) return undefined;
    const view = map.getView();
    const viewCenter = view.getCenter();
    const lonLat = viewCenter ? (toLonLat(viewCenter) as [number, number]) : undefined;
    // 选中站点时只写站点编号和相对它的偏移，不写绝对中心：收件人按自己有权看到的站点坐标还原视野，
    // 链接里不出现任何站点位置；视野正停在站点上时偏移为 0，干脆不写。
    // 没有选中站点时写取整到约 1 公里的绝对中心
    let center: [number, number] | undefined;
    let offset: [number, number] | undefined;
    if (lonLat && selected) {
      const d: [number, number] = [lonLat[0] - selected.lng, lonLat[1] - selected.lat];
      if (d.some((v) => Math.abs(v) >= 0.00005)) offset = d;
    } else if (lonLat) {
      center = roundShareCenter(lonLat);
    }
    const query = serializeViewState(
      {
        focus: selected?.id,
        status: filter === 'all' ? undefined : filter,
        zoom: view.getZoom(),
        center,
        offset,
        basemap,
        heat,
      },
      defaultBasemap,
    );
    const url = `${window.location.pathname}${query}${window.location.hash}`;
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`)
      window.history.replaceState(window.history.state, '', url);
    return `${window.location.origin}${url}`;
  }, [selected, filter, basemap, heat, defaultBasemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const onMoveEnd = () => {
      writeUrl();
    };
    onMoveEnd();
    map.on('moveend', onMoveEnd);
    return () => map.un('moveend', onMoveEnd);
  }, [writeUrl]);

  /* ---------------- 键盘：J / K 异常站巡检，Esc 关闭 ---------------- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'escape' && selected) return select(undefined);
      if (key !== 'j' && key !== 'k') return undefined;
      const next = stepAnomaly(filtered, selected?.id, key === 'j' ? 1 : -1);
      if (next) {
        event.preventDefault();
        select(next, true);
      }
      return undefined;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtered, selected, select]);

  /* ---------------- 控件的无障碍名称（随语言切换） ---------------- */
  useEffect(() => {
    const root = mapRef.current?.getTargetElement();
    for (const [cls, id] of [
      ['.ol-zoom-in', 'map.zoomIn'],
      ['.ol-zoom-out', 'map.zoomOut'],
      ['.ol-full-screen button', 'map.fullscreen'],
    ] as const) {
      const button = root?.querySelector(cls);
      const label = intl.formatMessage({ id });
      button?.setAttribute('aria-label', label);
      button?.setAttribute('title', label);
    }
  }, [intl]);

  const resetView = () => {
    select(undefined);
    if (chinaExtent)
      mapRef.current
        ?.getView()
        .fit(chinaExtent, { padding: [40, 40, 40, 40], duration: prefersReducedMotion() ? 0 : 600 });
  };

  const copyLink = async () => {
    const href = writeUrl();
    if (!href) return;
    try {
      await navigator.clipboard.writeText(href);
      message.success(t('map.share.copied'));
    } catch {
      message.info(href);
    }
  };

  // 悬停提示：单站显示名称与状态，簇显示各状态数量
  const tooltipText = useMemo(() => {
    if (!tooltip || !devices) return undefined;
    const ids = new Set(JSON.parse(tooltip) as string[]);
    const members = devices.filter((d) => ids.has(d.id));
    if (members.length === 1) return `${members[0].name} · ${enums.label('deviceStatus', members[0].status)}`;
    const counts = countByStatus(members);
    const parts = (['fault', 'offline', 'online'] as const)
      .filter((status) => counts[status] > 0)
      .map((status) => `${enums.label('deviceStatus', status)} ${counts[status]}`);
    return `${t('map.stations', { count: members.length })} · ${parts.join(' / ')}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tooltip, devices, enums]);

  return (
    <DemoPage
      descriptionId="page.openlayers.desc"
      source="src/pages/Map/OpenLayers/index.tsx"
      extra={
        <>
          {devices && <StatusFilterBar devices={devices} value={filter} onChange={setFilter} />}
          <Button icon={<LinkOutlined />} onClick={copyLink} disabled={!devices}>
            {t('map.share.copy')}
          </Button>
          <Button icon={<AimOutlined />} onClick={resetView}>
            {t('map.reset')}
          </Button>
        </>
      }
    >
      {/* F12：没有精确坐标权限时明确降级说明，避免粗化后的位置被当成真实定位 */}
      <CoordinatePrecisionNotice devices={devices} />
      <Card styles={{ body: { padding: 0 } }}>
        <div className="ol-frame flex h-[calc(100vh-280px)] min-h-[480px] overflow-hidden rounded-lg bg-[var(--ant-color-bg-container)]">
          <aside className="hidden w-72 shrink-0 border-r border-[var(--ant-color-split)] md:block">
            {devices && (
              <StationList
                devices={filtered}
                selectedId={selected?.id}
                hoveredId={hoveredId}
                onHover={setHoveredId}
                onSelect={(device) => select(device, true)}
              />
            )}
          </aside>
          <div className={`ol-skin relative min-w-0 flex-1${dark ? ' ol-dark' : ''}`} data-basemap={activeBasemap}>
            <div ref={containerRef} className="absolute inset-0" />
            <div className="absolute top-3 right-3 z-10 flex flex-col items-end gap-2">
              <StatusLegend />
              <Card size="small" className="opacity-95">
                <Space orientation="vertical" size={6}>
                  <Segmented<Basemap>
                    size="small"
                    value={activeBasemap}
                    onChange={setBasemap}
                    aria-label={t('map.basemap.label')}
                    options={(['light', 'dark', 'osm'] as const).map((value) => ({
                      value,
                      label: t(`map.basemap.${value}`),
                    }))}
                  />
                  <Tooltip title={heatSupported ? undefined : t('map.heat.unsupported')}>
                    <label
                      className={`flex items-center justify-between gap-3 text-xs ${heatSupported ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
                    >
                      {t('map.heat.label')}
                      <Switch size="small" checked={heat} disabled={!heatSupported} onChange={setHeat} />
                    </label>
                  </Tooltip>
                </Space>
              </Card>
            </div>
            <div ref={tooltipRef} className="pointer-events-none">
              {tooltipText && <div className="ol-hover-tip">{tooltipText}</div>}
            </div>
            <div ref={popupRef}>
              {selected && (
                <Card size="small" className="shadow-lg">
                  <Button
                    type="text"
                    size="small"
                    icon={<CloseOutlined />}
                    className="float-right -mt-1 -mr-1"
                    onClick={() => select(undefined)}
                    aria-label={t('common.close')}
                  />
                  <StationCard device={selected} />
                  <div className="mt-1 text-xs text-[var(--ant-color-text-tertiary)]">
                    {t('map.coverage', {
                      km: coverageKm(selected),
                      count: neighbours.length,
                      anomalies: neighbours.filter((n) => n.device.status !== 'online').length,
                    })}
                  </div>
                  {colocated.length > 0 && (
                    <div className="mt-2 border-t border-[var(--ant-color-split)] pt-1.5 text-xs">
                      <div className="mb-0.5 text-[var(--ant-color-text-tertiary)]">
                        {t('map.colocated', { count: colocated.length })}
                      </div>
                      <div className="flex max-h-24 flex-col items-start overflow-y-auto">
                        {colocated.map((d) => (
                          <Button key={d.id} type="link" size="small" className="h-auto px-0" onClick={() => select(d)}>
                            {d.name} · {enums.label('deviceStatus', d.status)}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              )}
            </div>
          </div>
        </div>
      </Card>
    </DemoPage>
  );
}
