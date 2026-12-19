/**
 * 覆盖预测：整个洛杉矶盆地每 280 米一格，预测 T-Mobile、AT&T、Verizon 的 4G / 5G 信号。
 * 基站位置来自 OpenCelliD 2026-10 快照（CC BY-SA 4.0），按 eNB / gNB 并站；传播模型与路测页相同。
 *
 * 版式取自网络规划工具（Atoll、Planet、Ookla Cell Analytics）和运营商官网覆盖地图：
 * - 三种着色一键切换：信号强度分档（运营商覆盖地图的五档）、主服务站（规划工具的 Best Server 图）、
 *   重叠覆盖数（排查导频污染）；
 * - 数据太稀的地方留空并单独说明，不把「没人测过」画成「信号差」；
 * - 鼠标划过随时读数，点一下固定读数：最强的三个站各拉一条线，标出信号和距离；
 * - 运营商、制式、着色、读数点都写进地址栏，复制链接就是同一个画面。
 */
import { ON_DEMAND_RENDERING, useCesiumViewer } from '@/components/CesiumViewer';
import DemoPage from '@/components/DemoPage';
import { whenQuiet, type QuietHandle } from '@/utils/whenQuiet';
import { Alert, Spin } from 'antd';
import * as Cesium from 'cesium';
import { useEffect, useMemo, useRef, useState } from 'react';
import { OPERATOR_NAME } from '../OpenLayers/FilterPanel';
import { dayToIso, loadCells, type CellDataset } from '../Shared/cellData';
import { CesiumMap } from '../Shared/CesiumMap';
import {
  computeCoverage,
  gridIndexAt,
  readPoint,
  type CoverageRadio,
  type CoverageResult,
  type PointReading,
} from '../Shared/coverageModel';
import { rsrpBin } from '../Shared/driveData';
import { DataBadge, isTypingTarget, MapWorkbench } from '../Shared/MapWorkbench';
import { useTipPosition } from '../Shared/useTipPosition';
import { useAreaFormat } from './AreaPanels';
import { createCoverageLayer, type CoverageLayer, type CoverageMode } from './CoverageLayer';
import { CoverageLeftPanel, CoverageReadout, nodeLabel } from './CoveragePanels';
import { DRIVE_OPERATORS, type DriveOperator } from './DrivePanels';

const PITCH = -40;
/** 默认读数点：洛杉矶市政厅 */
const DEFAULT_POINT: [number, number] = [-118.2428, 34.0537];
const MODES: CoverageMode[] = ['rsrp', 'server', 'overlap'];
const RADIOS: CoverageRadio[] = ['LTE', 'NR'];
const BIN_KEYS = ['excellent', 'good', 'fair', 'poor', 'bad'] as const;

/** 斜看盆地：相机放在中心南边 */
const viewFrom = ([lon, lat]: [number, number], distanceKm: number): [number, number, number] => {
  const pitch = Cesium.Math.toRadians(-PITCH);
  return [lon, lat - (distanceKm * Math.cos(pitch)) / 110.574, distanceKm * Math.sin(pitch) * 1000];
};

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const op = p.get('op');
  const point = p.get('p')?.split(',').map(Number);
  return {
    operator: (DRIVE_OPERATORS as readonly string[]).includes(op ?? '') ? (op as DriveOperator) : 'tmobile',
    radio: (p.get('r') === 'NR' ? 'NR' : 'LTE') as CoverageRadio,
    mode: (MODES as string[]).includes(p.get('m') ?? '') ? (p.get('m') as CoverageMode) : 'rsrp',
    point:
      p.get('p') === 'none'
        ? undefined
        : point?.length === 2 && point.every(Number.isFinite)
          ? (point as [number, number])
          : DEFAULT_POINT,
  };
};

export default function Heatmap() {
  const { t, fmt } = useAreaFormat();
  const initial = useMemo(readQuery, []);
  const [ds, setDs] = useState<CellDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [operator, setOperator] = useState<DriveOperator>(initial.operator);
  const [radio, setRadio] = useState<CoverageRadio>(initial.radio);
  const [mode, setMode] = useState<CoverageMode>(initial.mode);
  const [point, setPoint] = useState<[number, number] | undefined>(initial.point);
  const [result, setResult] = useState<CoverageResult>();
  const [busy, setBusy] = useState(true);
  const [layer, setLayer] = useState<CoverageLayer>();
  // 悬停卡片：读数走 React（只在读数变了时更新），位置直接改 DOM（Shared/useTipPosition）
  const [tip, setTip] = useState<{ text: string }>();
  const tipPos = useTipPosition();
  const moveTipTo = tipPos.move;
  const cache = useRef(new Map<string, CoverageResult>());

  useEffect(() => {
    loadCells().then(setDs, (error: unknown) => setLoadError(String(error)));
  }, []);

  // 一次预测约 0.2 秒：让出一帧先把「正在计算」画出来，算过的组合直接取缓存
  useEffect(() => {
    if (!ds) return undefined;
    const key = `${operator}-${radio}`;
    const hit = cache.current.get(key);
    if (hit) {
      setResult(hit);
      setBusy(false);
      return undefined;
    }
    setBusy(true);
    const timer = window.setTimeout(() => {
      const next = computeCoverage(ds, operator, radio);
      cache.current.set(key, next);
      setResult(next);
      setBusy(false);
    }, 30);
    return () => window.clearTimeout(timer);
  }, [ds, operator, radio]);

  // 当前组合算好后，空闲时把其余运营商 / 制式也算好放进缓存（每个几十毫秒，一次只算一个）：
  // 之后切换运营商、制式直接出图，不再等计算
  useEffect(() => {
    if (!ds || busy) return undefined;
    const todo = DRIVE_OPERATORS.flatMap((op) =>
      RADIOS.map((r) => `${op}-${r}` as const).filter((key) => !cache.current.has(key)),
    );
    if (todo.length === 0) return undefined;
    let handle: QuietHandle | undefined;
    let cancelled = false;
    // 用户停手、浏览器空闲时才算（utils/whenQuiet），不挤进拖动和悬停
    const schedule = (fn: () => void) => {
      handle = whenQuiet(fn);
    };
    const step = () => {
      const key = todo.shift();
      if (cancelled || !key) return;
      if (!cache.current.has(key)) {
        const [op, r] = key.split('-') as [DriveOperator, CoverageRadio];
        cache.current.set(key, computeCoverage(ds, op, r));
      }
      if (todo.length > 0) schedule(step);
    };
    schedule(step);
    return () => {
      cancelled = true;
      handle?.cancel();
    };
  }, [ds, busy]);

  const reading: PointReading | undefined = useMemo(
    () => (result && point ? readPoint(result, point[0], point[1]) : undefined),
    [result, point],
  );

  const overlapShares = useMemo(() => {
    if (!result) return undefined;
    const counts = [0, 0, 0, 0, 0];
    let total = 0;
    const { overlap, gap } = result.grid;
    for (let i = 0; i < gap.length; i += 1) {
      if (!gap[i]) {
        counts[Math.min(4, overlap[i])] += 1;
        total += 1;
      }
    }
    return counts.map((c) => (total ? c / total : 0));
  }, [result]);

  const { containerRef, viewer, error, basemapFailed, retry } = useCesiumViewer({
    home: viewFrom([-118.22, 33.98], 78),
    entry: { heading: 0, pitch: Cesium.Math.toRadians(PITCH) },
    viewerOptions: ON_DEMAND_RENDERING,
  });

  useEffect(() => {
    if (!viewer) return undefined;
    const next = createCoverageLayer(viewer, '600 12px system-ui, sans-serif');
    setLayer(next);
    return () => {
      next.destroy();
      setLayer(undefined);
    };
  }, [viewer]);

  useEffect(() => {
    if (layer && result) layer.set(result, mode);
  }, [layer, result, mode]);

  useEffect(() => {
    if (!layer || !result) return;
    layer.probe(
      reading,
      // 只给主服务站写全名，邻区只标序号：三个站常常挨得很近，全名会叠在一起（右栏已列出明细）
      (reading?.servers ?? []).map((s, k) =>
        k === 0
          ? t('coverage.lineLabel', {
              dbm: fmt(s.rsrp),
              km: fmt(s.km, 1),
              node: nodeLabel(result.radio, result.sites[s.site].node),
            })
          : t('coverage.neighbour', { n: k }),
      ),
    );
    // t、fmt 每次渲染都是新函数：只跟着读数走
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, result, reading]);

  // 地址栏
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('op', operator);
    url.searchParams.set('r', radio);
    url.searchParams.set('m', mode);
    url.searchParams.set('p', point ? `${point[0].toFixed(5)},${point[1].toFixed(5)}` : 'none');
    window.history.replaceState(window.history.state, '', url);
  }, [operator, radio, mode, point]);

  // 鼠标划过：按格子读数（便宜）；点击：固定读数点（按站重算，更准）
  const resultRef = useRef(result);
  resultRef.current = result;
  const tRef = useRef({ t, fmt });
  tRef.current = { t, fmt };
  useEffect(() => {
    if (!viewer || !layer) return undefined;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    let raf = 0;
    let pending: Cesium.Cartesian2 | undefined;
    const onMove = () => {
      raf = 0;
      const r = resultRef.current;
      if (!pending || !r || viewer.isDestroyed()) return;
      const at = layer.ground(pending);
      const i = at ? gridIndexAt(r.grid, at[0], at[1]) : -1;
      if (i < 0) {
        setTip((prev) => (prev ? undefined : prev));
        return;
      }
      const { t: tt, fmt: ff } = tRef.current;
      const text =
        r.grid.gap[i] || r.grid.server[i] < 0
          ? tt('coverage.tipGap')
          : tt('coverage.tip', {
              dbm: ff(r.grid.best[i]),
              bin: tt(`drive.bin.${BIN_KEYS[rsrpBin(r.grid.best[i])]}`),
              node: nodeLabel(r.radio, r.sites[r.grid.server[i]].node),
            });
      moveTipTo(pending.x, pending.y);
      // 读数没变就不触发重渲染
      setTip((prev) => (prev?.text === text ? prev : { text }));
    };
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      pending = movement.endPosition;
      if (!raf) raf = requestAnimationFrame(onMove);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const at = layer.ground(click.position);
      const r = resultRef.current;
      if (at && r && gridIndexAt(r.grid, at[0], at[1]) >= 0) setPoint(at);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isTypingTarget(event.target)) setPoint(undefined);
    };
    window.addEventListener('keydown', onKey);
    const canvas = viewer.scene.canvas;
    canvas.style.cursor = 'crosshair';
    const onLeave = () => setTip(undefined);
    canvas.addEventListener('mouseleave', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      canvas.removeEventListener('mouseleave', onLeave);
      cancelAnimationFrame(raf);
      handler.destroy();
      if (!viewer.isDestroyed()) canvas.style.cursor = '';
    };
  }, [viewer, layer, moveTipTo]);

  return (
    <DemoPage dense descriptionId="page.cesium.heatmap.desc" source="src/pages/Map/Cesium/Heatmap.tsx">
      <MapWorkbench
        left={
          <CoverageLeftPanel
            operator={operator}
            onOperator={setOperator}
            radio={radio}
            onRadio={setRadio}
            mode={mode}
            onMode={setMode}
            result={result}
            overlapShares={overlapShares}
            busy={busy}
          />
        }
        right={
          result && reading ? (
            <CoverageReadout result={result} reading={reading} onClose={() => setPoint(undefined)} />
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
              <Alert type="error" showIcon title={`${t('wb.loadFailed')}: ${loadError}`} />
            </div>
          )}
          {viewer && (
            <div className="map-wb-toolbar">
              <span className="map-wb-hint">
                {busy ? (
                  <>
                    <Spin size="small" className="mr-2" />
                    {t('coverage.computingFor', { op: OPERATOR_NAME[operator], radio })}
                  </>
                ) : (
                  t('coverage.hint')
                )}
              </span>
            </div>
          )}
          {tip && (
            <div ref={tipPos.ref} className="map-wb-tip absolute z-10" style={tipPos.style()}>
              {tip.text}
            </div>
          )}
          <DataBadge>{t('coverage.badge', { date: ds ? dayToIso(ds.meta.snapshotDay) : '…' })}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
