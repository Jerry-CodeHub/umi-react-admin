/**
 * 海上态势：洛杉矶港 / 长滩港 2024-06-12 上午 3 小时的真实 AIS 回放（NOAA，公有领域）。
 *
 * 布局与 OpenLayers 工作台一致：左栏筛选和船舶列表，中间三维地图，右栏选中船的详情或动态流。
 * 交互参考 MarineTraffic、VesselFinder、Flightradar24：
 * - 船按船型着色，航行中画箭头指向船头，停泊画圆点，大小按船长；
 * - 只给移动过的船画最近 30 分钟尾迹，选中后再画整窗航迹（虚线）；
 * - 悬停出船名卡片，点击打开详情，可「跟随」让镜头锁定这艘船；
 * - 右栏动态（起航、停船、进入、离开）都由真实报告判读，点一条就跳到那个时刻并选中那艘船；
 * - 时间按港口当地时间显示；地址栏记录选中的船（?v=MMSI），带 ?t=秒 打开时从那个时刻开始回放。
 *
 * 回放时刻和悬停卡片放在值仓库里（replayKit），只有在场计数、详情卡、动态流、悬停卡片这些小部件订阅它们；
 * 整页（含 300 行船舶列表）只在筛选、选中这类操作时重渲染，不再按 4Hz 跟着时钟刷。
 */
import { useCesiumViewer } from '@/components/CesiumViewer';
import { isNavigating } from '@/components/CesiumViewer/navigation';
import { useSceneTheme } from '@/components/CesiumViewer/sceneTheme';
import { TimeDeck } from '@/components/CesiumViewer/TimeDeck';
import DemoPage from '@/components/DemoPage';
import { useIntl } from '@umijs/max';
import { Alert, ConfigProvider } from 'antd';
import * as Cesium from 'cesium';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  deriveEvents,
  loadAis,
  portClock,
  stateAt,
  vesselLabel,
  type AisDataset,
  type AisEvent,
  type VesselCategory,
} from '../Shared/aisData';
import { CesiumMap } from '../Shared/CesiumMap';
import { DataBadge, MapWorkbench } from '../Shared/MapWorkbench';
import { flyThenTrack, flyToPoint, useStoreValue, useValueStore, type ValueStore } from './replayKit';
import { createAisLayer, type AisLayer } from './SituationLayer';
import { EventFeed, LeftPanel, VesselPanel } from './SituationPanels';

const SPEEDS = [10, 30, 60, 120];
/** 港区全景：从南边海上往北看，两港、防波堤和锚地都在画面里 */
const HOME: [number, number, number] = [-118.215, 33.57, 22_000];
const ENTRY = { heading: 0, pitch: Cesium.Math.toRadians(-55) };
/** React 侧（右栏、悬停卡片）的刷新上限；三维图层每帧自己更新，不经过 React */
const UI_TICK_MS = 250;

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const t = Number(p.get('t'));
  return { mmsi: p.get('v') ?? undefined, sec: Number.isFinite(t) && t > 0 ? t : undefined };
};

type Tip = { index: number; x: number; y: number };
type T = (id: string, values?: Record<string, string | number>) => string;

/** 左上角「此刻在场 / 航行中」计数：自己订阅回放时刻 */
const LiveCount = memo(function LiveCount({
  ds,
  list,
  clock,
  t,
}: {
  ds: AisDataset;
  list: number[];
  clock: ValueStore<number>;
  t: T;
}) {
  const sec = useStoreValue(clock);
  let present = 0;
  let underway = 0;
  for (const i of list) {
    const s = stateAt(ds.vessels[i], sec);
    if (!s) continue;
    present += 1;
    if (s.underway) underway += 1;
  }
  return <div className="sit-live">{t('sit.live', { present, underway })}</div>;
});

/** 悬停卡片：订阅悬停仓库和回放时刻，鼠标每动一下只重渲染这一小块 */
const HoverTip = memo(function HoverTip({
  ds,
  tipStore,
  clock,
  t,
}: {
  ds: AisDataset;
  tipStore: ValueStore<Tip | undefined>;
  clock: ValueStore<number>;
  t: T;
}) {
  const tip = useStoreValue(tipStore);
  const sec = useStoreValue(clock);
  if (!tip) return null;
  const v = ds.vessels[tip.index];
  const s = stateAt(v, sec);
  return (
    <div className="map-wb-tip absolute z-10" style={{ left: tip.x + 14, top: tip.y + 14 }}>
      {t('sit.tip', {
        name: vesselLabel(v),
        type: t(`sit.cat.${v.category}`),
        speed: s
          ? s.underway
            ? t('sit.vessel.kn', { kn: s.sog.toFixed(1) })
            : t('sit.vessel.moored')
          : t('sit.vessel.notReporting'),
      })}
    </div>
  );
});

const writeQuery = (mmsi: string | undefined) => {
  const url = new URL(window.location.href);
  if (mmsi) url.searchParams.set('v', mmsi);
  else url.searchParams.delete('v');
  url.searchParams.delete('t');
  window.history.replaceState(window.history.state, '', url);
};

export default function Situation() {
  const intl = useIntl();
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const initial = useMemo(readQuery, []);
  // 时钟当前秒：底图重试会重建 Viewer，重配时钟时接着这一秒，而不是回到地址栏里的初始时刻
  // 没带 ?t= 时从第 20 分钟开始：船已经动起来、尾迹和右侧动态里都有内容，而不是一开场空的
  const clockSecRef = useRef(initial.sec ?? 1200);
  const [ds, setDs] = useState<AisDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<ReadonlySet<VesselCategory>>(new Set());
  const [movingOnly, setMovingOnly] = useState(false);
  const [selected, setSelected] = useState<number>();
  const [hovered, setHovered] = useState<number>();
  const [following, setFollowing] = useState(false);
  // 回放时刻（React 侧 4Hz）与悬停卡片：放仓库里，只有订阅的小部件重渲染
  const secStore = useValueStore(initial.sec ?? 1200);
  const tipStore = useValueStore<Tip | undefined>(undefined);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(60);
  const layerRef = useRef<AisLayer | undefined>(undefined);
  const startRef = useRef<Cesium.JulianDate | undefined>(undefined);

  useEffect(() => {
    loadAis().then(setDs, (error: unknown) => setLoadError(String(error)));
  }, []);

  const events = useMemo(() => (ds ? deriveEvents(ds) : []), [ds]);
  const indexOf = useMemo(() => new Map(ds?.vessels.map((v, i) => [v.mmsi, i]) ?? []), [ds]);

  // 列表：通过筛选的船，移动过的在前，再按船长从大到小
  const list = useMemo(() => {
    if (!ds) return [];
    const q = query.trim().toLowerCase();
    return ds.vessels
      .map((v, i) => ({ v, i }))
      .filter(
        ({ v }) =>
          !hidden.has(v.category) &&
          (!movingOnly || !v.stationary) &&
          (!q ||
            v.mmsi.includes(q) ||
            (v.name ?? '').toLowerCase().includes(q) ||
            (v.imo ?? '').toLowerCase().includes(q) ||
            (v.callsign ?? '').toLowerCase().includes(q)),
      )
      .sort((a, b) => Number(a.v.stationary) - Number(b.v.stationary) || (b.v.length ?? 0) - (a.v.length ?? 0))
      .map(({ i }) => i);
  }, [ds, query, hidden, movingOnly]);

  const visible = useMemo(() => {
    const mask = new Uint8Array(ds?.vessels.length ?? 0);
    list.forEach((i) => (mask[i] = 1));
    // 选中的船即使被筛掉也留在地图上，免得详情卡对着一片空白
    if (selected !== undefined) mask[selected] = 1;
    return mask;
  }, [ds, list, selected]);

  const sceneTheme = useSceneTheme();

  const { containerRef, viewer, error, basemapFailed, retry } = useCesiumViewer({ home: HOME, entry: ENTRY });

  // 数据和 Viewer 都就绪后建图层、配时钟
  useEffect(() => {
    if (!viewer || !ds) return undefined;
    const start = Cesium.JulianDate.fromDate(new Date(ds.startMs));
    startRef.current = start;
    Object.assign(viewer.clock, {
      startTime: start.clone(),
      stopTime: Cesium.JulianDate.addSeconds(start, ds.durationSec, new Cesium.JulianDate()),
      currentTime: Cesium.JulianDate.addSeconds(
        start,
        Math.min(Math.max(0, clockSecRef.current), ds.durationSec),
        new Cesium.JulianDate(),
      ),
      clockRange: Cesium.ClockRange.LOOP_STOP,
      clockStep: Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER,
    });
    // 按需渲染默认要模拟时间走满 1 秒才出一帧，低倍速会一卡一卡：这页改成每帧都出
    const previousMaxChange = viewer.scene.maximumRenderTimeChange;
    viewer.scene.maximumRenderTimeChange = 0;
    const layer = createAisLayer(viewer, ds, '600 13px system-ui, sans-serif');
    layerRef.current = layer;

    let lastUi = 0;
    const onTick = (clock: Cesium.Clock) => {
      const now = Cesium.JulianDate.secondsDifference(clock.currentTime, start);
      clockSecRef.current = now;
      layer.update({ sec: now });
      const wall = performance.now();
      if (wall - lastUi >= UI_TICK_MS) {
        lastUi = wall;
        secStore.set(now);
      }
    };
    const removeTick = viewer.clock.onTick.addEventListener(onTick);
    onTick(viewer.clock);

    // 悬停与点击：一帧最多拾取一次
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    let pending: Cesium.Cartesian2 | undefined;
    let raf = 0;
    handler.setInputAction((movement: Cesium.ScreenSpaceEventHandler.MotionEvent) => {
      pending = movement.endPosition;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!pending) return;
        // 拖动、滚轮期间不拾取（逐帧 scene.pick 是拖动时最大的开销），也不挂悬停卡片
        if (isNavigating(viewer)) {
          tipStore.set(undefined);
          return;
        }
        const index = layer.pick(pending);
        setHovered(index);
        tipStore.set(index === undefined ? undefined : { index, x: pending.x, y: pending.y });
        viewer.scene.canvas.style.cursor = index === undefined ? '' : 'pointer';
      });
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      setSelected(layer.pick(click.position));
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    if (initial.mmsi) {
      const index = ds.vessels.findIndex((v) => v.mmsi === initial.mmsi);
      if (index >= 0) setSelected(index);
    }

    return () => {
      cancelAnimationFrame(raf);
      handler.destroy();
      removeTick();
      layer.destroy();
      layerRef.current = undefined;
      if (!viewer.isDestroyed()) viewer.scene.maximumRenderTimeChange = previousMaxChange;
    };
  }, [viewer, ds, initial, secStore, tipStore]);

  useEffect(() => {
    layerRef.current?.update({ visible, selected, hovered });
  }, [visible, selected, hovered]);

  useEffect(() => {
    if (!viewer) return;
    viewer.clock.shouldAnimate = playing;
    viewer.clock.multiplier = speed;
  }, [viewer, playing, speed]);

  useEffect(() => {
    if (ds) writeQuery(selected === undefined ? undefined : ds.vessels[selected].mmsi);
  }, [ds, selected]);

  // 跟随：一个不可见的实体位置跟着选中的船走，交给 Cesium 的 trackedEntity 处理镜头；
  // 先平滑飞到跟随视角（落点取飞行结束时船预计的位置），再锁定，镜头不瞬移
  useEffect(() => {
    if (!viewer || !ds || selected === undefined || !following) return undefined;
    const viewFrom = new Cesium.Cartesian3(0, -6000, 4500);
    const anchor = viewer.entities.add({
      position: new Cesium.CallbackPositionProperty(() => layerRef.current?.positionOf(selected), false),
      point: { pixelSize: 1, color: Cesium.Color.TRANSPARENT },
      viewFrom,
    });
    const duration = 0.9;
    const v = ds.vessels[selected];
    const ahead = viewer.clock.shouldAnimate ? duration * viewer.clock.multiplier : 0;
    const s = stateAt(v, Math.min(ds.durationSec, clockSecRef.current + ahead)) ?? stateAt(v, clockSecRef.current);
    const stopFlight = flyThenTrack(
      viewer,
      anchor,
      s ? Cesium.Cartesian3.fromDegrees(s.lon, s.lat, 0) : undefined,
      viewFrom,
      duration,
    );
    return () => {
      stopFlight();
      if (viewer.isDestroyed()) return;
      viewer.trackedEntity = undefined;
      viewer.entities.remove(anchor);
    };
  }, [viewer, ds, selected, following]);

  // 读时钟的引用而不是 state：flyTo 不随时刻变化重建，列表、动态流的回调保持稳定
  const flyTo = useCallback(
    (index: number, atSec?: number) => {
      if (!viewer || !ds) return;
      const v = ds.vessels[index];
      const s = stateAt(v, atSec ?? clockSecRef.current) ?? stateAt(v, v.t[0]);
      if (!s) return;
      flyToPoint(viewer, s.lon, s.lat, { range: 7000, minRange: 2500, pitchDeg: -50, radius: 400 });
    },
    [viewer, ds],
  );

  const select = useCallback(
    (index: number) => {
      setSelected(index);
      setFollowing(false);
      flyTo(index);
    },
    [flyTo],
  );

  const jump = useCallback(
    (event: AisEvent) => {
      if (!viewer || !startRef.current) return;
      const index = indexOf.get(event.mmsi);
      // 跳到事件前 1 分钟并暂停，让人看清船是怎么动起来或停下来的
      const at = Math.max(0, event.sec - 60);
      viewer.clock.currentTime = Cesium.JulianDate.addSeconds(startRef.current, at, new Cesium.JulianDate());
      clockSecRef.current = at;
      secStore.set(at);
      setPlaying(false);
      if (index !== undefined) {
        setSelected(index);
        setFollowing(false);
        flyTo(index, event.sec);
      }
    },
    [viewer, indexOf, flyTo, secStore],
  );

  const toggleCategory = useCallback((category: VesselCategory, only: boolean) => {
    setHidden((prev) => {
      if (only) return new Set(CATEGORIES.filter((k) => k !== category));
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }, []);

  const formatTime = useCallback((elapsed: number) => (ds ? portClock(ds, elapsed, true) : ''), [ds]);
  const toggleFollow = useCallback(() => setFollowing((f) => !f), []);
  const locate = useCallback(() => {
    if (selected !== undefined) flyTo(selected);
  }, [flyTo, selected]);
  const close = useCallback(() => {
    setSelected(undefined);
    setFollowing(false);
  }, []);

  return (
    <DemoPage dense descriptionId="page.cesium.situation.desc" source="src/pages/Map/Cesium/Situation.tsx">
      <MapWorkbench
        left={
          ds ? (
            <LeftPanel
              ds={ds}
              query={query}
              onQuery={setQuery}
              hidden={hidden}
              onToggleCategory={toggleCategory}
              movingOnly={movingOnly}
              onMovingOnly={setMovingOnly}
              list={list}
              selected={selected}
              onSelect={select}
              onHover={setHovered}
            />
          ) : null
        }
        right={
          ds ? (
            selected !== undefined ? (
              <VesselPanel
                ds={ds}
                index={selected}
                clock={secStore}
                events={events}
                indexOf={indexOf}
                following={following}
                onFollow={toggleFollow}
                onLocate={locate}
                onJump={jump}
                onClose={close}
              />
            ) : (
              <EventFeed ds={ds} events={events} indexOf={indexOf} onJump={jump} clock={secStore} />
            )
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
          {ds && viewer && (
            <>
              <LiveCount ds={ds} list={list} clock={secStore} t={t} />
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
          {ds && <HoverTip ds={ds} tipStore={tipStore} clock={secStore} t={t} />}
          <DataBadge>{t('sit.badge')}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
