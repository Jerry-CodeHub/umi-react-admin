/**
 * 配置了 AMAP_KEY 时用高德 JS API 2.0 画同一张图（直接调 API，不经 @pansy/react-amap：
 * 它的 Marker 依赖 React 19 已删除的 unmountComponentAtNode）。
 * 美国境内高德不做坐标偏移（GCJ-02 只用于中国大陆），经纬度直接用。
 */
import { markMapRender, perfEnabled } from '@/components/MapPerf/perfStore';
import { readBuildGlobal } from '@/utils/buildGlobals';
import { load } from '@pansy/amap-api-loader';
import { useEffect, useRef, useState } from 'react';
import { OPERATOR_COLOR, RADIO_COLOR, radioOf } from '../Shared/cellData';
import { toLngLat, type TacMapProps } from './tacMapTypes';

const amapSecurityCode = readBuildGlobal('AMAP_SECURITY_CODE');
if (typeof window !== 'undefined' && amapSecurityCode && !window._AMapSecurityConfig) {
  window._AMapSecurityConfig = { securityJsCode: amapSecurityCode };
}

const amapKey = readBuildGlobal('AMAP_KEY');

export const hasAmapKey = () => Boolean(amapKey);

export function TacMapAmap({ ds, tacs, selected, hoveredKey, dark, onSelect, onHover, onReady, onError }: TacMapProps) {
  const elRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<typeof AMap | undefined>(undefined);
  const mapRef = useRef<AMap.Map | undefined>(undefined);
  const polygonsRef = useRef(new Map<string, AMap.Polygon>());
  const cellsRef = useRef<AMap.CircleMarker[]>([]);
  const [ready, setReady] = useState(0);
  const handlers = useRef({ onSelect, onHover, onReady, onError });
  handlers.current = { onSelect, onHover, onReady, onError };
  const tacByKey = useRef(new Map(tacs.map((tac) => [tac.key, tac])));
  tacByKey.current = new Map(tacs.map((tac) => [tac.key, tac]));

  useEffect(() => {
    if (!amapKey || !elRef.current) return undefined;
    const polygons = polygonsRef.current;
    let disposed = false;
    load({ key: amapKey, version: '2.0' })
      .then((api) => {
        if (disposed || !elRef.current) return;
        apiRef.current = api;
        const map = new api.Map(elRef.current, {
          center: [-118.22, 34.0],
          zoom: 9.6,
          mapStyle: dark ? 'amap://styles/dark' : 'amap://styles/whitesmoke',
        } as AMap.Map.Options);
        mapRef.current = map;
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
      })
      .catch(
        (error: unknown) =>
          !disposed && handlers.current.onError?.(error instanceof Error ? error.message : String(error)),
      );
    return () => {
      disposed = true;
      polygons.clear();
      cellsRef.current = [];
      mapRef.current?.destroy();
      mapRef.current = undefined;
    };
  }, [dark]);

  // 跟踪区多边形：随列表筛选增删
  useEffect(() => {
    const api = apiRef.current;
    const map = mapRef.current;
    if (!api || !map) return;
    map.remove([...polygonsRef.current.values()]);
    polygonsRef.current.clear();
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
        polygonsRef.current.set(tac.key, polygon);
        return polygon;
      });
    map.add(polygons);
  }, [tacs, ready]);

  // 选中 / 悬停：只改样式，不重建
  useEffect(() => {
    for (const [key, polygon] of polygonsRef.current) {
      const tac = tacByKey.current.get(key);
      if (!tac) continue;
      const mode = key === selected?.key ? 'sel' : key === hoveredKey ? 'hover' : selected ? 'dim' : 'norm';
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
    if (!selected) return;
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

  return <div ref={elRef} className="absolute inset-0" />;
}
