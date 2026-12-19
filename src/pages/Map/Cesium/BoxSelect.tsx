/**
 * 范围统计：在洛杉矶盆地的真实小区上画一块范围（圆、矩形、多边形），立刻看到里面有多少小区、多少基站、
 * 各家运营商和各种制式各占多少；也能连续测距。数据是 OpenCelliD 2026-10 快照（CC BY-SA 4.0）。
 *
 * 交互取自同类产品里真正好用的部分：
 * - Esri Map Viewer 的「选择 + 汇总 + 属性表」：范围外的点压暗，范围内的进底部表格，可导出 CSV / GeoJSON；
 * - Google 地图的「测量距离」：单击加点，逐段读数和合计跟着走，双击结束；
 * - kepler.gl 的三维柱：范围内每个基站立一根柱子，柱高是它的小区数，斜着看就知道哪几个站最重；
 * - 常用区域一键套用（市中心、机场、港口、好莱坞，各 3 公里半径），打开就有结果，不是一张空地图；
 * - 范围、选中的小区和单位写进地址栏，复制链接就是同一个画面。
 */
import { ON_DEMAND_RENDERING, requestFrame, useCesiumViewer } from '@/components/CesiumViewer';
import { isNavigating, setDoubleClickZoom } from '@/components/CesiumViewer/navigation';
import DemoPage from '@/components/DemoPage';
import { CellPanel } from '@/pages/Map/OpenLayers/CellPanel';
import { CellTable } from '@/pages/Map/OpenLayers/CellTable';
import { radioName, useOperatorName } from '@/pages/Map/OpenLayers/FilterPanel';
import { TableOutlined } from '@ant-design/icons';
import { Alert, App, Button, Tooltip } from 'antd';
import * as Cesium from 'cesium';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cellsInShape,
  decodeShape,
  encodeShape,
  lonLatKm,
  nodesOf,
  pathKm,
  shapeAreaKm2,
  shapeCenter,
  type AreaShape,
  type LonLat,
} from '../Shared/areaQuery';
import {
  cellKey,
  cellParts,
  cellStats,
  dayToIso,
  downloadText,
  findCell,
  loadCells,
  operatorOf,
  radioOf,
  toCsv,
  toGeoJson,
  type CellDataset,
  type OperatorKey,
} from '../Shared/cellData';
import { CesiumMap } from '../Shared/CesiumMap';
import { DataBadge, isTypingTarget, MapWorkbench } from '../Shared/MapWorkbench';
import { useTipPosition } from '../Shared/useTipPosition';
import { createAreaLayer, type AreaLayer } from './AreaLayer';
import {
  AreaLeftPanel,
  PRESET_RADIUS_KM,
  PRESETS,
  useAreaFormat,
  type AreaSummary,
  type AreaTool,
  type PresetKey,
  type Units,
} from './AreaPanels';

const PITCH = -42;
const presetShape = (key: PresetKey): AreaShape => {
  const preset = PRESETS.find((p) => p.key === key) ?? PRESETS[0];
  return { kind: 'circle', center: [preset.center[0], preset.center[1]], radiusKm: PRESET_RADIUS_KM };
};
const presetOf = (shape: AreaShape | undefined) =>
  shape ? PRESETS.find((p) => encodeShape(presetShape(p.key)) === encodeShape(shape))?.key : undefined;

/** 范围的「半径」（公里）：取等面积圆，镜头按它退后 */
const reachKm = (shape: AreaShape) => Math.max(0.4, Math.sqrt(shapeAreaKm2(shape) / Math.PI));

/** 斜看一个点：相机放在它南边，俯角 42°，视线长 distanceKm */
const viewFrom = ([lon, lat]: LonLat, distanceKm: number): [number, number, number] => {
  const pitch = Cesium.Math.toRadians(-PITCH);
  return [lon, lat - (distanceKm * Math.cos(pitch)) / 110.574, distanceKm * Math.sin(pitch) * 1000];
};

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const raw = p.get('a');
  return {
    shape: raw === 'none' ? undefined : (decodeShape(raw) ?? presetShape('dtla')),
    cell: p.get('cell') ?? undefined,
    units: (p.get('u') === 'mi' ? 'mi' : 'km') as Units,
  };
};

export default function BoxSelect() {
  const { message } = App.useApp();
  const { t, fmt, length } = useAreaFormat();
  const opName = useOperatorName();
  const initial = useMemo(readQuery, []);
  const [ds, setDs] = useState<CellDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [shape, setShape] = useState<AreaShape | undefined>(initial.shape);
  const [tool, setTool] = useState<AreaTool>('pan');
  const [units, setUnits] = useState<Units>(initial.units);
  const [selected, setSelected] = useState<number>();
  const [selectedNode, setSelectedNode] = useState<number>();
  const [hoverCell, setHoverCell] = useState<number>();
  const [hoverNode, setHoverNode] = useState<number>();
  // 悬停卡片：内容走 React（只在指向的小区 / 基站变了时更新），位置直接改 DOM（Shared/useTipPosition）
  const [tip, setTip] = useState<{ cell?: number; node?: number }>();
  const tipPos = useTipPosition();
  const moveTipTo = tipPos.move;
  const [measurePath, setMeasurePath] = useState<LonLat[]>([]);
  const [tableOpen, setTableOpen] = useState(true);
  const [layer, setLayer] = useState<AreaLayer>();

  useEffect(() => {
    loadCells().then(
      (cells) => {
        setDs(cells);
        if (initial.cell) setSelected(findCell(cells, initial.cell));
      },
      (error: unknown) => setLoadError(String(error)),
    );
  }, [initial.cell]);

  const inside = useMemo(() => (ds && shape ? cellsInShape(ds, shape) : undefined), [ds, shape]);
  const insideSet = useMemo(() => (inside ? new Set(inside) : undefined), [inside]);
  const nodes = useMemo(() => (ds && inside ? nodesOf(ds, inside) : []), [ds, inside]);
  const summary: AreaSummary | undefined = useMemo(() => {
    if (!ds || !shape || !inside) return undefined;
    const nodesByOperator: Record<OperatorKey, number> = { tmobile: 0, att: 0, verizon: 0, boost: 0, other: 0 };
    nodes.forEach((n) => {
      nodesByOperator[ds.operators[n.op]] += 1;
    });
    return {
      areaKm2: shapeAreaKm2(shape),
      stats: cellStats(ds, inside),
      nodes,
      nodesByOperator,
      tacs: new Set(inside.map((i) => `${ds.plmn[i]}-${ds.area[i]}`)).size,
    };
  }, [ds, shape, inside, nodes]);

  const home = useMemo(
    () =>
      initial.shape
        ? viewFrom(shapeCenter(initial.shape), reachKm(initial.shape) * 3.6)
        : viewFrom([-118.25, 33.95], 50),
    [initial.shape],
  );
  const { containerRef, viewer, error, basemapFailed, retry } = useCesiumViewer({
    home,
    entry: { heading: 0, pitch: Cesium.Math.toRadians(PITCH) },
    viewerOptions: ON_DEMAND_RENDERING,
  });

  // 图层：Viewer 和数据都到了才建
  useEffect(() => {
    if (!viewer || !ds) return undefined;
    const next = createAreaLayer(viewer, ds, '600 12px system-ui, sans-serif');
    setLayer(next);
    return () => {
      next.destroy();
      setLayer(undefined);
    };
  }, [viewer, ds]);

  useEffect(() => layer?.setShape(shape, insideSet), [layer, shape, insideSet]);
  useEffect(() => layer?.setNodes(nodes), [layer, nodes]);
  useEffect(
    () => layer?.highlight(hoverCell ?? selected, hoverNode ?? selectedNode),
    [layer, hoverCell, selected, hoverNode, selectedNode],
  );
  const lengthRef = useRef(length);
  lengthRef.current = length;
  useEffect(() => {
    if (!layer) return;
    const fmtLen = lengthRef.current;
    const segments = measurePath.slice(1).map((p, k) => fmtLen(lonLatKm(measurePath[k], p), units));
    layer.measure(measurePath, segments, measurePath.length >= 3 ? fmtLen(pathKm(measurePath), units) : undefined);
  }, [layer, measurePath, units]);

  // 换了范围，原来选中的基站下标就对不上了
  useEffect(() => {
    setSelectedNode(undefined);
    setHoverNode(undefined);
  }, [nodes]);

  // 地址栏：范围、选中的小区、单位
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('a', shape ? encodeShape(shape) : 'none');
    if (ds && selected !== undefined) url.searchParams.set('cell', cellKey(ds, selected));
    else url.searchParams.delete('cell');
    if (units === 'mi') url.searchParams.set('u', 'mi');
    else url.searchParams.delete('u');
    window.history.replaceState(window.history.state, '', url);
  }, [shape, selected, units, ds]);

  const flyTo = useCallback(
    (at: LonLat, distanceKm: number, duration: number) => {
      if (!viewer) return;
      const [lon, lat, height] = viewFrom(at, distanceKm);
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(lon, lat, height),
        orientation: { heading: 0, pitch: Cesium.Math.toRadians(PITCH), roll: 0 },
        duration,
      });
    },
    [viewer],
  );
  const flyToShape = useCallback(
    (target: AreaShape) => flyTo(shapeCenter(target), reachKm(target) * 3.6, 1.2),
    [flyTo],
  );

  const commitShape = useCallback((next: AreaShape | undefined) => {
    setShape(next);
    setTool('pan');
  }, []);

  const choosePreset = useCallback(
    (key: PresetKey) => {
      const next = presetShape(key);
      commitShape(next);
      flyToShape(next);
    },
    [commitShape, flyToShape],
  );

  const selectCell = useCallback(
    (index: number | undefined, fly = false) => {
      setSelected(index);
      if (index !== undefined && ds && fly) flyTo([ds.lon[index], ds.lat[index]], 2.2, 1);
    },
    [ds, flyTo],
  );

  /** 基站里样本最多的小区：右栏打开它，同址列表里能看到这个站的其他扇区 */
  const bestCellOf = useCallback(
    (cells: number[]) =>
      ds ? cells.reduce((best, i) => (ds.samples[i] > ds.samples[best] ? i : best), cells[0]) : cells[0],
    [ds],
  );

  const selectNode = useCallback(
    (k: number) => {
      const node = nodes[k];
      if (!node) return;
      setSelectedNode(k);
      setSelected(bestCellOf(node.cells));
      flyTo([node.lon, node.lat], 2.2, 1);
    },
    [nodes, bestCellOf, flyTo],
  );

  // 地图交互：浏览时悬停 / 点选；画图工具各有各的手势
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const bestRef = useRef(bestCellOf);
  bestRef.current = bestCellOf;
  useEffect(() => {
    if (!viewer || !layer) return undefined;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    const camera = viewer.scene.screenSpaceCameraController;
    let anchor: LonLat | undefined;
    let ring: LonLat[] = [];
    let measuring = false;
    let lastMeasure: LonLat | undefined;
    let raf = 0;
    let pending: Cesium.Cartesian2 | undefined;
    const reset = () => {
      anchor = undefined;
      ring = [];
      measuring = false;
      camera.enableInputs = true;
      layer.preview(undefined);
    };
    reset();

    const onMove = () => {
      raf = 0;
      if (!pending || viewer.isDestroyed()) return;
      if (tool === 'pan') {
        // 拖动、滚轮期间不拾取（逐帧 scene.pick 是拖动时最大的开销），也不挂悬停卡片
        if (isNavigating(viewer)) {
          setTip(undefined);
          return;
        }
        const hit = layer.pick(pending);
        moveTipTo(pending.x, pending.y);
        setTip((prev) =>
          hit ? (prev && prev.cell === hit.cell && prev.node === hit.node ? prev : { ...hit }) : undefined,
        );
        setHoverCell(hit?.cell);
        setHoverNode(hit?.node);
        viewer.scene.canvas.style.cursor = hit ? 'pointer' : '';
        return;
      }
      viewer.scene.canvas.style.cursor = 'crosshair';
      const at = layer.ground(pending);
      if (!at) return;
      if (tool === 'circle' && anchor)
        layer.preview({ kind: 'circle', center: anchor, radiusKm: Math.max(0.01, lonLatKm(anchor, at)) });
      else if (tool === 'box' && anchor)
        layer.preview({
          kind: 'box',
          west: Math.min(anchor[0], at[0]),
          south: Math.min(anchor[1], at[1]),
          east: Math.max(anchor[0], at[0]),
          north: Math.max(anchor[1], at[1]),
        });
      else if (tool === 'polygon' && ring.length > 0)
        layer.preview(ring.length >= 2 ? { kind: 'polygon', ring: [...ring, at] } : undefined, [...ring, at]);
      else if (tool === 'measure' && measuring && lastMeasure) layer.preview(undefined, [lastMeasure, at]);
    };

    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      pending = movement.endPosition;
      if (!raf) raf = requestAnimationFrame(onMove);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    handler.setInputAction((down: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      if (tool !== 'box') return;
      anchor = layer.ground(down.position);
      // 拖框时地球不能跟着转
      if (anchor) camera.enableInputs = false;
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    handler.setInputAction((up: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      if (tool !== 'box' || !anchor) return;
      const at = layer.ground(up.position);
      const start = anchor;
      reset();
      if (!at || lonLatKm(start, at) < 0.1) return;
      commitShape({
        kind: 'box',
        west: Math.min(start[0], at[0]),
        south: Math.min(start[1], at[1]),
        east: Math.max(start[0], at[0]),
        north: Math.max(start[1], at[1]),
      });
    }, Cesium.ScreenSpaceEventType.LEFT_UP);

    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      if (tool === 'pan') {
        const hit = layer.pick(click.position);
        const node = hit?.node === undefined ? undefined : nodesRef.current[hit.node];
        setSelectedNode(node ? hit?.node : undefined);
        setSelected(node ? bestRef.current(node.cells) : hit?.cell);
        return;
      }
      const at = layer.ground(click.position);
      if (!at) return;
      if (tool === 'circle') {
        if (!anchor) anchor = at;
        else {
          const center = anchor;
          const radiusKm = lonLatKm(center, at);
          reset();
          if (radiusKm >= 0.05) commitShape({ kind: 'circle', center, radiusKm });
        }
      } else if (tool === 'polygon') {
        ring.push(at);
      } else if (tool === 'measure') {
        if (!measuring) {
          measuring = true;
          setMeasurePath([at]);
        } else setMeasurePath((path) => [...path, at]);
        lastMeasure = at;
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // 平移工具下双击照常推近；多边形和测距要用双击收口，那时关掉双击缩放
    setDoubleClickZoom(viewer, tool === 'pan');
    handler.setInputAction(() => {
      // 双击前的两次单击各加了一个点：去掉重复的那个
      const dedupe = (pts: LonLat[]) => pts.filter((p, k) => k === 0 || lonLatKm(pts[k - 1], p) > 0.005);
      if (tool === 'polygon') {
        const pts = dedupe(ring);
        reset();
        if (pts.length >= 3) commitShape({ kind: 'polygon', ring: pts });
      } else if (tool === 'measure') {
        measuring = false;
        layer.preview(undefined);
        setMeasurePath(dedupe);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isTypingTarget(event.target)) return;
      reset();
      setTool('pan');
    };
    window.addEventListener('keydown', onKey);
    setTip(undefined);
    setHoverCell(undefined);
    setHoverNode(undefined);
    requestFrame(viewer);
    return () => {
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(raf);
      handler.destroy();
      if (!viewer.isDestroyed()) {
        camera.enableInputs = true;
        viewer.scene.canvas.style.cursor = '';
        layer.preview(undefined);
      }
    };
  }, [viewer, layer, tool, commitShape, moveTipTo]);

  const exportRows = (format: 'csv' | 'geojson') => {
    if (!ds || !inside) return;
    const name = `la-cells-area-${inside.length}`;
    if (format === 'csv') downloadText(`${name}.csv`, toCsv(ds, inside), 'text/csv');
    else downloadText(`${name}.geojson`, toGeoJson(ds, inside), 'application/geo+json');
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      message.success(t('map.share.copied'));
    } catch {
      message.info(window.location.href);
    }
  };

  const tipContent = () => {
    if (!ds || !tip) return null;
    if (tip.node !== undefined) {
      const node = nodes[tip.node];
      if (!node) return null;
      return (
        <>
          <div className="font-semibold">
            {opName(ds.operators[node.op])} · {node.nr ? 'gNB' : 'eNB'} {node.node}
          </div>
          {t('area.tip.node', { n: fmt(node.cells.length) })}
        </>
      );
    }
    if (tip.cell === undefined) return null;
    const i = tip.cell;
    const parts = cellParts(ds, i);
    return (
      <>
        <div className="font-semibold">
          {opName(operatorOf(ds, i))} · {radioName(radioOf(ds, i))}
        </div>
        {parts.node !== undefined
          ? t('area.tip.cell', { node: parts.node, sector: parts.local ?? '-', date: dayToIso(ds.updated[i]) })
          : t('area.tip.cellId', { id: ds.cell[i], date: dayToIso(ds.updated[i]) })}
      </>
    );
  };

  const measureKm = measurePath.length >= 2 ? pathKm(measurePath) : undefined;

  return (
    <DemoPage dense descriptionId="page.cesium.select.desc" source="src/pages/Map/Cesium/BoxSelect.tsx">
      <MapWorkbench
        left={
          ds ? (
            <AreaLeftPanel
              ds={ds}
              tool={tool}
              onTool={setTool}
              preset={presetOf(shape)}
              onPreset={choosePreset}
              units={units}
              onUnits={setUnits}
              summary={summary}
              onClear={() => commitShape(undefined)}
              measureKm={measureKm}
              measureSegments={Math.max(0, measurePath.length - 1)}
              onClearMeasure={() => setMeasurePath([])}
              selectedNode={selectedNode}
              onNode={selectNode}
              onHoverNode={setHoverNode}
            />
          ) : null
        }
        right={
          ds && selected !== undefined ? (
            <CellPanel
              ds={ds}
              index={selected}
              onSelect={(i) => selectCell(i)}
              onHover={setHoverCell}
              onFly={() => selectCell(selected, true)}
              onCopyLink={copyLink}
              onClose={() => {
                setSelected(undefined);
                setSelectedNode(undefined);
              }}
            />
          ) : undefined
        }
        table={
          ds && inside ? (
            <CellTable
              ds={ds}
              rows={inside}
              mode="selection"
              selected={selected}
              onHover={setHoverCell}
              onSelect={(i) => selectCell(i, true)}
              onExport={exportRows}
              onClearSelection={() => commitShape(undefined)}
              onClose={() => setTableOpen(false)}
            />
          ) : undefined
        }
        tableOpen={tableOpen}
        onToggleTable={() => setTableOpen((v) => !v)}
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
              {tool !== 'pan' && <span className="map-wb-hint">{t(`area.hint.${tool}`)}</span>}
              {shape && (
                <Button size="small" onClick={() => flyToShape(shape)}>
                  {t('area.focus')}
                </Button>
              )}
              <Tooltip title={t('wb.tool.table')}>
                <Button
                  size="small"
                  icon={<TableOutlined />}
                  type={tableOpen ? 'primary' : 'default'}
                  aria-label={t('wb.tool.table')}
                  onClick={() => setTableOpen((v) => !v)}
                />
              </Tooltip>
            </div>
          )}
          {tip && (
            <div ref={tipPos.ref} className="map-wb-tip absolute z-10" style={tipPos.style()}>
              {tipContent()}
            </div>
          )}
          <DataBadge>{t('area.badge', { date: ds ? dayToIso(ds.meta.snapshotDay) : '…' })}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
