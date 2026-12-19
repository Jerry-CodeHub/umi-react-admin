/**
 * OpenLayers：洛杉矶盆地蜂窝基站分析工作台（无需任何 Key）。
 * 数据：OpenCelliD 2026-10 快照里洛杉矶盆地的 23,596 个小区（CC BY-SA 4.0，见 public/data/map/DATA_SOURCES.md）。
 * 交互取自同类产品里真正好用的部分：
 * - Felt / Esri Map Viewer 的三栏布局：左筛选、中地图、右详情，底部属性表随视野刷新（T 键开关）；
 * - kepler.gl 的六边形分箱：小比例尺看密度，放大到街区级自动换成单个小区；
 * - Esri 的框选 / 圈选：选中的小区进表格、地图其余变灰，可导出 CSV / GeoJSON（带 CC BY-SA 署名）；
 * - Google 地图的地点卡片：选中小区先说是什么（运营商 · 制式 · eNB/扇区），再给事实，最后列同址小区；
 * - 视图、筛选、选中都写回地址栏，复制链接即分享同一画面。
 */
import DemoPage from '@/components/DemoPage';
import { markMapRender, perfEnabled } from '@/components/MapPerf/perfStore';
import { useChartTheme } from '@/hooks/useChartTheme';
import {
  BorderOutlined,
  CompressOutlined,
  DragOutlined,
  ExpandOutlined,
  FullscreenOutlined,
  GatewayOutlined,
  TableOutlined,
} from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { App, Button, Result, Space, Spin, Tooltip, theme } from 'antd';
import { ScaleLine } from 'ol/control';
import { shiftKeyOnly } from 'ol/events/condition';
import type { Extent } from 'ol/extent';
import Feature, { type FeatureLike } from 'ol/Feature';
import Point from 'ol/geom/Point';
import Polygon, { circular } from 'ol/geom/Polygon';
import { DragBox, Draw, KeyboardPan, defaults as defaultInteractions } from 'ol/interaction';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import Map from 'ol/Map';
import type MapBrowserEvent from 'ol/MapBrowserEvent';
import 'ol/ol.css';
import Overlay from 'ol/Overlay';
import { fromLonLat, toLonLat, transformExtent } from 'ol/proj';
import OSM from 'ol/source/OSM';
import VectorSource from 'ol/source/Vector';
import View from 'ol/View';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  OPERATOR_COLOR,
  RADIO_COLOR,
  cellKey,
  cellParts,
  cellStats,
  dayToIso,
  downloadText,
  filterCells,
  findCell,
  loadCells,
  operatorOf,
  radioOf,
  toCsv,
  toGeoJson,
  type CellDataset,
  type Freshness,
  type OperatorKey,
  type Radio,
} from '../Shared/cellData';
import {
  POINT_ZOOM,
  binHexagons,
  classOf,
  hexCenter,
  hexRing,
  hexSizeForZoom,
  mercatorX,
  mercatorY,
  pointToHex,
  quantileBreaks,
  type HexBin,
} from '../Shared/hexbin';
import { DataBadge, MapWorkbench, isTypingTarget } from '../Shared/MapWorkbench';
import {
  ALL_OPERATORS,
  ALL_RADIOS,
  parseWorkbenchState,
  serializeWorkbenchState,
  type Basemap,
  type ColorBy,
} from '../Shared/workbenchState';
import { CellPanel } from './CellPanel';
import { CellTable } from './CellTable';
import { FilterPanel, radioName, useOperatorName } from './FilterPanel';
import { OlNav, zoomMapBy } from './OlNav';
import { buildPointGrid, nearestInGrid, pointRadius } from './pick';
import { HEX_PALETTE, coverageStyle, hexStyle, pointStyle, ringStyle, shapeStyle } from './styles';

/** 洛杉矶市中心偏南：盆地主体、长滩港、圣费尔南多谷都在首屏里 */
const LA_CENTER: [number, number] = [-118.22, 33.98];
const START_ZOOM = 9.4;
const FOCUS_ZOOM = 14;

type Tool = 'pan' | 'box' | 'polygon';

/** moveend 之后安静这么久才刷新表格和地址栏：连续滚轮缩放时不每一格都重渲染整页 */
const SETTLE_MS = 160;

/** 一种格子边长下的六边形：要素建一次，缩放来回切换时直接换上，不重新分箱 */
interface HexLayerData {
  features: Feature[];
  breaks: number[];
  byKey: globalThis.Map<string, HexBin>;
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const toggleIn = <T,>(set: ReadonlySet<T>, key: T, only: boolean, all: readonly T[]) => {
  if (only) return set.size === 1 && set.has(key) ? new Set(all) : new Set([key]);
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
};

export default function OpenLayersWorkbench() {
  const intl = useIntl();
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const opName = useOperatorName();
  const { message } = App.useApp();
  const { dark } = useChartTheme();
  const { token } = theme.useToken();
  const fmt = (n: number) => n.toLocaleString(intl.locale);

  const initial = useMemo(() => parseWorkbenchState(window.location.search), []);
  const defaultBasemap: Basemap = dark ? 'dark' : 'light';
  const [basemapPick, setBasemap] = useState<Basemap | undefined>(initial.basemap);
  const basemap = basemapPick ?? defaultBasemap;

  const [ds, setDs] = useState<CellDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [operators, setOperators] = useState<ReadonlySet<OperatorKey>>(
    () => new Set(initial.operators ?? ALL_OPERATORS),
  );
  const [radios, setRadios] = useState<ReadonlySet<Radio>>(() => new Set(initial.radios ?? ALL_RADIOS));
  const [freshness, setFreshness] = useState<Freshness>(initial.freshness ?? 'all');
  const [colorBy, setColorBy] = useState<ColorBy>(initial.colorBy ?? 'operator');
  const [selected, setSelected] = useState<number>();
  const [selection, setSelection] = useState<{ indices: number[]; shape: Polygon }>();
  // 地图默认铺满：属性表收起，框选 / 圈选或按 T 再展开
  const [tableOpen, setTableOpen] = useState(initial.table ?? false);
  const [tool, setTool] = useState<Tool>('pan');
  const [viewRows, setViewRows] = useState<number[]>([]);
  // 只记「是否已切到单个小区」，不记具体级别：缩放时不因小数级别变化重渲染整页
  const [pointMode, setPointMode] = useState((initial.zoom ?? START_ZOOM) > POINT_ZOOM);
  const [hexBreaks, setHexBreaks] = useState<number[]>();
  const [olMap, setOlMap] = useState<Map>();
  const [fullscreen, setFullscreen] = useState(false);

  const frameRef = useRef<HTMLDivElement>(null);
  const mapElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | undefined>(undefined);
  /** 悬停提示和悬停环都是 OL Overlay + 直接改 DOM：悬停时既不触发 React 渲染，也不重画地图 */
  const tipRef = useRef<{ overlay: Overlay; el: HTMLDivElement } | undefined>(undefined);
  const ringRef = useRef<{ overlay: Overlay; el: HTMLDivElement; index: number | undefined } | undefined>(undefined);
  const hexSourceRef = useRef(new VectorSource());
  const pointSourceRef = useRef(new VectorSource());
  const highlightSourceRef = useRef(new VectorSource());
  const shapeSourceRef = useRef(new VectorSource());
  const hexLayerRef = useRef<VectorLayer<VectorSource> | undefined>(undefined);
  const pointLayerRef = useRef<VectorLayer<VectorSource> | undefined>(undefined);
  /** 样式函数读的是 ref：筛选、着色、选择变化时只需 layer.changed()，不重建图层 */
  const styleRef = useRef({
    ds: undefined as CellDataset | undefined,
    colorBy,
    dark,
    selection: undefined as Set<number> | undefined,
    bins: [] as number[],
  });
  /** 六边形缓存（按格子边长），筛选变了才清空；hexSizeRef 是当前图层上的边长 */
  const hexCacheRef = useRef(new globalThis.Map<number, HexLayerData>());
  const hexSizeRef = useRef(0);

  useEffect(() => {
    loadCells().then(setDs, (error: unknown) => setLoadError(String(error)));
  }, []);

  const projected = useMemo(() => {
    if (!ds) return undefined;
    const xs = new Float64Array(ds.count);
    const ys = new Float64Array(ds.count);
    for (let i = 0; i < ds.count; i += 1) {
      xs[i] = mercatorX(ds.lon[i]);
      ys[i] = mercatorY(ds.lat[i]);
    }
    return { xs, ys };
  }, [ds]);

  const filtered = useMemo(
    () => (ds ? filterCells(ds, { operators, radios, freshness }) : []),
    [ds, operators, radios, freshness],
  );
  const totals = useMemo(
    () =>
      ds
        ? cellStats(
            ds,
            Array.from({ length: ds.count }, (_, i) => i),
          )
        : undefined,
    [ds],
  );
  const shown = useMemo(() => (ds ? cellStats(ds, filtered) : undefined), [ds, filtered]);
  const selectionSet = useMemo(() => (selection ? new Set(selection.indices) : undefined), [selection]);

  styleRef.current = { ...styleRef.current, ds, colorBy, dark, selection: selectionSet };

  // 拾取用的网格索引：只含当前筛选出的小区（与点图层一致）
  const pointGrid = useMemo(
    () => (projected ? buildPointGrid(projected.xs, projected.ys, filtered) : undefined),
    [projected, filtered],
  );

  /* ---------------- 建图（只建一次） ---------------- */
  const homeRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const target = mapElRef.current;
    if (!target) return undefined;
    const base = new TileLayer({ source: new OSM({ attributions: [] }), className: 'basemap-tiles' });

    const bbox = transformExtent([-119.4, 33.2, -117.0, 34.8], 'EPSG:4326', 'EPSG:3857');
    const view = new View({
      center: fromLonLat(initial.center ?? LA_CENTER),
      zoom: initial.zoom ?? START_ZOOM,
      minZoom: 8,
      maxZoom: 18,
      extent: bbox,
    });

    const hexLayer = new VectorLayer({
      source: hexSourceRef.current,
      maxZoom: POINT_ZOOM,
      style: (feature: FeatureLike) => {
        const s = styleRef.current;
        const palette = HEX_PALETTE[s.dark ? 'dark' : 'light'];
        const bin = feature.get('bin') as HexBin;
        return hexStyle(palette[Math.min(palette.length - 1, classOf(bin.count, s.bins))], s.dark);
      },
    });
    // 点的半径按样式函数拿到的分辨率算：缩放结束后图层本来就要按新分辨率重建，不必再额外 changed() 一次
    let styleRes = Number.NaN;
    let styleZoom = START_ZOOM;
    const pointLayer = new VectorLayer({
      source: pointSourceRef.current,
      minZoom: POINT_ZOOM,
      style: (feature: FeatureLike, resolution: number) => {
        const s = styleRef.current;
        if (!s.ds) return undefined;
        if (resolution !== styleRes) {
          styleRes = resolution;
          styleZoom = view.getZoomForResolution(resolution) ?? START_ZOOM;
        }
        const i = feature.getId() as number;
        const color = s.colorBy === 'operator' ? OPERATOR_COLOR[operatorOf(s.ds, i)] : RADIO_COLOR[radioOf(s.ds, i)];
        return pointStyle(color, s.dark, s.selection ? !s.selection.has(i) : false, styleZoom);
      },
    });
    const shapeLayer = new VectorLayer({ source: shapeSourceRef.current });
    const highlightLayer = new VectorLayer({ source: highlightSourceRef.current });
    hexLayerRef.current = hexLayer;
    pointLayerRef.current = pointLayer;

    // 悬停提示、悬停环：元素自己建，不归 React 管
    const tipEl = document.createElement('div');
    tipEl.className = 'map-wb-tip';
    const tipOverlay = new Overlay({ element: tipEl, offset: [12, 12], positioning: 'top-left', stopEvent: false });
    tipRef.current = { overlay: tipOverlay, el: tipEl };
    const ringEl = document.createElement('div');
    ringEl.className = 'ol-wb-hover-ring';
    const ringOverlay = new Overlay({ element: ringEl, positioning: 'center-center', stopEvent: false });
    ringRef.current = { overlay: ringOverlay, el: ringEl, index: undefined };

    const map = new Map({
      target,
      layers: [base, hexLayer, shapeLayer, pointLayer, highlightLayer],
      overlays: [tipOverlay, ringOverlay],
      controls: [new ScaleLine({ units: 'us' })],
      // 键盘：方向键平移交给 KeyboardPan，+ / - / = / 0 自己处理（和导航按钮同一套动画）
      interactions: defaultInteractions({ shiftDragZoom: false, keyboard: false }).extend([
        new KeyboardPan({ duration: 150 }),
      ]),
      view,
    });
    if (perfEnabled()) map.on('postrender', () => markMapRender('openlayers', performance.now()));

    // 地图可获得焦点：点一下地图后键盘就作用在地图上
    const onPointerDown = () => {
      if (document.activeElement !== target) target.focus({ preventScroll: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.target !== target) return;
      if (event.key === '+' || event.key === '=') zoomMapBy(map, 1);
      else if (event.key === '-' || event.key === '_') zoomMapBy(map, -1);
      else if (event.key === '0' || event.key === 'Home') homeRef.current();
      else return;
      event.preventDefault();
    };
    target.addEventListener('pointerdown', onPointerDown);
    target.addEventListener('keydown', onKeyDown);

    mapRef.current = map;
    setOlMap(map);
    return () => {
      target.removeEventListener('pointerdown', onPointerDown);
      target.removeEventListener('keydown', onKeyDown);
      map.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- 单个小区要素：随筛选重建 ---------------- */
  useEffect(() => {
    const source = pointSourceRef.current;
    source.clear(true);
    if (!projected) return;
    const features = filtered.map((i) => {
      const f = new Feature(new Point([projected.xs[i], projected.ys[i]]));
      f.setId(i);
      return f;
    });
    source.addFeatures(features);
  }, [filtered, projected]);

  /* ---------------- 六边形：按格子边长缓存，筛选变了才重新分箱 ---------------- */
  const applyHexSize = useCallback(
    (force = false) => {
      const map = mapRef.current;
      if (!map) return;
      const source = hexSourceRef.current;
      if (!projected || !ds) {
        source.clear(true);
        hexSizeRef.current = 0;
        return;
      }
      const size = hexSizeForZoom(map.getView().getZoom() ?? START_ZOOM);
      if (!force && size === hexSizeRef.current) return;
      let data = hexCacheRef.current.get(size);
      if (!data) {
        const bins = binHexagons(projected.xs, projected.ys, filtered, ds.op, ds.operators.length, size);
        const byKey = new globalThis.Map<string, HexBin>();
        const features = bins.map((bin) => {
          byKey.set(`${bin.q},${bin.r}`, bin);
          const f = new Feature({ geometry: new Polygon([hexRing(bin.q, bin.r, size)]) });
          f.set('bin', bin);
          return f;
        });
        const breaks = quantileBreaks(
          bins.map((b) => b.count),
          HEX_PALETTE.light.length,
        );
        data = { features, breaks, byKey };
        hexCacheRef.current.set(size, data);
      }
      hexSizeRef.current = size;
      source.clear(true);
      source.addFeatures(data.features);
      styleRef.current.bins = data.breaks;
      setHexBreaks(data.breaks);
    },
    [ds, projected, filtered],
  );
  const applyHexRef = useRef(applyHexSize);
  applyHexRef.current = applyHexSize;

  useEffect(() => {
    hexCacheRef.current.clear();
    applyHexSize(true);
  }, [applyHexSize, olMap]);

  // 着色、主题、选择变化：只让图层重画
  useEffect(() => {
    pointLayerRef.current?.changed();
    hexLayerRef.current?.changed();
  }, [colorBy, dark, selectionSet]);

  // 选中集合之外的点画在下面，避免灰点盖住彩色点；没有选择时不排序（两万个点每次重建都要排一遍）
  useEffect(() => {
    pointLayerRef.current?.setRenderOrder(
      selectionSet
        ? (a, b) => Number(selectionSet.has(a.getId() as number)) - Number(selectionSet.has(b.getId() as number))
        : null,
    );
  }, [selectionSet]);

  const legend = useMemo(
    () =>
      hexBreaks
        ? { colors: HEX_PALETTE[dark ? 'dark' : 'light'].slice(0, hexBreaks.length + 1), breaks: hexBreaks }
        : undefined,
    [hexBreaks, dark],
  );

  /* ---------------- 视野内小区（表格数据）与地址栏 ---------------- */
  const refreshView = useCallback(() => {
    const map = mapRef.current;
    if (!map || !ds) return;
    const extent = map.getView().calculateExtent(map.getSize());
    const [w, s, e, n] = transformExtent(extent, 'EPSG:3857', 'EPSG:4326');
    const rows = filtered.filter((i) => ds.lon[i] >= w && ds.lon[i] <= e && ds.lat[i] >= s && ds.lat[i] <= n);
    // 视野里的小区没变（小幅平移常见）就不换数组，表格不必重算
    setViewRows((prev) => (prev.length === rows.length && prev.every((v, k) => v === rows[k]) ? prev : rows));
    setPointMode((map.getView().getZoom() ?? START_ZOOM) > POINT_ZOOM);
  }, [ds, filtered]);

  useEffect(() => {
    refreshView();
  }, [refreshView, olMap]);

  const writeUrl = useCallback(() => {
    const map = mapRef.current;
    if (!map || !ds) return undefined;
    const view = map.getView();
    const center = view.getCenter();
    const query = serializeWorkbenchState(
      {
        cell: selected !== undefined ? cellKey(ds, selected) : undefined,
        zoom: view.getZoom(),
        center: center ? (toLonLat(center) as [number, number]) : undefined,
        operators: [...operators],
        radios: [...radios],
        freshness,
        colorBy,
        basemap: basemapPick,
        table: tableOpen,
      },
      defaultBasemap,
    );
    const url = `${window.location.pathname}${query}${window.location.hash}`;
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`)
      window.history.replaceState(window.history.state, '', url);
    return `${window.location.origin}${url}`;
  }, [ds, selected, operators, radios, freshness, colorBy, basemapPick, tableOpen, defaultBasemap]);

  useEffect(() => {
    writeUrl();
  }, [writeUrl, olMap]);

  // moveend：六边形边长立刻换（只是换一批缓存的要素）；表格、地址栏等地图停稳一会儿再刷新，
  // 连续滚轮缩放、键盘连按时不每一步都重渲染整页
  const settleRef = useRef(() => undefined as void);
  settleRef.current = () => {
    refreshView();
    writeUrl();
  };
  useEffect(() => {
    const map = olMap;
    if (!map) return undefined;
    let timer = 0;
    const onMoveStart = () => window.clearTimeout(timer);
    const onMoveEnd = () => {
      applyHexRef.current();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => settleRef.current(), SETTLE_MS);
    };
    map.on('movestart', onMoveStart);
    map.on('moveend', onMoveEnd);
    return () => {
      window.clearTimeout(timer);
      map.un('movestart', onMoveStart);
      map.un('moveend', onMoveEnd);
    };
  }, [olMap]);

  /* ---------------- 选中 / 飞行 ---------------- */
  const flyTo = useCallback(
    (i: number) => {
      const map = mapRef.current;
      if (!map || !projected) return;
      const view = map.getView();
      view.animate({
        center: [projected.xs[i], projected.ys[i]],
        zoom: Math.max(view.getZoom() ?? 0, FOCUS_ZOOM),
        duration: reducedMotion() ? 0 : 500,
      });
    },
    [projected],
  );

  const select = useCallback(
    (i: number | undefined, fly = false) => {
      setSelected(i);
      if (i !== undefined && fly) flyTo(i);
    },
    [flyTo],
  );

  // 地址栏带了小区：数据到了以后选中它
  const deepLinkedRef = useRef(false);
  useEffect(() => {
    if (!ds || deepLinkedRef.current) return;
    deepLinkedRef.current = true;
    if (!initial.cell) return;
    const i = findCell(ds, initial.cell);
    if (i < 0) return;
    setSelected(i);
    if (!initial.center) flyTo(i);
  }, [ds, initial, flyTo]);

  /* ---------------- 高亮层：选中小区的覆盖圈与环 ---------------- */
  useEffect(() => {
    const source = highlightSourceRef.current;
    source.clear(true);
    if (!ds || !projected || selected === undefined) return;
    const color = OPERATOR_COLOR[operatorOf(ds, selected)];
    const cov = new Feature(
      circular([ds.lon[selected], ds.lat[selected]], ds.range[selected], 96).transform('EPSG:4326', 'EPSG:3857'),
    );
    cov.setStyle(coverageStyle(color));
    const mark = new Feature(new Point([projected.xs[selected], projected.ys[selected]]));
    mark.setStyle([pointStyle(color, dark, false, 18), ringStyle(dark ? '#ffffff' : '#141414', 10, 2.5)]);
    source.addFeatures([cov, mark]);
  }, [ds, projected, selected, dark]);

  /* ---------------- 悬停环（地图、表格行、详情里的同址小区共用） ---------------- */
  const projectedRef = useRef(projected);
  projectedRef.current = projected;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const hover = useCallback((i: number | undefined) => {
    const ring = ringRef.current;
    const p = projectedRef.current;
    if (!ring) return;
    const show = p && i !== undefined && i !== selectedRef.current ? i : undefined;
    if (show === ring.index) return;
    ring.index = show;
    ring.overlay.setPosition(p && show !== undefined ? [p.xs[show], p.ys[show]] : undefined);
  }, []);
  // 悬停着的小区被选中了：悬停环让给选中标记
  useEffect(() => {
    if (selected !== undefined && ringRef.current?.index === selected) hover(undefined);
  }, [selected, hover]);

  /* ---------------- 悬停提示与单击 ---------------- */
  const hexTip = useCallback(
    (bin: HexBin) => {
      if (!ds) return '';
      const parts = ds.operators
        .map((key, k) => ({ key, n: bin.byCategory[k] }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 3)
        .map((x) => `${opName(x.key)} ${Math.round((x.n / bin.count) * 100)}%`);
      return `${t('wb.tip.hex', { count: fmt(bin.count) })} · ${parts.join(' · ')}`;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ds, t],
  );

  /** 屏幕拾取：单个小区用网格索引找最近点，六边形用坐标反算格子（与图层上画的一致） */
  const pick = useCallback(
    (coordinate: number[]): { cell: number } | { bin: HexBin } | undefined => {
      const map = mapRef.current;
      if (!map || !projected) return undefined;
      const view = map.getView();
      const zoom = view.getZoom() ?? START_ZOOM;
      if (zoom > POINT_ZOOM) {
        if (!pointGrid) return undefined;
        const tol = (pointRadius(zoom) + 3) * (view.getResolution() ?? 1);
        const sel = selectionSet;
        const i = nearestInGrid(
          pointGrid,
          projected.xs,
          projected.ys,
          coordinate[0],
          coordinate[1],
          tol,
          sel ? (k) => sel.has(k) : undefined,
        );
        return i >= 0 ? { cell: i } : undefined;
      }
      const size = hexSizeRef.current;
      const data = hexCacheRef.current.get(size);
      if (!data) return undefined;
      const [q, r] = pointToHex(coordinate[0], coordinate[1], size);
      const bin = data.byKey.get(`${q},${r}`);
      return bin ? { bin } : undefined;
    },
    [projected, pointGrid, selectionSet],
  );

  useEffect(() => {
    const map = olMap;
    const tip = tipRef.current;
    if (!map || !ds || !tip) return undefined;
    const target = map.getTargetElement() as HTMLElement | null;
    let cursor = '';
    let tipKey = '';
    const setCursor = (value: string) => {
      if (value === cursor) return;
      cursor = value;
      target?.style.setProperty('cursor', value);
    };
    const hideTip = () => {
      if (!tipKey) return;
      tipKey = '';
      tip.overlay.setPosition(undefined);
    };
    // 同一个目标只拼一次文字、只写一次 DOM；之后每帧只挪位置
    const showTip = (key: string, text: () => string, coordinate: number[]) => {
      if (key !== tipKey) {
        tipKey = key;
        tip.el.textContent = text();
      }
      tip.overlay.setPosition(coordinate);
    };
    const clear = () => {
      setCursor('');
      hideTip();
      hover(undefined);
    };
    if (tool !== 'pan') clear();

    // pointermove 一帧能来好几次：合并到每帧最多拾取一次；动画、拖动、滚轮缩放中不拾取
    let raf = 0;
    let latest: MapBrowserEvent | undefined;
    const onFrame = () => {
      raf = 0;
      const event = latest;
      if (!event) return;
      const view = map.getView();
      if (view.getAnimating() || view.getInteracting()) return;
      const hit = pick(event.coordinate);
      if (!hit) return clear();
      setCursor('pointer');
      if ('cell' in hit) {
        const i = hit.cell;
        hover(i);
        showTip(
          `c${i}`,
          () => {
            const p = cellParts(ds, i);
            return `${opName(operatorOf(ds, i))} · ${radioName(radioOf(ds, i))} · ${p.node !== undefined ? `${p.node}/${p.local}` : ds.cell[i]} · ${dayToIso(ds.updated[i])}`;
          },
          event.coordinate,
        );
      } else {
        const { bin } = hit;
        hover(undefined);
        showTip(`h${bin.q},${bin.r},${bin.count}`, () => hexTip(bin), event.coordinate);
      }
      return undefined;
    };
    const onMove = (event: MapBrowserEvent) => {
      if (event.dragging || tool !== 'pan') return;
      latest = event;
      if (!raf) raf = requestAnimationFrame(onFrame);
    };
    const onClick = (event: MapBrowserEvent) => {
      if (tool !== 'pan') return;
      const hit = pick(event.coordinate);
      if (!hit) return select(undefined);
      if ('cell' in hit) return select(hit.cell);
      const { bin } = hit;
      const view = map.getView();
      view.animate({
        center: hexCenter(bin.q, bin.r, hexSizeRef.current),
        zoom: Math.min(POINT_ZOOM + 0.5, (view.getZoom() ?? START_ZOOM) + 1.5),
        duration: reducedMotion() ? 0 : 450,
      });
      return undefined;
    };
    const onLeave = () => {
      latest = undefined;
      clear();
    };
    // 地图一动（拖动、缩放），旧的提示就不对了
    const onMoveStart = () => {
      hideTip();
      setCursor('');
    };
    map.on('pointermove', onMove);
    map.on('singleclick', onClick);
    map.on('movestart', onMoveStart);
    const viewport = map.getViewport();
    viewport?.addEventListener('mouseleave', onLeave);
    return () => {
      cancelAnimationFrame(raf);
      map.un('pointermove', onMove);
      map.un('singleclick', onClick);
      map.un('movestart', onMoveStart);
      viewport?.removeEventListener('mouseleave', onLeave);
    };
  }, [olMap, ds, tool, select, hexTip, opName, pick, hover]);
  /* ---------------- 框选 / 圈选（Shift 拖动随时可框选） ---------------- */
  const applySelection = useCallback(
    (shape: Polygon) => {
      if (!projected) return;
      const [minX, minY, maxX, maxY] = shape.getExtent();
      // 只有轴对齐矩形能直接用外包框判断（边上的站也算在内）；三角形、四边形、旋转地图上画的框都按真实形状判断
      const ring = shape.getCoordinates()[0];
      const isBox =
        ring.length === 5 &&
        ring.slice(0, 4).every(([x0, y0], k) => {
          const [x1, y1] = ring[k + 1];
          return x0 === x1 || y0 === y1;
        });
      const indices = filtered.filter((i) => {
        const x = projected.xs[i];
        const y = projected.ys[i];
        if (x < minX || x > maxX || y < minY || y > maxY) return false;
        return isBox || shape.intersectsCoordinate([x, y]);
      });
      shapeSourceRef.current.clear(true);
      const f = new Feature(shape);
      f.setStyle(shapeStyle(token.colorPrimary));
      shapeSourceRef.current.addFeature(f);
      setSelection({ indices, shape });
      setTableOpen(true);
      setTool('pan');
    },
    [filtered, projected, token.colorPrimary],
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const box = new DragBox({ condition: tool === 'box' ? () => true : shiftKeyOnly, className: 'ol-dragbox' });
    box.on('boxend', () => applySelection(box.getGeometry()));
    map.addInteraction(box);
    let draw: Draw | undefined;
    if (tool === 'polygon') {
      draw = new Draw({ type: 'Polygon', style: shapeStyle(token.colorPrimary) });
      draw.on('drawend', (event) => applySelection(event.feature.getGeometry() as Polygon));
      map.addInteraction(draw);
    }
    return () => {
      map.removeInteraction(box);
      if (draw) map.removeInteraction(draw);
    };
  }, [tool, applySelection, token.colorPrimary]);

  // 筛选变了，旧的选择结果按新筛选重算（同一个框）
  useEffect(() => {
    setSelection((prev) => {
      if (!prev || !projected) return prev;
      const keep = new Set(filtered);
      return { ...prev, indices: prev.indices.filter((i) => keep.has(i)) };
    });
  }, [filtered, projected]);

  const clearSelection = useCallback(() => {
    setSelection(undefined);
    shapeSourceRef.current.clear(true);
  }, []);

  /* ---------------- 键盘：Esc 依次取消画框、选择、选中 ---------------- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isTypingTarget(event.target)) return;
      if (tool !== 'pan') setTool('pan');
      else if (selected !== undefined) select(undefined);
      else if (selection) clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, selected, selection, select, clearSelection]);

  /* ---------------- 搜索：小区号 / eNB 号 / TAC ---------------- */
  const search = (text: string) => {
    if (!ds) return;
    const q = text.trim();
    if (!q) return;
    const key = q.match(/^\d{3}-\d{3}-\d+-\d+$/) ? findCell(ds, q) : -1;
    if (key >= 0) return select(key, true);
    const n = Number(q);
    if (!Number.isInteger(n)) return void message.info(t('wb.search.none', { q }));
    const byCell = filtered.find((i) => ds.cell[i] === n);
    if (byCell !== undefined) return select(byCell, true);
    const byNode = filtered.find((i) => cellParts(ds, i).node === n);
    if (byNode !== undefined) return select(byNode, true);
    const inArea = filtered.filter((i) => ds.area[i] === n);
    if (inArea.length > 0 && projected) {
      // 搜 TAC：整个跟踪区当作一次选择，表格列出它的全部小区
      const xs = inArea.map((i) => projected.xs[i]);
      const ys = inArea.map((i) => projected.ys[i]);
      const extent: Extent = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const pad = 600;
      const shape = new Polygon([
        [
          [extent[0] - pad, extent[1] - pad],
          [extent[2] + pad, extent[1] - pad],
          [extent[2] + pad, extent[3] + pad],
          [extent[0] - pad, extent[3] + pad],
          [extent[0] - pad, extent[1] - pad],
        ],
      ]);
      shapeSourceRef.current.clear(true);
      setSelection({ indices: inArea, shape });
      setTableOpen(true);
      mapRef.current?.getView().fit(shape, { padding: [60, 60, 60, 60], duration: reducedMotion() ? 0 : 500 });
      return void message.success(t('wb.search.area', { area: n, count: inArea.length }));
    }
    return void message.info(t('wb.search.none', { q }));
  };

  /* ---------------- 工具条动作 ---------------- */
  const resetView = () => {
    const map = mapRef.current;
    if (!map) return;
    const view = map.getView();
    if (view.getAnimating()) view.cancelAnimations();
    view.animate({
      center: fromLonLat(LA_CENTER),
      zoom: START_ZOOM,
      rotation: 0,
      duration: reducedMotion() ? 0 : 600,
    });
  };
  homeRef.current = resetView;

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frameRef.current?.requestFullscreen?.();
  };
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // 表格开合、全屏、右栏开合都会改变地图尺寸
  useEffect(() => {
    const id = requestAnimationFrame(() => mapRef.current?.updateSize());
    return () => cancelAnimationFrame(id);
  }, [tableOpen, fullscreen, selected]);

  const toggleTable = useCallback(() => setTableOpen((open) => !open), []);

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

  const tableRows = selection ? selection.indices : viewRows;
  const exportRows = (format: 'csv' | 'geojson') => {
    if (!ds) return;
    const name = `la-cells-${selection ? 'selection' : 'view'}`;
    if (format === 'csv') downloadText(`${name}.csv`, toCsv(ds, tableRows), 'text/csv');
    else downloadText(`${name}.geojson`, toGeoJson(ds, tableRows), 'application/geo+json');
  };

  const toolButton = (value: Tool, icon: React.ReactNode, label: string) => (
    <Tooltip title={label}>
      <Button
        icon={icon}
        aria-label={label}
        aria-pressed={tool === value}
        type={tool === value ? 'primary' : 'default'}
        onClick={() => setTool(value)}
      />
    </Tooltip>
  );

  return (
    <DemoPage dense descriptionId="page.openlayers.desc" source="src/pages/Map/OpenLayers/index.tsx">
      <div ref={frameRef} className="h-full">
        <MapWorkbench
          className={
            [dark ? 'map-wb-dark' : '', legend && !pointMode ? 'map-wb-has-legend' : ''].join(' ').trim() || undefined
          }
          left={
            ds && totals && shown ? (
              <FilterPanel
                ds={ds}
                totals={totals}
                shown={shown}
                operators={operators}
                onToggleOperator={(key, only) => setOperators((s) => toggleIn(s, key, only, ALL_OPERATORS))}
                radios={radios}
                onToggleRadio={(key, only) => setRadios((s) => toggleIn(s, key, only, ALL_RADIOS))}
                freshness={freshness}
                onFreshness={setFreshness}
                colorBy={colorBy}
                onColorBy={setColorBy}
                basemap={basemap}
                onBasemap={setBasemap}
                onSearch={search}
              />
            ) : (
              <div className="p-4">
                <Spin size="small" />
              </div>
            )
          }
          right={
            ds && selected !== undefined ? (
              <CellPanel
                ds={ds}
                index={selected}
                onSelect={(i) => select(i)}
                onHover={hover}
                onFly={() => flyTo(selected)}
                onCopyLink={copyLink}
                onClose={() => select(undefined)}
              />
            ) : undefined
          }
          tableOpen={tableOpen}
          onToggleTable={toggleTable}
          table={
            ds ? (
              <CellTable
                ds={ds}
                rows={tableRows}
                mode={selection ? 'selection' : 'view'}
                selected={selected}
                onHover={hover}
                onSelect={(i) => select(i, true)}
                onExport={exportRows}
                onClearSelection={clearSelection}
                onClose={() => setTableOpen(false)}
              />
            ) : undefined
          }
        >
          <div
            ref={mapElRef}
            className="ol-wb-map absolute inset-0"
            data-basemap={basemap}
            aria-label={t('wb.map.label')}
            aria-describedby="ol-wb-map-keys"
            role="region"
            // 可获得焦点：方向键平移、+ / - 缩放、0 回到初始视角
            tabIndex={0}
          />
          <span id="ol-wb-map-keys" className="sr-only">
            {t('ol.map.keys')}
          </span>
          <OlNav map={olMap} onHome={resetView} />
          <div className="map-wb-toolbar">
            <Space.Compact>
              {toolButton('pan', <DragOutlined />, t('wb.tool.pan'))}
              {toolButton('box', <BorderOutlined />, t('wb.tool.box'))}
              {toolButton('polygon', <GatewayOutlined />, t('wb.tool.polygon'))}
            </Space.Compact>
            <Tooltip title={t('wb.tool.reset')}>
              <Button icon={<CompressOutlined />} aria-label={t('wb.tool.reset')} onClick={resetView} />
            </Tooltip>
            <Tooltip title={t('wb.tool.table')}>
              <Button
                icon={<TableOutlined />}
                aria-label={t('wb.tool.table')}
                aria-pressed={tableOpen}
                type={tableOpen ? 'primary' : 'default'}
                ghost={tableOpen}
                onClick={toggleTable}
              />
            </Tooltip>
            <Tooltip title={t(fullscreen ? 'wb.tool.exitFullscreen' : 'map.fullscreen')}>
              <Button
                icon={fullscreen ? <ExpandOutlined /> : <FullscreenOutlined />}
                aria-label={t(fullscreen ? 'wb.tool.exitFullscreen' : 'map.fullscreen')}
                onClick={toggleFullscreen}
              />
            </Tooltip>
            {tool !== 'pan' && <span className="map-wb-tip">{t(`wb.tool.${tool}Hint`)}</span>}
          </div>
          {!ds && !loadError && (
            <div className="absolute inset-0 grid place-items-center">
              <Spin description={t('wb.loading')}>
                <div className="h-12 w-40" />
              </Spin>
            </div>
          )}
          {loadError && (
            <div className="absolute inset-0 grid place-items-center bg-[var(--ant-color-bg-container)]">
              <Result status="warning" title={t('wb.loadFailed')} subTitle={loadError} />
            </div>
          )}
          {legend && !pointMode && legend.colors.length > 0 && (
            <div className="map-wb-legend" title={t('wb.legend.hexHint')}>
              <div className="map-wb-legend-title">{t('wb.legend.hex')}</div>
              <div className="flex h-2.5 overflow-hidden rounded-sm">
                {legend.colors.map((color) => (
                  <span key={color} className="flex-1" style={{ background: color }} />
                ))}
              </div>
              <div className="mt-1 flex justify-between tabular-nums text-[var(--ant-color-text-secondary)]">
                <span>1</span>
                {legend.breaks.map((b) => (
                  <span key={b}>{fmt(b)}</span>
                ))}
              </div>
            </div>
          )}
          <DataBadge>
            {t('wb.badge.cells', { date: ds ? dayToIso(ds.snapshotDay) : '…' })} · ©{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              OpenStreetMap
            </a>
          </DataBadge>
          {shown && pointMode && selection === undefined && (
            <div className="sr-only" aria-live="polite">
              {t('wb.cells.summary', { cells: fmt(viewRows.length), sites: '', total: fmt(shown.total) })}
            </div>
          )}
        </MapWorkbench>
      </div>
    </DemoPage>
  );
}
