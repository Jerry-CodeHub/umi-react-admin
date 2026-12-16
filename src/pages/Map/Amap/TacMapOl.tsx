/**
 * 没有高德 Key 时的底图：OpenLayers + OpenStreetMap（三个部署环境都没有配置 AMAP_KEY）。
 * 画法与高德版一致：跟踪区凸包按运营商着色，选中的跟踪区加粗并画出区内小区，其余变淡。
 */
import { markMapRender, perfEnabled } from '@/components/MapPerf/perfStore';
import Feature, { type FeatureLike } from 'ol/Feature';
import Map from 'ol/Map';
import View from 'ol/View';
import { ScaleLine, Zoom } from 'ol/control';
import Point from 'ol/geom/Point';
import Polygon from 'ol/geom/Polygon';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import 'ol/ol.css';
import { fromLonLat, transformExtent } from 'ol/proj';
import OSM from 'ol/source/OSM';
import VectorSource from 'ol/source/Vector';
import { Circle, Fill, Stroke, Style } from 'ol/style';
import { useEffect, useRef } from 'react';
import { OPERATOR_COLOR, RADIO_COLOR, radioOf } from '../Shared/cellData';
import { mercatorX, mercatorY } from '../Shared/hexbin';
import type { TrackingArea } from '../Shared/tacData';
import type { TacMapProps } from './tacMapTypes';

const LA_VIEW = transformExtent([-118.75, 33.62, -117.68, 34.38], 'EPSG:4326', 'EPSG:3857');

export function TacMapOl({ ds, tacs, selected, hoveredKey, dark, onSelect, onHover, onReady }: TacMapProps) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Map | undefined>(undefined);
  const hullSource = useRef(new VectorSource());
  const cellSource = useRef(new VectorSource());
  const hullLayer = useRef<VectorLayer<VectorSource> | undefined>(undefined);
  const state = useRef({ selected: selected?.key, hovered: hoveredKey, dark });
  state.current = { selected: selected?.key, hovered: hoveredKey, dark };
  const handlers = useRef({ onSelect, onHover });
  handlers.current = { onSelect, onHover };

  useEffect(() => {
    if (!elRef.current) return undefined;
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
      target: elRef.current,
      layers: [new TileLayer({ source: new OSM({ attributions: [] }), className: 'basemap-tiles' }), hulls, cells],
      controls: [new Zoom(), new ScaleLine({ units: 'us' })],
      view: new View({ center: fromLonLat([-118.22, 34.0]), zoom: 9.5, minZoom: 8, maxZoom: 17 }),
    });
    map.getView().fit(LA_VIEW, { padding: [72, 24, 24, 24] });
    map.once('rendercomplete', () => onReady?.());
    if (perfEnabled()) map.on('postrender', () => markMapRender('amap', performance.now()));
    map.on('pointermove', (event) => {
      if (event.dragging) return;
      const f = map.forEachFeatureAtPixel(event.pixel, (x) => x, { layerFilter: (l) => l === hulls });
      const key = (f?.get('tac') as TrackingArea | undefined)?.key;
      (map.getTargetElement() as HTMLElement | null)?.style.setProperty('cursor', key ? 'pointer' : '');
      if (key !== state.current.hovered) handlers.current.onHover(key);
    });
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
    return () => map.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    hullSource.current.clear(true);
    hullSource.current.addFeatures(
      tacs
        .filter((tac) => tac.hull.length >= 4)
        .map((tac) => {
          const f = new Feature(new Polygon([tac.hull]));
          f.set('tac', tac);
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
    if (!selected || !map) return;
    cellSource.current.addFeatures(
      selected.cells.map((i) => {
        const f = new Feature(new Point([mercatorX(ds.lon[i]), mercatorY(ds.lat[i])]));
        f.set('color', RADIO_COLOR[radioOf(ds, i)]);
        return f;
      }),
    );
    if (selected.hull.length >= 4) {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      map
        .getView()
        .fit(new Polygon([selected.hull]), { padding: [96, 48, 48, 48], maxZoom: 14, duration: reduced ? 0 : 500 });
    }
  }, [selected, ds]);

  return <div ref={elRef} className="absolute inset-0" />;
}
