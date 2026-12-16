/**
 * 没有高德 Key 时的底图：OpenLayers + OpenStreetMap（三个部署环境都没有配置 AMAP_KEY）。
 * 画法与高德版一致：跟踪区凸包按运营商着色，选中的跟踪区加粗并画出区内小区，其余变淡。
 * 手感对标 Google 地图 / Mapbox：滚轮连续缩放（不吸附整数级）、拖动惯性、双击放大 / Shift 双击缩小、
 * 地图获得焦点后 + / - / 方向键 / 0；右上深色玻璃缩放按钮，连点会累加目标级别而不是每次从半路重新算。
 * 底图不等数据：页面一进来就建地图拉瓦片，小区数据到了再叠跟踪区。
 */
import { markMapRender, perfEnabled } from '@/components/MapPerf/perfStore';
import Feature, { type FeatureLike } from 'ol/Feature';
import Map from 'ol/Map';
import View from 'ol/View';
import { ScaleLine } from 'ol/control';
import { easeOut } from 'ol/easing';
import Point from 'ol/geom/Point';
import Polygon from 'ol/geom/Polygon';
import { KeyboardPan, defaults as defaultInteractions } from 'ol/interaction';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import 'ol/ol.css';
import { fromLonLat, transformExtent } from 'ol/proj';
import OSM from 'ol/source/OSM';
import VectorSource from 'ol/source/Vector';
import { Circle, Fill, Stroke, Style } from 'ol/style';
import { memo, useEffect, useRef } from 'react';
import { OPERATOR_COLOR, RADIO_COLOR, radioOf } from '../Shared/cellData';
import { mercatorX, mercatorY } from '../Shared/hexbin';
import type { TrackingArea } from '../Shared/tacData';
import { TacMapFrame, handleZoomKey, prefersReducedMotion, type MapActions } from './TacMapNav';
import type { TacMapProps } from './tacMapTypes';

const LA_VIEW = transformExtent([-118.75, 33.62, -117.68, 34.38], 'EPSG:4326', 'EPSG:3857');
/** 顶部留出运营商指标卡的高度 */
const HOME_PADDING = [72, 24, 24, 24];
/** 按钮 / 键盘一次缩放的动画时长（与 OpenLayers 滚轮缩放一致） */
const ZOOM_MS = 250;

export const TacMapOl = memo(function TacMapOl({
  ds,
  tacs,
  selected,
  hoveredKey,
  dark,
  onSelect,
  onHover,
  onReady,
}: TacMapProps) {
  const elRef = useRef<HTMLDivElement>(null);
  const actions = useRef<MapActions | undefined>(undefined);
  /** 跟踪区要素按对象缓存：筛选、排序变化时不重建几何 */
  const features = useRef(new WeakMap<object, Feature>());
  const mapRef = useRef<Map | undefined>(undefined);
  const hullSource = useRef(new VectorSource());
  const cellSource = useRef(new VectorSource());
  const hullLayer = useRef<VectorLayer<VectorSource> | undefined>(undefined);
  const state = useRef({ selected: selected?.key, hovered: hoveredKey, dark });
  state.current = { selected: selected?.key, hovered: hoveredKey, dark };
  const handlers = useRef({ onSelect, onHover });
  handlers.current = { onSelect, onHover };

  useEffect(() => {
    const el = elRef.current;
    if (!el) return undefined;
    const styleCache: Record<string, Style> = {};
    const hulls = new VectorLayer({
      source: hullSource.current,
      style: (f: FeatureLike) => {
        const tac = f.get('tac') as TrackingArea;
        const s = state.current;
        const mode = tac.key === s.selected ? 'sel' : tac.key === s.hovered ? 'hover' : s.selected ? 'dim' : 'norm';
        const key = `${tac.operator}:${mode}:${s.dark}`;
        styleCache[key] ??= new Style({
          // 几十个跟踪区互相重叠：常态只留很淡的填充和半透明细边，叠在一起也看得清底图；
          // 选中或悬停的那一个才用实色粗边（和 Esri / Mapbox 的「其余要素退后」一致）
          fill: new Fill({
            color: `${OPERATOR_COLOR[tac.operator]}${{ sel: '38', hover: '30', dim: '05', norm: '0a' }[mode]}`,
          }),
          stroke: new Stroke({
            color: `${OPERATOR_COLOR[tac.operator]}${{ sel: 'ff', hover: 'ff', dim: '40', norm: '99' }[mode]}`,
            width: { sel: 3, hover: 2.5, dim: 0.75, norm: 1 }[mode],
          }),
          zIndex: { sel: 3, hover: 2, dim: 0, norm: 1 }[mode],
        });
        return styleCache[key];
      },
    });
    const cellStyles: Record<string, Style> = {};
    const cells = new VectorLayer({
      source: cellSource.current,
      style: (f: FeatureLike) => {
        const color = f.get('color') as string;
        const k = `${color}:${state.current.dark}`;
        cellStyles[k] ??= new Style({
          image: new Circle({
            radius: 3.5,
            fill: new Fill({ color }),
            stroke: new Stroke({ color: state.current.dark ? '#000a' : '#fff', width: 1 }),
          }),
        });
        return cellStyles[k];
      },
    });
    hullLayer.current = hulls;
    const map = new Map({
      target: el,
      layers: [new TileLayer({ source: new OSM({ attributions: [] }), className: 'basemap-tiles' }), hulls, cells],
      controls: [new ScaleLine({ units: 'us' })],
      // 默认交互已含拖动惯性、滚轮连续缩放、双击放大 / Shift 双击缩小；键盘缩放换成下面自己的（支持 = 和 0、连按累加）
      interactions: defaultInteractions({ keyboard: false }).extend([new KeyboardPan({ pixelDelta: 100 })]),
      view: new View({ center: fromLonLat([-118.22, 34.0]), zoom: 9.5, minZoom: 8, maxZoom: 17 }),
    });
    const view = map.getView();
    view.fit(LA_VIEW, { padding: HOME_PADDING });

    // 缩放按钮 / 键盘：动画进行中再按，从上一次的目标级别继续加，不从动画半路的级别算（连点两下就是放大两级）
    let zoomTarget: number | undefined;
    let zoomTargetAt = 0;
    actions.current = {
      zoomBy: (delta) => {
        const now = performance.now();
        const base =
          zoomTarget !== undefined && view.getAnimating() && now - zoomTargetAt < ZOOM_MS * 2
            ? zoomTarget
            : (view.getZoom() ?? 0);
        const next = Math.min(view.getMaxZoom(), Math.max(view.getMinZoom(), base + delta));
        view.cancelAnimations();
        zoomTarget = next;
        zoomTargetAt = now;
        view.animate({ zoom: next, duration: prefersReducedMotion() ? 0 : ZOOM_MS, easing: easeOut });
      },
      home: () => {
        zoomTarget = undefined;
        view.cancelAnimations();
        view.fit(LA_VIEW, { padding: HOME_PADDING, duration: prefersReducedMotion() ? 0 : 400 });
      },
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (actions.current) handleZoomKey(event, actions.current);
    };
    // 点一下地图就拿到焦点，之后键盘直接操作地图（Google 地图同款）；不滚动页面
    const onPointerDown = () => {
      if (document.activeElement !== el) el.focus({ preventScroll: true });
    };
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('pointerdown', onPointerDown);

    map.once('rendercomplete', () => onReady?.());
    if (perfEnabled()) map.on('postrender', () => markMapRender('amap', performance.now()));

    // 悬停拾取：pointermove 可能一帧来好几次，合并到下一帧只拾取一次；拖动、缩放动画中跳过
    let hoverFrame = 0;
    let hoverPixel: number[] | undefined;
    let cursor = '';
    const pick = () => {
      hoverFrame = 0;
      if (!hoverPixel || view.getInteracting() || view.getAnimating()) return;
      const f = map.forEachFeatureAtPixel(hoverPixel, (x) => x, { layerFilter: (l) => l === hulls });
      const key = (f?.get('tac') as TrackingArea | undefined)?.key;
      const nextCursor = key ? 'pointer' : '';
      if (nextCursor !== cursor) {
        cursor = nextCursor;
        el.style.cursor = cursor;
      }
      if (key !== state.current.hovered) handlers.current.onHover(key);
    };
    map.on('pointermove', (event) => {
      if (event.dragging) return;
      hoverPixel = event.pixel;
      hoverFrame ||= requestAnimationFrame(pick);
    });
    // 鼠标离开地图：清掉地图造成的悬停高亮，不然最后一个跟踪区一直亮着
    const onPointerLeave = () => {
      hoverPixel = undefined;
      if (cursor) {
        cursor = '';
        el.style.cursor = '';
      }
      if (state.current.hovered !== undefined) handlers.current.onHover(undefined);
    };
    el.addEventListener('pointerleave', onPointerLeave);
    map.on('singleclick', (event) => {
      // 凸包会重叠：点到多个时取面积最小的（最具体的那个）
      const hits: TrackingArea[] = [];
      map.forEachFeatureAtPixel(event.pixel, (x) => void hits.push(x.get('tac') as TrackingArea), {
        layerFilter: (l) => l === hulls,
      });
      hits.sort((a, b) => a.areaKm2 - b.areaKm2);
      handlers.current.onSelect(hits[0]?.key);
    });
    mapRef.current = map;
    return () => {
      cancelAnimationFrame(hoverFrame);
      el.removeEventListener('keydown', onKeyDown);
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerleave', onPointerLeave);
      actions.current = undefined;
      map.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    hullSource.current.clear(true);
    hullSource.current.addFeatures(
      tacs
        .filter((tac) => tac.hull.length >= 4)
        .map((tac) => {
          let f = features.current.get(tac);
          if (!f) {
            f = new Feature(new Polygon([tac.hull]));
            f.set('tac', tac);
            features.current.set(tac, f);
          }
          return f;
        }),
    );
  }, [tacs]);

  useEffect(() => {
    hullLayer.current?.changed();
  }, [selected, hoveredKey, dark]);

  useEffect(() => {
    cellSource.current.clear(true);
    const map = mapRef.current;
    if (!selected || !map || !ds) return;
    cellSource.current.addFeatures(
      selected.cells.map((i) => {
        const f = new Feature(new Point([mercatorX(ds.lon[i]), mercatorY(ds.lat[i])]));
        f.set('color', RADIO_COLOR[radioOf(ds, i)]);
        return f;
      }),
    );
    if (selected.hull.length >= 4) {
      map.getView().cancelAnimations();
      map.getView().fit(new Polygon([selected.hull]), {
        padding: [96, 48, 48, 48],
        maxZoom: 14,
        duration: prefersReducedMotion() ? 0 : 500,
      });
    }
  }, [selected, ds]);

  return <TacMapFrame elRef={elRef} actions={actions} />;
});
