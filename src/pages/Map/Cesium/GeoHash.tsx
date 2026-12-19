/**
 * 全美基站密度：OpenCelliD 众包测到的 68.9 万个美国小区（CC BY-SA 4.0），按 GeoHash 合并成格子，
 * 每格一根柱子，柱高是小区数，颜色是小区数或 5G 占比。城市名来自 Natural Earth 居民点（公有领域）。
 *
 * 做法参考 kepler.gl 的三维网格图层和 Google Maps 的地点卡片：
 * - 一开场就是斜视的全国，柱高差一眼看出东西海岸和内陆的落差；
 * - 悬停出卡片（城市、GeoHash、小区数、5G 占比），点击打开右栏明细，左栏排行与地图双向联动；
 * - 精度 3（约 156 公里）看全国格局，精度 4（约 39 公里）看都市区内部；
 * - 地址栏记录精度、指标和选中的格子（?p=&m=&g=），复制链接能回到同一个画面。
 */
import { ON_DEMAND_RENDERING, requestFrame, useCesiumViewer } from '@/components/CesiumViewer';
import { isNavigating } from '@/components/CesiumViewer/navigation';
import { rampColor, rampGradientCss } from '@/components/CesiumViewer/palette';
import DemoPage from '@/components/DemoPage';
import { whenQuiet, type QuietHandle } from '@/utils/whenQuiet';
import { useIntl } from '@umijs/max';
import { Alert, Button } from 'antd';
import * as Cesium from 'cesium';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CesiumMap } from '../Shared/CesiumMap';
import { DataBadge, MapWorkbench } from '../Shared/MapWorkbench';
import { useTipPosition } from '../Shared/useTipPosition';
import {
  aggregateByGeohash,
  loadUsDensity,
  namePlace,
  nrShare,
  type HashCell,
  type Place,
  type UsGrid,
} from '../Shared/usGridData';
import { createDensityLayer, type DensityColumn, type DensityLayer } from './DensityLayer';
import {
  DensityCellPanel,
  DensityLeftPanel,
  DensityLegend,
  MIN_FOR_SHARE,
  NR_RAMP,
  NR_SCALE_MAX,
  placeName,
  PRECISIONS,
  THIN_CSS,
  type DensityMetric,
  type DensityPrecision,
  type RankedCell,
} from './DensityPanels';

/** 本土 48 州斜视全景：相机在墨西哥湾以南，俯角 62°；比美国中心偏西一点，让开左侧图层卡片后全国居中 */
const HOME: [number, number, number] = [-99.5, 18.5, 4_100_000];
/** 悬停拾取的最短间隔（毫秒） */
const HOVER_PICK_MS = 80;
const ENTRY = { heading: 0, pitch: Cesium.Math.toRadians(-62) };
/** 最高那根柱子的高度（米）：格子越小柱子越矮，免得都市区里一片针 */
const MAX_HEIGHT: Record<DensityPrecision, number> = { 3: 520_000, 4: 180_000 };
const RANK_SIZE = 15;
const LABELS = 6;

interface CellName {
  name: string;
  near: boolean;
}

const nameCells = (cells: readonly HashCell[], places: readonly Place[], zh: boolean) =>
  cells.map((c): CellName | undefined => {
    const hit = namePlace(c, places);
    return hit ? { name: placeName(hit.place, zh), near: hit.near } : undefined;
  });

const nrColor = (share: number) => {
  const t = Math.min(1, share / NR_SCALE_MAX) * (NR_RAMP.length - 1);
  const i = Math.min(NR_RAMP.length - 2, Math.floor(t));
  const a = Cesium.Color.fromCssColorString(NR_RAMP[i]);
  const b = Cesium.Color.fromCssColorString(NR_RAMP[i + 1]);
  return Cesium.Color.lerp(a, b, t - i, new Cesium.Color()).toCssColorString();
};
const NR_GRADIENT = `linear-gradient(90deg, ${NR_RAMP.join(', ')})`;

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const precision = Number(p.get('p'));
  return {
    precision: (PRECISIONS as readonly number[]).includes(precision) ? (precision as DensityPrecision) : 3,
    metric: (p.get('m') === 'nr' ? 'nr' : 'count') as DensityMetric,
    hash: p.get('g') ?? undefined,
  };
};

const writeQuery = (precision: number, metric: DensityMetric, hash: string | undefined) => {
  const url = new URL(window.location.href);
  url.searchParams.set('p', String(precision));
  url.searchParams.set('m', metric);
  if (hash) url.searchParams.set('g', hash);
  else url.searchParams.delete('g');
  window.history.replaceState(window.history.state, '', url);
};

export default function GeoHashPage() {
  const intl = useIntl();
  const zh = intl.locale.startsWith('zh');
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const fmt = useCallback((n: number) => n.toLocaleString(intl.locale), [intl]);
  const initial = useMemo(readQuery, []);
  const [data, setData] = useState<{ grid: UsGrid; places: Place[] }>();
  const [loadError, setLoadError] = useState<string>();
  const [precision, setPrecision] = useState<DensityPrecision>(initial.precision);
  const [metric, setMetric] = useState<DensityMetric>(initial.metric);
  const [selectedHash, setSelectedHash] = useState(initial.hash);
  const [hovered, setHovered] = useState<number>();
  // 悬停卡片：指向哪一格走 React（只在格子变了时渲染），位置直接改 DOM，鼠标移动不重渲染整页
  const [tip, setTip] = useState<{ index: number }>();
  const tipPos = useTipPosition();
  const moveTipTo = tipPos.move;
  const layerRef = useRef<DensityLayer | undefined>(undefined);

  useEffect(() => {
    loadUsDensity().then(setData, (error: unknown) => setLoadError(String(error)));
  }, []);

  // 按精度合并、给格子起名都要扫一遍全部数据（精度 4 约 7,900 格，起名约 50 毫秒）：
  // 按精度缓存，切回看过的精度不再重算；另一个精度在空闲时先算好，第一次切换也不卡
  const aggregates = useRef(new Map<string, { cells: HashCell[]; names: (CellName | undefined)[] }>());
  const derive = useCallback(
    (p: DensityPrecision) => {
      if (!data) return { cells: [] as HashCell[], names: [] as (CellName | undefined)[] };
      const key = `${p}-${zh ? 'zh' : 'en'}`;
      let hit = aggregates.current.get(key);
      if (!hit) {
        const list = aggregates.current.get(`${p}-${zh ? 'en' : 'zh'}`)?.cells ?? aggregateByGeohash(data.grid, p);
        hit = { cells: list, names: nameCells(list, data.places, zh) };
        aggregates.current.set(key, hit);
      }
      return hit;
    },
    [data, zh],
  );
  const { cells, names } = useMemo(() => derive(precision), [derive, precision]);
  useEffect(() => {
    if (!data) return undefined;
    const others = PRECISIONS.filter((p) => p !== precision);
    // 一次只算一个精度，用户停手、浏览器空闲时才算（utils/whenQuiet），不挤进拖动和悬停
    let handle: QuietHandle | undefined;
    const step = () => {
      const p = others.shift();
      if (p === undefined) return;
      derive(p);
      if (others.length) handle = whenQuiet(step);
    };
    handle = whenQuiet(step);
    return () => handle?.cancel();
  }, [data, derive, precision]);
  const indexOfHash = useMemo(() => new Map(cells.map((c, i) => [c.hash, i])), [cells]);
  const selected = selectedHash === undefined ? undefined : indexOfHash.get(selectedHash);

  const stats = useMemo(() => {
    let total = 0;
    let nr = 0;
    cells.forEach((c) => {
      total += c.total;
      nr += c.nr;
    });
    const top = Math.max(1, Math.ceil(cells.length * 0.05));
    const topTotal = cells.slice(0, top).reduce((s, c) => s + c.total, 0);
    return { total, nationalNr: total ? nr / total : 0, topShare: total ? topTotal / total : 0 };
  }, [cells]);

  const ranking: RankedCell[] = useMemo(() => {
    const order =
      metric === 'count'
        ? cells.map((_, i) => i)
        : cells
            .map((_, i) => i)
            .filter((i) => cells[i].total >= MIN_FOR_SHARE[precision])
            .sort((a, b) => nrShare(cells[b]) - nrShare(cells[a]));
    return order.slice(0, RANK_SIZE).map((index) => ({
      index,
      cell: cells[index],
      name: names[index]?.name,
      near: names[index]?.near ?? false,
    }));
  }, [cells, names, metric, precision]);

  const columns: DensityColumn[] = useMemo(() => {
    const max = cells[0]?.total ?? 1;
    // 颜色按排名分位（kepler.gl 默认的 quantile）：小区数是长尾分布，按数值映射时九成格子挤在同一段颜色里；
    // 按分位映射后每段颜色的格子数大致相等，城市、郊县、空旷地区一层层分得开。cells 已按小区数降序
    const last = Math.max(1, cells.length - 1);
    return cells.map((cell, rank) => ({
      cell,
      // 平方根映射：线性时两三根柱子顶天、其余全趴在地上；开方后中等城市也有高差，最高的仍最高
      height: Math.max(6_000, Math.sqrt(cell.total / max) * MAX_HEIGHT[precision]),
      color:
        metric === 'count'
          ? rampColor(1 - rank / last)
          : cell.total >= MIN_FOR_SHARE[precision]
            ? nrColor(nrShare(cell))
            : THIN_CSS,
    }));
  }, [cells, metric, precision]);

  const { containerRef, viewer, error, basemapFailed, retry } = useCesiumViewer({
    home: HOME,
    entry: ENTRY,
    // 画面只在交互时变化：按需渲染，静止不出帧
    viewerOptions: ON_DEMAND_RENDERING,
  });

  // 图层与拾取：Viewer 就绪后建一次
  useEffect(() => {
    if (!viewer) return undefined;
    const layer = createDensityLayer(viewer, '500 12px system-ui, sans-serif');
    layerRef.current = layer;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    let pending: Cesium.Cartesian2 | undefined;
    let raf = 0;
    let lastPick = 0;
    const moveTip = ({ x, y }: Cesium.Cartesian2) => moveTipTo(x, y);
    // 柱子是一个合批的 Primitive，只能走 GPU 拾取：每秒最多拾取 12 次（够跟手），其余帧只记位置
    const onFrame = (now: number) => {
      raf = 0;
      if (!pending || viewer.isDestroyed()) return;
      // 拖动、滚轮期间不拾取（逐帧 scene.pick 是拖动时最大的开销），也不挂悬停卡片
      if (isNavigating(viewer)) {
        setTip(undefined);
        return;
      }
      if (now - lastPick < HOVER_PICK_MS) {
        // 两次拾取之间卡片照样跟着鼠标走
        moveTip(pending);
        raf = requestAnimationFrame(onFrame);
        return;
      }
      lastPick = now;
      const at = pending;
      const index = layer.pick(at);
      setHovered(index);
      moveTip(at);
      setTip((prev) => (prev?.index === index ? prev : index === undefined ? undefined : { index }));
      viewer.scene.canvas.style.cursor = index === undefined ? '' : 'pointer';
    };
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      pending = Cesium.Cartesian2.clone(movement.endPosition, pending);
      if (!raf) raf = requestAnimationFrame(onFrame);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    return () => {
      cancelAnimationFrame(raf);
      handler.destroy();
      layer.destroy();
      layerRef.current = undefined;
    };
  }, [viewer, moveTipTo]);

  // 柱子与柱顶城市名
  useEffect(() => {
    const layer = layerRef.current;
    if (!viewer || !layer || columns.length === 0) return;
    // 东北走廊（华盛顿、费城、纽约、波特兰）的格子挨在一起，标签会叠成一团：
    // 按排名依次挑，离已挑标签不到 3 个格子宽的跳过（Mapbox 的标签避让也是先到先得）
    const picked: typeof ranking = [];
    for (const r of ranking) {
      if (picked.length >= LABELS) break;
      const gap = (r.cell.east - r.cell.west) * 4;
      if (picked.every((p) => Math.hypot(p.cell.lon - r.cell.lon, p.cell.lat - r.cell.lat) >= gap)) picked.push(r);
    }
    const labels = picked.map((r) => ({
      index: r.index,
      text: `${r.name ?? r.cell.hash}  ${metric === 'count' ? fmt(r.cell.total) : `${Math.round(nrShare(r.cell) * 100)}%`}`,
    }));
    // 同一精度的柱子位置和高度不变：带上精度做 key，切指标、切回看过的精度都不重建几何
    layer.set(columns, labels, String(precision));
  }, [viewer, columns, ranking, metric, fmt, precision]);

  useEffect(() => {
    layerRef.current?.highlight(hovered, selected);
  }, [hovered, selected, columns]);

  useEffect(() => {
    writeQuery(precision, metric, selectedHash);
  }, [precision, metric, selectedHash]);

  // 点击柱子选中；点空白处取消
  useEffect(() => {
    if (!viewer) return undefined;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const index = layerRef.current?.pick(click.position);
      setSelectedHash(index === undefined ? undefined : cells[index]?.hash);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    return () => handler.destroy();
  }, [viewer, cells]);

  const flyToCell = useCallback(
    (cell: HashCell) => {
      if (!viewer) return;
      const radius = Math.max(cell.east - cell.west, cell.north - cell.south) * 111_000;
      viewer.camera.flyToBoundingSphere(
        new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(cell.lon, cell.lat, 0), radius),
        { offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-38), radius * 9), duration: 1.4 },
      );
      requestFrame(viewer);
    },
    [viewer],
  );

  const overview = useCallback(() => {
    viewer?.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(...HOME),
      orientation: { heading: ENTRY.heading, pitch: ENTRY.pitch, roll: 0 },
      duration: 1.4,
    });
  }, [viewer]);

  const select = useCallback(
    (index: number) => {
      const cell = cells[index];
      if (!cell) return;
      setSelectedHash(cell.hash);
      flyToCell(cell);
    },
    [cells, flyToCell],
  );

  const changePrecision = useCallback((p: DensityPrecision) => {
    setPrecision(p);
    // 换精度后原来的格子不存在了：清掉选中，免得右栏对着一个不存在的格子
    setSelectedHash(undefined);
    setHovered(undefined);
    setTip(undefined);
  }, []);

  const rankOf = useMemo(() => new Map(cells.map((c, i) => [c.hash, i + 1])), [cells]);
  const tipCell = tip ? cells[tip.index] : undefined;
  const selCell = selected === undefined ? undefined : cells[selected];

  return (
    <DemoPage dense descriptionId="page.cesium.geohash.desc" source="src/pages/Map/Cesium/GeoHash.tsx">
      <MapWorkbench
        left={
          data ? (
            <DensityLeftPanel
              precision={precision}
              onPrecision={changePrecision}
              metric={metric}
              onMetric={setMetric}
              totalCells={stats.total}
              hashCells={cells.length}
              nationalNr={stats.nationalNr}
              topShare={stats.topShare}
              ranking={ranking}
              selected={selected}
              onSelect={select}
              onHover={setHovered}
            />
          ) : null
        }
        right={
          data && selCell && selected !== undefined ? (
            <DensityCellPanel
              cell={selCell}
              rank={rankOf.get(selCell.hash) ?? 0}
              of={cells.length}
              name={names[selected]?.name}
              near={names[selected]?.near ?? false}
              nationalNr={stats.nationalNr}
              places={data.places}
              onLocate={() => flyToCell(selCell)}
              onClose={() => setSelectedHash(undefined)}
            />
          ) : undefined
        }
      >
        <CesiumMap
          containerRef={containerRef}
          viewer={viewer}
          error={error}
          basemapFailed={basemapFailed}
          onRetryBasemap={retry}
        >
          {loadError && (
            <div className="absolute inset-x-3 top-3 z-20">
              <Alert type="error" showIcon title={loadError} />
            </div>
          )}
          {viewer && (
            <div className="map-wb-toolbar">
              <Button size="small" onClick={overview}>
                {t('density.overview')}
              </Button>
            </div>
          )}
          {data && (
            <DensityLegend
              metric={metric}
              ticks={[cells[cells.length - 1]?.total ?? 0, cells[cells.length >> 1]?.total ?? 0, cells[0]?.total ?? 1]}
              ramp={metric === 'count' ? rampGradientCss() : NR_GRADIENT}
            />
          )}
          {tip && tipCell && (
            <div ref={tipPos.ref} className="map-wb-tip absolute z-10" style={tipPos.style()}>
              <div className="font-semibold">
                {names[tip.index]
                  ? names[tip.index]!.near
                    ? t('density.near', { name: names[tip.index]!.name })
                    : names[tip.index]!.name
                  : t('density.unnamed')}
                <span className="ml-1.5 font-mono font-normal opacity-60">{tipCell.hash}</span>
              </div>
              {t('density.tip', {
                n: fmt(tipCell.total),
                share:
                  tipCell.total >= MIN_FOR_SHARE[precision]
                    ? `${Math.round(nrShare(tipCell) * 100)}%`
                    : t('density.tip.thin'),
              })}
            </div>
          )}
          <DataBadge>{t('density.badge')}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
