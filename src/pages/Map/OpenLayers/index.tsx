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
import { App, Button, Result, Spin, Tooltip, theme } from 'antd';
import { ScaleLine, Zoom } from 'ol/control';
import { shiftKeyOnly } from 'ol/events/condition';
import type { Extent } from 'ol/extent';
import Feature, { type FeatureLike } from 'ol/Feature';
import Point from 'ol/geom/Point';
import Polygon, { circular } from 'ol/geom/Polygon';
import { DragBox, Draw, defaults as defaultInteractions } from 'ol/interaction';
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
import { HEX_PALETTE, coverageStyle, hexStyle, pointStyle, ringStyle, shapeStyle } from './styles';

/** 洛杉矶市中心偏南：盆地主体、长滩港、圣费尔南多谷都在首屏里 */
const LA_CENTER: [number, number] = [-118.22, 33.98];
const START_ZOOM = 9.4;
const FOCUS_ZOOM = 14;

type Tool = 'pan' | 'box' | 'polygon';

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
  const [hovered, setHovered] = useState<number>();
  const [selection, setSelection] = useState<{ indices: number[]; shape: Polygon }>();
  const [tableOpen, setTableOpen] = useState(initial.table ?? true);
  const [tool, setTool] = useState<Tool>('pan');
  const [viewRows, setViewRows] = useState<number[]>([]);
  const [zoom, setZoom] = useState(initial.zoom ?? START_ZOOM);
  const [tip, setTip] = useState<string>();
  const [legend, setLegend] = useState<{ colors: string[]; breaks: number[] }>();
  const [fullscreen, setFullscreen] = useState(false);

  const frameRef = useRef<HTMLDivElement>(null);
  const mapElRef = useRef<HTMLDivElement>(null);
  const tipElRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | undefined>(undefined);
  const tipOverlayRef = useRef<Overlay | undefined>(undefined);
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
    zoom,
    selection: undefined as Set<number> | undefined,
    bins: [] as number[],
  });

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

  styleRef.current = { ...styleRef.current, ds, colorBy, dark, zoom, selection: selectionSet };

  /* ---------------- 建图（只建一次） ---------------- */
  useEffect(() => {
    if (!mapElRef.current || !tipElRef.current) return undefined;
    const base = new TileLayer({ source: new OSM({ attributions: [] }), className: 'basemap-tiles' });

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
    const pointLayer = new VectorLayer({
      source: pointSourceRef.current,
      minZoom: POINT_ZOOM,
      // 选中集合之外的点画在下面，避免灰点盖住彩色点
      renderOrder: (a, b) => {
        const sel = styleRef.current.selection;
        if (!sel) return 0;
        return Number(sel.has(a.getId() as number)) - Number(sel.has(b.getId() as number));
      },
      style: (feature: FeatureLike) => {
        const s = styleRef.current;
        if (!s.ds) return undefined;
        const i = feature.getId() as number;
        const color = s.colorBy === 'operator' ? OPERATOR_COLOR[operatorOf(s.ds, i)] : RADIO_COLOR[radioOf(s.ds, i)];
        return pointStyle(color, s.dark, s.selection ? !s.selection.has(i) : false, s.zoom);
      },
    });
    const shapeLayer = new VectorLayer({ source: shapeSourceRef.current });
    const highlightLayer = new VectorLayer({ source: highlightSourceRef.current });
    hexLayerRef.current = hexLayer;
    pointLayerRef.current = pointLayer;

    const tipOverlay = new Overlay({
      element: tipElRef.current,
      offset: [12, 12],
      positioning: 'top-left',
      stopEvent: false,
    });
    tipOverlayRef.current = tipOverlay;

    const bbox = transformExtent([-119.4, 33.2, -117.0, 34.8], 'EPSG:4326', 'EPSG:3857');
    const map = new Map({
      target: mapElRef.current,
      layers: [base, hexLayer, shapeLayer, pointLayer, highlightLayer],
      overlays: [tipOverlay],
      controls: [new Zoom(), new ScaleLine({ units: 'us' })],
      interactions: defaultInteractions({ shiftDragZoom: false }),
      view: new View({
        center: fromLonLat(initial.center ?? LA_CENTER),
        zoom: initial.zoom ?? START_ZOOM,
        minZoom: 8,
        maxZoom: 18,
        extent: bbox,
      }),
    });
    if (perfEnabled()) map.on('postrender', () => markMapRender('openlayers', performance.now()));
    mapRef.current = map;
    return () => map.dispose();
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

  /* ---------------- 六边形：随筛选和缩放档位重建 ---------------- */
  const hexSize = hexSizeForZoom(zoom);
  useEffect(() => {
    const source = hexSourceRef.current;
    source.clear(true);
    if (!projected || !ds) return;
    const bins = binHexagons(projected.xs, projected.ys, filtered, ds.op, ds.operators.length, hexSize);
    const breaks = quantileBreaks(
      bins.map((b) => b.count),
      HEX_PALETTE.light.length,
    );
    styleRef.current.bins = breaks;
    source.addFeatures(
      bins.map((bin) => {
        const f = new Feature({ geometry: new Polygon([hexRing(bin.q, bin.r, hexSize)]) });
        f.set('bin', bin);
        return f;
      }),
    );
    setLegend({ colors: HEX_PALETTE[dark ? 'dark' : 'light'].slice(0, breaks.length + 1), breaks });
  }, [filtered, projected, ds, hexSize, dark]);

  // 着色、主题、选择变化：只让图层重画
  useEffect(() => {
    pointLayerRef.current?.changed();
    hexLayerRef.current?.changed();
  }, [colorBy, dark, selectionSet, zoom]);

  /* ---------------- 视野内小区（表格数据）与地址栏 ---------------- */
  const refreshView = useCallback(() => {
    const map = mapRef.current;
    if (!map || !ds) return;
    const extent = map.getView().calculateExtent(map.getSize());
    const [w, s, e, n] = transformExtent(extent, 'EPSG:3857', 'EPSG:4326');
    setViewRows(filtered.filter((i) => ds.lon[i] >= w && ds.lon[i] <= e && ds.lat[i] >= s && ds.lat[i] <= n));
    setZoom(map.getView().getZoom() ?? START_ZOOM);
  }, [ds, filtered]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    refreshView();
    map.on('moveend', refreshView);
    return () => map.un('moveend', refreshView);
  }, [refreshView]);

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
    const map = mapRef.current;
    if (!map) return undefined;
    writeUrl();
    const onMoveEnd = () => void writeUrl();
    map.on('moveend', onMoveEnd);
    return () => map.un('moveend', onMoveEnd);
  }, [writeUrl]);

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

  /* ---------------- 高亮层：选中小区的覆盖圈与环、悬停环 ---------------- */
  useEffect(() => {
    const source = highlightSourceRef.current;
    source.clear(true);
    if (!ds || !projected) return;
    const features: Feature[] = [];
    if (selected !== undefined) {
      const color = OPERATOR_COLOR[operatorOf(ds, selected)];
      const cov = new Feature(
        circular([ds.lon[selected], ds.lat[selected]], ds.range[selected], 96).transform('EPSG:4326', 'EPSG:3857'),
      );
      cov.setStyle(coverageStyle(color));
      const mark = new Feature(new Point([projected.xs[selected], projected.ys[selected]]));
      mark.setStyle([pointStyle(color, dark, false, 18), ringStyle(dark ? '#ffffff' : '#141414', 10, 2.5)]);
      features.push(cov, mark);
    }
    if (hovered !== undefined && hovered !== selected) {
      const halo = new Feature(new Point([projected.xs[hovered], projected.ys[hovered]]));
      halo.setStyle(ringStyle(token.colorPrimary, 9, 2.5));
      features.push(halo);
    }
    source.addFeatures(features);
  }, [ds, projected, selected, hovered, dark, token.colorPrimary]);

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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ds) return undefined;
    const pick = (pixel: number[]) =>
      map.forEachFeatureAtPixel(pixel, (f, layer) => ({ f, layer }), {
        hitTolerance: 3,
        layerFilter: (l) => l === pointLayerRef.current || l === hexLayerRef.current,
      });
    // pointermove 一帧能来好几次：合并到每帧最多拾取一次（悬停时的主线程开销主要在这）
    let raf = 0;
    let latest: MapBrowserEvent | undefined;
    const onFrame = () => {
      raf = 0;
      const event = latest;
      if (!event) return;
      const hit = pick(event.pixel);
      (map.getTargetElement() as HTMLElement | null)?.style.setProperty('cursor', hit ? 'pointer' : '');
      if (!hit) {
        setHovered(undefined);
        setTip(undefined);
        tipOverlayRef.current?.setPosition(undefined);
        return;
      }
      if (hit.layer === pointLayerRef.current) {
        const i = hit.f.getId() as number;
        const p = cellParts(ds, i);
        setHovered(i);
        setTip(
          `${opName(operatorOf(ds, i))} · ${radioName(radioOf(ds, i))} · ${p.node !== undefined ? `${p.node}/${p.local}` : ds.cell[i]} · ${dayToIso(ds.updated[i])}`,
        );
      } else {
        setHovered(undefined);
        setTip(hexTip(hit.f.get('bin') as HexBin));
      }
      tipOverlayRef.current?.setPosition(event.coordinate);
    };
    const onMove = (event: MapBrowserEvent) => {
      if (event.dragging || tool !== 'pan') return;
      latest = event;
      if (!raf) raf = requestAnimationFrame(onFrame);
    };
    const onClick = (event: MapBrowserEvent) => {
      if (tool !== 'pan') return;
      const hit = pick(event.pixel);
      if (!hit) return select(undefined);
      if (hit.layer === pointLayerRef.current) return select(hit.f.getId() as number);
      const bin = hit.f.get('bin') as HexBin;
      const view = map.getView();
      view.animate({
        center: hexCenter(bin.q, bin.r, hexSizeForZoom(view.getZoom() ?? START_ZOOM)),
        zoom: Math.min(POINT_ZOOM + 0.5, (view.getZoom() ?? START_ZOOM) + 1.5),
        duration: reducedMotion() ? 0 : 450,
      });
      return undefined;
    };
    const onLeave = () => {
      latest = undefined;
      setHovered(undefined);
      setTip(undefined);
      tipOverlayRef.current?.setPosition(undefined);
    };
    map.on('pointermove', onMove);
    map.on('singleclick', onClick);
    const viewport = map.getViewport();
    viewport?.addEventListener('mouseleave', onLeave);
    return () => {
      cancelAnimationFrame(raf);
      map.un('pointermove', onMove);
      map.un('singleclick', onClick);
      viewport?.removeEventListener('mouseleave', onLeave);
    };
  }, [ds, tool, select, hexTip, opName]);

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
    map.getView().animate({ center: fromLonLat(LA_CENTER), zoom: START_ZOOM, duration: reducedMotion() ? 0 : 600 });
  };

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
    <DemoPage descriptionId="page.openlayers.desc" source="src/pages/Map/OpenLayers/index.tsx">
      <div ref={frameRef} className="h-full">
        <MapWorkbench
          className={dark ? 'map-wb-dark' : undefined}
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
                legend={zoom <= POINT_ZOOM ? legend : undefined}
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
                onHover={setHovered}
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
                onHover={setHovered}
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
            className="absolute inset-0"
            data-basemap={basemap}
            aria-label={t('wb.map.label')}
            role="region"
          />
          <div className="map-wb-toolbar">
            <Button.Group>
              {toolButton('pan', <DragOutlined />, t('wb.tool.pan'))}
              {toolButton('box', <BorderOutlined />, t('wb.tool.box'))}
              {toolButton('polygon', <GatewayOutlined />, t('wb.tool.polygon'))}
            </Button.Group>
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
          <div ref={tipElRef}>{tip ? <div className="map-wb-tip">{tip}</div> : null}</div>
          {!ds && !loadError && (
            <div className="absolute inset-0 grid place-items-center">
              <Spin tip={t('wb.loading')}>
                <div className="h-12 w-40" />
              </Spin>
            </div>
          )}
          {loadError && (
            <div className="absolute inset-0 grid place-items-center bg-[var(--ant-color-bg-container)]">
              <Result status="warning" title={t('wb.loadFailed')} subTitle={loadError} />
            </div>
          )}
          <DataBadge>
            {t('wb.badge.cells', { date: ds ? dayToIso(ds.snapshotDay) : '…' })} · ©{' '}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
              OpenStreetMap
            </a>
          </DataBadge>
          {shown && zoom > POINT_ZOOM && selection === undefined && (
            <div className="sr-only" aria-live="polite">
              {t('wb.cells.summary', { cells: fmt(viewRows.length), sites: '', total: fmt(shown.total) })}
            </div>
          )}
        </MapWorkbench>
      </div>
    </DemoPage>
  );
}
