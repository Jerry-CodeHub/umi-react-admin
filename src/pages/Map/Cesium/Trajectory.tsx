/**
 * 路测回放：沿真实道路（洛杉矶港 → I-110 港湾高速 → 市中心，OSRM / OpenStreetMap）开一趟车，
 * 用真实的 OpenCelliD 洛杉矶基站，按传播模型估算每一秒的服务基站、信号强度和切换。
 *
 * 版式参考 TEMS、Nemo 一类路测分析软件：地图上路线按 RSRP 分档上色、车与服务基站拉连线，
 * 底部是信号随里程的剖面，左栏是整条路的指标和切换列表，右栏是此刻这一秒的读数。
 * 地图、剖面图、切换列表、时间轴互相联动；地址栏记 ?op=运营商&r=制式，带 ?t=秒 从那一刻开始。
 *
 * 回放时刻和悬停读数放在值仓库里（replayKit）：右栏读数、剖面图竖线、切换列表高亮、悬停卡片各自订阅，
 * 整页（左栏指标、整张剖面图）不再按 5Hz 跟着时钟重渲染，鼠标在路线上移动也只重画悬停卡片。
 */
import { useCesiumViewer } from '@/components/CesiumViewer';
import { isNavigating } from '@/components/CesiumViewer/navigation';
import { useSceneTheme } from '@/components/CesiumViewer/sceneTheme';
import { TimeDeck } from '@/components/CesiumViewer/TimeDeck';
import DemoPage from '@/components/DemoPage';
import { AimOutlined, CarOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Alert, Button, ConfigProvider, Tooltip } from 'antd';
import * as Cesium from 'cesium';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadCells, type CellDataset } from '../Shared/cellData';
import { CesiumMap } from '../Shared/CesiumMap';
import {
  analyzeDrive,
  fmtDriveTime,
  loadDrive,
  positionAt,
  type DriveAnalysis,
  type DriveRoute,
} from '../Shared/driveData';
import { DataBadge, MapWorkbench } from '../Shared/MapWorkbench';
import { createDriveLayer, type DriveLayer } from './DriveLayer';
import {
  DRIVE_OPERATORS,
  DriveChart,
  DriveLeftPanel,
  DriveNowPanel,
  type DriveOperator,
  type DriveRadio,
} from './DrivePanels';
import { flyThenTrack, useStoreValue, useValueStore, type ValueStore } from './replayKit';

const SPEEDS = [5, 10, 30, 60];
/**
 * 全程俯瞰：路线几乎正南北（港口 → 市中心 33 公里），地图区却是横长的。从西边往东斜看，整条路横铺满画面
 * （北在左、南在右，指北针标着），比从南往北看多用一倍宽度，沿途的颜色分段和切换点都看得清
 */
const HOME: [number, number, number] = [-118.6, 33.93, 20_500];
const ENTRY = { heading: Cesium.Math.toRadians(90), pitch: Cesium.Math.toRadians(-35) };
/** 回放时钟的起点只用来计时，界面只显示车程 */
const CLOCK_START = Cesium.JulianDate.fromIso8601('2026-01-01T00:00:00Z');
const UI_TICK_MS = 200;

type Tip = { k: number; x: number; y: number };

/** 路线悬停卡片：鼠标每动一下只重渲染这一小块 */
const HoverTip = memo(function HoverTip({
  tipStore,
  analysis,
}: {
  tipStore: ValueStore<Tip | undefined>;
  analysis?: DriveAnalysis;
}) {
  const intl = useIntl();
  const tip = useStoreValue(tipStore);
  if (!tip || !analysis) return null;
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  return (
    <div className="map-wb-tip absolute z-10" style={{ left: tip.x + 14, top: tip.y + 14 }}>
      {t('drive.chart.tip', {
        time: fmtDriveTime(tip.k),
        km: (Math.round(analysis.km[tip.k] * 10) / 10).toLocaleString(intl.locale),
        rsrp: analysis.gap[tip.k] ? t('drive.gap') : t('drive.dbm', { v: Math.round(analysis.rsrp[tip.k]) }),
      })}
    </div>
  );
});

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const op = p.get('op');
  const t = Number(p.get('t'));
  return {
    operator: (DRIVE_OPERATORS as readonly string[]).includes(op ?? '') ? (op as DriveOperator) : 'tmobile',
    radio: (p.get('r') === 'NR' ? 'NR' : 'LTE') as DriveRadio,
    sec: Number.isFinite(t) && t > 0 ? t : 0,
  };
};

export default function Trajectory() {
  const intl = useIntl();
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const initial = useMemo(readQuery, []);
  // 时钟当前秒：底图重试会重建 Viewer，重配时钟时接着这一秒，而不是回到地址栏里的初始时刻
  const clockSecRef = useRef(initial.sec);
  const [route, setRoute] = useState<DriveRoute>();
  const [cells, setCells] = useState<CellDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [operator, setOperator] = useState<DriveOperator>(initial.operator);
  const [radio, setRadio] = useState<DriveRadio>(initial.radio);
  // 回放时刻（React 侧 5Hz）与悬停读数：放仓库里，只有订阅的小部件重渲染
  const secStore = useValueStore(initial.sec);
  const tipStore = useValueStore<Tip | undefined>(undefined);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(30);
  const [following, setFollowing] = useState(false);
  const [chartOpen, setChartOpen] = useState(true);
  const layerRef = useRef<DriveLayer | undefined>(undefined);

  useEffect(() => {
    Promise.all([loadDrive(), loadCells()]).then(
      ([r, c]) => {
        setRoute(r);
        setCells(c);
      },
      (error: unknown) => setLoadError(String(error)),
    );
  }, []);

  const analysis = useMemo(
    () => (route && cells ? analyzeDrive(route, cells, operator, radio) : undefined),
    [route, cells, operator, radio],
  );

  const sceneTheme = useSceneTheme();

  const { containerRef, viewer, error, basemapFailed, retry } = useCesiumViewer({ home: HOME, entry: ENTRY });

  const seek = useCallback(
    (to: number) => {
      if (!viewer) return;
      viewer.clock.currentTime = Cesium.JulianDate.addSeconds(CLOCK_START, to, new Cesium.JulianDate());
      clockSecRef.current = to;
      secStore.set(to);
      viewer.scene.requestRender();
    },
    [viewer, secStore],
  );

  // 路线和 Viewer 就绪后建图层、配时钟
  useEffect(() => {
    if (!viewer || !route) return undefined;
    Object.assign(viewer.clock, {
      startTime: CLOCK_START.clone(),
      stopTime: Cesium.JulianDate.addSeconds(CLOCK_START, route.durationSec, new Cesium.JulianDate()),
      currentTime: Cesium.JulianDate.addSeconds(
        CLOCK_START,
        Math.min(Math.max(0, clockSecRef.current), route.durationSec),
        new Cesium.JulianDate(),
      ),
      clockRange: Cesium.ClockRange.LOOP_STOP,
      clockStep: Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER,
    });
    // 车每帧都要挪：这页不用「模拟时间走满 1 秒才出一帧」的按需渲染节流
    const previousMaxChange = viewer.scene.maximumRenderTimeChange;
    viewer.scene.maximumRenderTimeChange = 0;
    const layer = createDriveLayer(viewer, route, '600 12px system-ui, sans-serif');
    layerRef.current = layer;

    let lastUi = 0;
    const onTick = (clock: Cesium.Clock) => {
      const now = Cesium.JulianDate.secondsDifference(clock.currentTime, CLOCK_START);
      clockSecRef.current = now;
      layer.update(now);
      const wall = performance.now();
      if (wall - lastUi >= UI_TICK_MS) {
        lastUi = wall;
        secStore.set(now);
      }
    };
    const removeTick = viewer.clock.onTick.addEventListener(onTick);
    onTick(viewer.clock);

    // 悬停路线出读数，点击路线跳到那一秒；一帧最多算一次
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    let pending: Cesium.Cartesian2 | undefined;
    let raf = 0;
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      pending = movement.endPosition;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!pending) return;
        // 拖动、滚轮期间不拾取，也不挂悬停卡片
        if (isNavigating(viewer)) {
          tipStore.set(undefined);
          return;
        }
        const k = layer.pickSample(pending);
        tipStore.set(k === undefined ? undefined : { k, x: pending.x, y: pending.y });
        viewer.scene.canvas.style.cursor = k === undefined ? '' : 'pointer';
      });
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const k = layer.pickSample(click.position);
      if (k === undefined) return;
      viewer.clock.currentTime = Cesium.JulianDate.addSeconds(CLOCK_START, k, new Cesium.JulianDate());
      clockSecRef.current = k;
      secStore.set(k);
      viewer.scene.requestRender();
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    return () => {
      cancelAnimationFrame(raf);
      handler.destroy();
      removeTick();
      layer.destroy();
      layerRef.current = undefined;
      if (!viewer.isDestroyed()) viewer.scene.maximumRenderTimeChange = previousMaxChange;
    };
  }, [viewer, route, initial, secStore, tipStore]);

  useEffect(() => {
    if (!viewer || !analysis) return;
    layerRef.current?.setAnalysis(analysis);
    layerRef.current?.update(Cesium.JulianDate.secondsDifference(viewer.clock.currentTime, CLOCK_START));
  }, [viewer, analysis]);

  useEffect(() => {
    if (!viewer) return;
    viewer.clock.shouldAnimate = playing;
    viewer.clock.multiplier = speed;
  }, [viewer, playing, speed]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set('op', operator);
    url.searchParams.set('r', radio);
    url.searchParams.delete('t');
    window.history.replaceState(window.history.state, '', url);
  }, [operator, radio]);

  // 跟车：不可见的锚点实体跟着车走，镜头从车后上方看；
  // 先平滑飞到跟车视角（落点取飞行结束时车预计的位置），再锁定，镜头不瞬移
  useEffect(() => {
    if (!viewer || !route || !following) return undefined;
    const viewFrom = new Cesium.Cartesian3(0, -2600, 1900);
    const anchor = viewer.entities.add({
      position: new Cesium.CallbackPositionProperty(() => layerRef.current?.carPosition(), false),
      point: { pixelSize: 1, color: Cesium.Color.TRANSPARENT },
      viewFrom,
    });
    const duration = 0.9;
    const ahead = viewer.clock.shouldAnimate ? duration * viewer.clock.multiplier : 0;
    const p = positionAt(route, Math.min(route.durationSec, clockSecRef.current + ahead));
    const stopFlight = flyThenTrack(viewer, anchor, Cesium.Cartesian3.fromDegrees(p.lon, p.lat, 6), viewFrom, duration);
    return () => {
      stopFlight();
      if (viewer.isDestroyed()) return;
      viewer.trackedEntity = undefined;
      viewer.entities.remove(anchor);
    };
  }, [viewer, route, following]);

  const overview = useCallback(() => {
    if (!viewer) return;
    setFollowing(false);
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(...HOME),
      orientation: ENTRY,
      duration: 1.2,
    });
  }, [viewer]);

  const formatTime = useCallback(
    (elapsed: number) => (route ? `${fmtDriveTime(elapsed)} / ${fmtDriveTime(route.durationSec)}` : ''),
    [route],
  );
  const toggleChart = useCallback(() => setChartOpen((open) => !open), []);

  return (
    <DemoPage dense descriptionId="page.cesium.trajectory.desc" source="src/pages/Map/Cesium/Trajectory.tsx">
      <MapWorkbench
        left={
          route ? (
            <DriveLeftPanel
              route={route}
              analysis={analysis}
              operator={operator}
              onOperator={setOperator}
              radio={radio}
              onRadio={setRadio}
              clock={secStore}
              onSeek={seek}
            />
          ) : null
        }
        right={
          route && cells ? (
            <DriveNowPanel route={route} analysis={analysis} cells={cells} clock={secStore} />
          ) : undefined
        }
        table={route ? <DriveChart route={route} analysis={analysis} clock={secStore} onSeek={seek} /> : undefined}
        tableOpen={chartOpen}
        onToggleTable={toggleChart}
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
          {route && viewer && (
            <>
              <div className="map-wb-toolbar">
                <Tooltip title={t('drive.overview')}>
                  <Button size="small" icon={<AimOutlined />} onClick={overview} aria-label={t('drive.overview')} />
                </Tooltip>
                <Button
                  size="small"
                  type={following ? 'primary' : 'default'}
                  icon={<CarOutlined />}
                  aria-pressed={following}
                  onClick={() => setFollowing((f) => !f)}
                >
                  {t('drive.follow')}
                </Button>
              </div>
              <ConfigProvider theme={sceneTheme}>
                <div className="map-wb-timeline">
                  <TimeDeck
                    viewer={viewer}
                    playing={playing}
                    onPlayingChange={setPlaying}
                    speed={speed}
                    onSpeedChange={setSpeed}
                    speeds={SPEEDS}
                    formatTime={formatTime}
                  />
                </div>
              </ConfigProvider>
            </>
          )}
          <HoverTip tipStore={tipStore} analysis={analysis} />
          <DataBadge>{t('drive.badge')}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
