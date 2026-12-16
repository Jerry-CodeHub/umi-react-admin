/**
 * 配置了 AMAP_KEY 时用高德 JS API 2.0 画同一张图（直接调 API，不经 @pansy/react-amap：
 * 它的 Marker 依赖 React 19 已删除的 unmountComponentAtNode）。
 * 美国境内高德不做坐标偏移（GCJ-02 只用于中国大陆），经纬度直接用。
 * 这个模块由页面按需加载：没有 Key 的部署（演示站）根本不下载它和高德加载器。
 * 交互与 OpenLayers 版一致：缓动拖动、滚轮缩放、双击放大 / Shift 双击缩小（以鼠标处为锚点）、
 * 地图获得焦点后 + / - / 方向键 / 0，右上同一套缩放按钮。
 */
import { markMapRender, perfEnabled } from '@/components/MapPerf/perfStore';
import { readBuildGlobal } from '@/utils/buildGlobals';
import { load } from '@pansy/amap-api-loader';
import { memo, useEffect, useRef, useState } from 'react';
import { OPERATOR_COLOR, RADIO_COLOR, radioOf } from '../Shared/cellData';
import { mercatorX, mercatorY } from '../Shared/hexbin';
import { TacMapFrame, handleZoomKey, type MapActions } from './TacMapNav';
import { toLngLat, type TacMapProps } from './tacMapTypes';

const amapSecurityCode = readBuildGlobal('AMAP_SECURITY_CODE');
if (typeof window !== 'undefined' && amapSecurityCode && !window._AMapSecurityConfig) {
  window._AMapSecurityConfig = { securityJsCode: amapSecurityCode };
}

const amapKey = readBuildGlobal('AMAP_KEY');

const HOME_CENTER: [number, number] = [-118.22, 34.0];
const HOME_ZOOM = 9.6;
const ZOOMS: [number, number] = [8, 17];
/** 方向键一次平移的像素 */
const PAN_PX = 100;
const mapStyle = (dark: boolean) => (dark ? 'amap://styles/dark' : 'amap://styles/whitesmoke');

export const TacMapAmap = memo(function TacMapAmap({
  ds,
  tacs,
  selected,
  hoveredKey,
  dark,
  onSelect,
  onHover,
  onReady,
  onError,
}: TacMapProps) {
  const elRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<typeof AMap | undefined>(undefined);
  const mapRef = useRef<AMap.Map | undefined>(undefined);
  const polygonsRef = useRef(new Map<string, AMap.Polygon>());
  const cellsRef = useRef<AMap.CircleMarker[]>([]);
  const actions = useRef<MapActions | undefined>(undefined);
  /** 每个多边形当前的样式模式；多边形重建时清空 */
  const modes = useRef(new Map<string, string>());
  /** 双击缩放：覆盖物默认不冒泡，多边形上的双击要单独转给它 */
  const dblClickRef = useRef<((event: unknown) => void) | undefined>(undefined);
  const [ready, setReady] = useState(0);
  const handlers = useRef({ onSelect, onHover, onReady, onError });
  handlers.current = { onSelect, onHover, onReady, onError };
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const tacByKey = useRef(new Map(tacs.map((tac) => [tac.key, tac])));
  tacByKey.current = new Map(tacs.map((tac) => [tac.key, tac]));

  // 地图只建一次；切换明暗只换底图样式，不销毁重建（原来每次切主题都重新加载整张图）
  useEffect(() => {
    if (!amapKey || !elRef.current) return undefined;
    const el = elRef.current;
    const polygons = polygonsRef.current;
    const modeCache = modes.current;
    let disposed = false;
    const onKeyDown = (event: KeyboardEvent) => {
      const map = mapRef.current;
      if (!map || !actions.current || handleZoomKey(event, actions.current)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const pan = { ArrowLeft: [PAN_PX, 0], ArrowRight: [-PAN_PX, 0], ArrowUp: [0, PAN_PX], ArrowDown: [0, -PAN_PX] }[
        event.key
      ];
      if (!pan) return;
      event.preventDefault();
      map.panBy(pan[0], pan[1]);
    };
    const onPointerDown = () => {
      if (document.activeElement !== el) el.focus({ preventScroll: true });
    };
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('pointerdown', onPointerDown);
    load({ key: amapKey, version: '2.0' })
      .then((api) => {
        if (disposed || !elRef.current) return;
        apiRef.current = api;
        const map = new api.Map(elRef.current, {
          center: HOME_CENTER,
          zoom: HOME_ZOOM,
          zooms: ZOOMS,
          mapStyle: mapStyle(darkRef.current),
          dragEnable: true,
          jogEnable: true,
          animateEnable: true,
          scrollWheel: true,
          // 键盘和双击自己处理：高德的键盘在页面级监听、双击不支持 Shift 缩小
          keyboardEnable: false,
          doubleClickZoom: false,
        } as AMap.Map.Options);
        mapRef.current = map;
        const clamp = (z: number) => Math.min(ZOOMS[1], Math.max(ZOOMS[0], z));
        actions.current = {
          zoomBy: (delta) => map.setZoom(clamp(map.getZoom() + delta)),
          home: () => map.setZoomAndCenter(HOME_ZOOM, HOME_CENTER),
        };
        setReady((n) => n + 1);
        map.on('complete', () => {
          handlers.current.onReady?.();
          if (perfEnabled()) markMapRender('amap', performance.now());
        });
        // 高德没有逐帧渲染事件：拖动、缩放时每次重绘都会触发 mapmove / zoomchange，用它们记帧，帧率才是真实的交互帧率
        if (perfEnabled()) {
          const onFrame = () => markMapRender('amap', performance.now());
          map.on('mapmove', onFrame);
          map.on('zoomchange', onFrame);
        }
        map.on('click', () => handlers.current.onSelect(undefined));
        // 双击以鼠标处为锚点缩放一级：缩放后鼠标下还是同一个地方（Google 地图同款），Shift 双击缩小
        dblClickRef.current = (event: unknown) => {
          const e = event as { lnglat?: AMap.LngLat; originEvent?: MouseEvent };
          if (!e.lnglat) return;
          const from = map.getZoom();
          const to = clamp(from + (e.originEvent?.shiftKey ? -1 : 1));
          const k = 2 ** (from - to);
          const c = map.getCenter();
          const [px, py] = [mercatorX(e.lnglat.getLng()), mercatorY(e.lnglat.getLat())];
          const [cx, cy] = [mercatorX(c.getLng()), mercatorY(c.getLat())];
          map.setZoomAndCenter(to, toLngLat([px + (cx - px) * k, py + (cy - py) * k]));
        };
        map.on('dblclick', (event: unknown) => dblClickRef.current?.(event));
      })
      .catch(
        (error: unknown) =>
          !disposed && handlers.current.onError?.(error instanceof Error ? error.message : String(error)),
      );
    return () => {
      disposed = true;
      el.removeEventListener('keydown', onKeyDown);
      el.removeEventListener('pointerdown', onPointerDown);
      polygons.clear();
      cellsRef.current = [];
      actions.current = undefined;
      dblClickRef.current = undefined;
      modeCache.clear();
      mapRef.current?.destroy();
      mapRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    mapRef.current?.setMapStyle(mapStyle(dark));
  }, [dark]);

  // 跟踪区多边形：随列表筛选增删
  useEffect(() => {
    const api = apiRef.current;
    const map = mapRef.current;
    if (!api || !map) return;
    map.remove([...polygonsRef.current.values()]);
    polygonsRef.current.clear();
    modes.current.clear();
    const polygons = tacs
      .filter((tac) => tac.hull.length >= 4)
      .map((tac) => {
        const polygon = new api.Polygon({
          path: tac.hull.map(toLngLat),
          fillColor: OPERATOR_COLOR[tac.operator],
          fillOpacity: 0.04,
          strokeColor: OPERATOR_COLOR[tac.operator],
          strokeOpacity: 0.6,
          strokeWeight: 1,
          cursor: 'pointer',
        } as AMap.Polygon.Options);
        polygon.on('click', () => handlers.current.onSelect(tac.key));
        polygon.on('mouseover', () => handlers.current.onHover(tac.key));
        polygon.on('mouseout', () => handlers.current.onHover(undefined));
        polygon.on('dblclick', (event: unknown) => dblClickRef.current?.(event));
        polygonsRef.current.set(tac.key, polygon);
        return polygon;
      });
    map.add(polygons);
  }, [tacs, ready]);

  // 选中 / 悬停：只改样式，不重建；只改模式变了的那几个（悬停时原来每次给全部多边形 setOptions）
  useEffect(() => {
    for (const [key, polygon] of polygonsRef.current) {
      const tac = tacByKey.current.get(key);
      if (!tac) continue;
      const mode = key === selected?.key ? 'sel' : key === hoveredKey ? 'hover' : selected ? 'dim' : 'norm';
      if (modes.current.get(key) === mode) continue;
      modes.current.set(key, mode);
      polygon.setOptions({
        // 与 OpenLayers 版同一套：常态淡填充半透明细边，选中 / 悬停才实色粗边
        fillOpacity: { sel: 0.22, hover: 0.19, dim: 0.02, norm: 0.04 }[mode],
        strokeWeight: { sel: 3, hover: 2.5, dim: 0.75, norm: 1 }[mode],
        strokeOpacity: { sel: 1, hover: 1, dim: 0.25, norm: 0.6 }[mode],
        zIndex: { sel: 13, hover: 12, dim: 10, norm: 11 }[mode],
      } as AMap.Polygon.Options);
    }
  }, [selected, hoveredKey, tacs, ready]);

  useEffect(() => {
    const api = apiRef.current;
    const map = mapRef.current;
    if (!api || !map) return;
    map.remove(cellsRef.current);
    cellsRef.current = [];
    if (!selected || !ds) return;
    cellsRef.current = selected.cells.map(
      (i) =>
        new api.CircleMarker({
          center: new api.LngLat(ds.lon[i], ds.lat[i]),
          radius: 3.5,
          fillColor: RADIO_COLOR[radioOf(ds, i)],
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 1,
          zIndex: 20,
        } as AMap.CircleMarker.Options),
    );
    map.add(cellsRef.current);
    const polygon = polygonsRef.current.get(selected.key);
    if (polygon) map.setFitView([polygon], false, [96, 48, 48, 48], 14);
  }, [selected, ds, ready]);

  return <TacMapFrame elRef={elRef} actions={actions} />;
});
