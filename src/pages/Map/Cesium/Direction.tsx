/**
 * 测向定位：洛杉矶港 / 长滩港 2024-06-12 上午的真实 AIS 船只（NOAA，公有领域），
 * 岸上三个测向站各自测船上 AIS 电台的来波方位，交会出一个独立的位置，和船自己报的位置比对。
 * 海事部门查 AIS 欺骗、找关了 AIS 的船，用的就是这种多站测向交叉定位。
 *
 * 版式参考海事监视系统和测向软件：
 * - 测向站画站点和无线电视距圈，选中船时每个站拉一条方位线，交会点外画 95% 误差椭圆；
 * - 椭圆绿色表示自报位置落在椭圆里（一致），红色表示对不上；全港对不上的船都套红圈并列在左栏；
 * - 右栏逐站列出测得方位、距离和与自报位置的方位差，σ 可调，看精度怎样影响椭圆；
 * - 「演练」把选中船的自报位置挪开 2 公里，模拟 AIS 欺骗，看测向能不能识破；
 * - 回放时间、选中的船、σ 都写进地址栏。
 *
 * 回放时刻、全港核验结果、选中船的测向读数都放在值仓库里（replayKit）：时钟每 250ms 推一次，
 * 一个订阅者算好结果、直接更新三维图层，左右栏和计数只订阅自己要的那份；整页只在选中、σ、演练变化时重渲染。
 */
import { useCesiumViewer } from '@/components/CesiumViewer';
import { isNavigating } from '@/components/CesiumViewer/navigation';
import { useSceneTheme } from '@/components/CesiumViewer/sceneTheme';
import { TimeDeck } from '@/components/CesiumViewer/TimeDeck';
import DemoPage from '@/components/DemoPage';
import { Alert, ConfigProvider } from 'antd';
import * as Cesium from 'cesium';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { loadAis, portClock, stateAt, vesselLabel, type AisDataset } from '../Shared/aisData';
import { CesiumMap } from '../Shared/CesiumMap';
import { DF_STATIONS, readDf, type DfReading } from '../Shared/dfModel';
import { DataBadge, isTypingTarget, MapWorkbench } from '../Shared/MapWorkbench';
import { useAreaFormat } from './AreaPanels';
import { createDfLayer, type DfLayer } from './DfLayer';
import { DfLeftPanel, DfVesselPanel, DRILL_OFFSET_KM, SIGMAS, type DfLive } from './DfPanels';
import { flyToPoint, useStoreValue, useValueStore, type ValueStore } from './replayKit';
import { createAisLayer, type AisLayer } from './SituationLayer';

const SPEEDS = [10, 30, 60, 120];
/** 从南边海上往北看：三个站和港外锚地都在画面里 */
const HOME: [number, number, number] = [-118.215, 33.47, 30_000];
const ENTRY = { heading: 0, pitch: Cesium.Math.toRadians(-52) };
const UI_TICK_MS = 250;
const START_SEC = 1800;

type Tip = { index: number; x: number; y: number };
type AreaFormat = ReturnType<typeof useAreaFormat>;

const EMPTY_LIVE: DfLive = { present: 0, fixed: 0, flagged: [], inView: DF_STATIONS.map(() => 0), medianOffsetM: 0 };

/** 此刻全港的核验：每艘在场的船测一次向、交会、和自报位置比 */
const computeLive = (ds: AisDataset, sec: number, sigma: number): DfLive => {
  const inView = DF_STATIONS.map(() => 0);
  const flagged: DfLive['flagged'] = [];
  const offsets: number[] = [];
  let present = 0;
  ds.vessels.forEach((v, i) => {
    const r = readDf(v, sec, sigma);
    if (!r) return;
    present += 1;
    r.bearings.forEach((b) => {
      inView[b.station] += 1;
    });
    if (!r.fix) return;
    offsets.push(r.fix.offsetM);
    if (r.fix.mismatch) flagged.push({ index: i, offsetM: r.fix.offsetM });
  });
  offsets.sort((a, b) => a - b);
  flagged.sort((a, b) => b.offsetM - a.offsetM);
  return { present, fixed: offsets.length, flagged, inView, medianOffsetM: offsets[offsets.length >> 1] ?? 0 };
};

/** 左栏：订阅核验结果 */
const LiveLeftPanel = memo(function LiveLeftPanel({
  liveStore,
  ...props
}: Omit<ComponentProps<typeof DfLeftPanel>, 'live'> & { liveStore: ValueStore<DfLive> }) {
  const live = useStoreValue(liveStore);
  return <DfLeftPanel {...props} live={live} />;
});

/** 右栏：订阅选中船的测向读数 */
const LiveVesselPanel = memo(function LiveVesselPanel({
  readingStore,
  ...props
}: Omit<ComponentProps<typeof DfVesselPanel>, 'reading'> & { readingStore: ValueStore<DfReading | undefined> }) {
  const reading = useStoreValue(readingStore);
  return <DfVesselPanel {...props} reading={reading} />;
});

const LiveCount = memo(function LiveCount({ liveStore, t }: { liveStore: ValueStore<DfLive>; t: AreaFormat['t'] }) {
  const live = useStoreValue(liveStore);
  return (
    <div className="sit-live">
      {t('df.live', { present: live.present, fixed: live.fixed, flagged: live.flagged.length })}
    </div>
  );
});

/**
 * 地图顶部的核验结论：选中哪艘船，结论就写在地图正上方（一致 / 对不上 + 偏差和椭圆大小），
 * 不用在右栏里找。颜色与地图上的误差椭圆一致。
 */
const Verdict = memo(function Verdict({
  name,
  readingStore,
  t,
  fmt,
}: {
  name: string;
  readingStore: ValueStore<DfReading | undefined>;
  t: AreaFormat['t'];
  fmt: AreaFormat['fmt'];
}) {
  const reading = useStoreValue(readingStore);
  if (!reading) return null;
  const f = reading.fix;
  const tone = !f ? 'idle' : f.mismatch ? 'bad' : 'ok';
  return (
    <div className={`df-verdict df-verdict-${tone}`} role="status" aria-live="polite">
      <span className="df-verdict-dot" aria-hidden />
      <span className="df-verdict-name">{name}</span>
      <span className="df-verdict-status">
        {t(!f ? 'df.status.nofix' : f.mismatch ? 'df.status.mismatch' : 'df.status.ok')}
      </span>
      {f && (
        <span className="df-verdict-facts">
          {t('df.verdict', {
            m: fmt(f.offsetM),
            a: fmt(f.semiMajorM),
            b: fmt(f.semiMinorM),
            n: reading.bearings.length,
          })}
        </span>
      )}
    </div>
  );
});

/** 悬停卡片：鼠标每动一下只重渲染这一小块 */
const HoverTip = memo(function HoverTip({
  ds,
  sigma,
  tipStore,
  secStore,
}: {
  ds: AisDataset;
  sigma: number;
  tipStore: ValueStore<Tip | undefined>;
  secStore: ValueStore<number>;
}) {
  const { t, fmt } = useAreaFormat();
  const tip = useStoreValue(tipStore);
  const sec = useStoreValue(secStore);
  if (!tip) return null;
  const v = ds.vessels[tip.index];
  const r = readDf(v, sec, sigma);
  return (
    <div className="map-wb-tip absolute z-10" style={{ left: tip.x + 14, top: tip.y + 14 }}>
      <div className="font-semibold">{vesselLabel(v)}</div>
      {r?.fix ? t(r.fix.mismatch ? 'df.tip.mismatch' : 'df.tip.ok', { m: fmt(r.fix.offsetM) }) : t('df.tip.nofix')}
    </div>
  );
});

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const t = Number(p.get('t'));
  const s = Number(p.get('s'));
  return {
    mmsi: p.get('v') ?? undefined,
    sec: Number.isFinite(t) && t > 0 ? t : START_SEC,
    sigma: SIGMAS.includes(s) ? s : 1.5,
  };
};

export default function Direction() {
  const { t, fmt } = useAreaFormat();
  const initial = useMemo(readQuery, []);
  // 时钟当前秒：底图重试会重建 Viewer，重配时钟时接着这一秒，而不是回到地址栏里的初始时刻
  const clockSecRef = useRef(initial.sec);
  const [ds, setDs] = useState<AisDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [sigma, setSigma] = useState(initial.sigma);
  const [selected, setSelected] = useState<number>();
  const [hovered, setHovered] = useState<number>();
  const [drill, setDrill] = useState(false);
  const secStore = useValueStore(initial.sec);
  const liveStore = useValueStore<DfLive>(EMPTY_LIVE);
  const readingStore = useValueStore<DfReading | undefined>(undefined);
  const tipStore = useValueStore<Tip | undefined>(undefined);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(30);
  const aisRef = useRef<AisLayer | undefined>(undefined);
  const [dfLayer, setDfLayer] = useState<DfLayer>();

  useEffect(() => {
    loadAis().then(setDs, (error: unknown) => setLoadError(String(error)));
  }, []);

  // 打开时选一艘：地址栏里的，否则选此刻能交会的最大一艘航行中的船
  useEffect(() => {
    if (!ds) return;
    const fromUrl = initial.mmsi ? ds.vessels.findIndex((v) => v.mmsi === initial.mmsi) : -1;
    if (fromUrl >= 0) {
      setSelected(fromUrl);
      return;
    }
    // 一打开就落在本页要讲的事上：选此刻偏差最大的「位置对不上」的船；都对得上时，退回最大的一艘航行中的船
    let worst = -1;
    let worstM = 0;
    let best = -1;
    ds.vessels.forEach((v, i) => {
      const fix = readDf(v, initial.sec, initial.sigma)?.fix;
      if (!fix) return;
      // 只挑交会几何像样的（椭圆不是一根细线）、在航行的船：港池里挤在一起的小艇放大了也看不清
      const shapely = fix.semiMinorM / Math.max(1, fix.semiMajorM) > 0.2;
      if (fix.mismatch && shapely && stateAt(v, initial.sec)?.underway && fix.offsetM > worstM) {
        worst = i;
        worstM = fix.offsetM;
      }
      if (!stateAt(v, initial.sec)?.underway) return;
      if (best < 0 || (v.length ?? 0) > (ds.vessels[best].length ?? 0)) best = i;
    });
    if (worst >= 0) setSelected(worst);
    else if (best >= 0) setSelected(best);
  }, [ds, initial]);

  const allVisible = useMemo(() => new Uint8Array(ds?.vessels.length ?? 0).fill(1), [ds]);

  const sceneTheme = useSceneTheme();

  const { containerRef, viewer, error, basemapFailed, retry } = useCesiumViewer({ home: HOME, entry: ENTRY });

  useEffect(() => {
    if (!viewer || !ds) return undefined;
    const start = Cesium.JulianDate.fromDate(new Date(ds.startMs));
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
    const previousMaxChange = viewer.scene.maximumRenderTimeChange;
    viewer.scene.maximumRenderTimeChange = 0;
    const font = '600 13px system-ui, sans-serif';
    const ais = createAisLayer(viewer, ds, font);
    aisRef.current = ais;
    const df = createDfLayer(
      viewer,
      DF_STATIONS,
      DF_STATIONS.map((st) => t(`df.station.${st.key}`)),
      font,
    );
    setDfLayer(df);

    let lastUi = 0;
    const onTick = (clock: Cesium.Clock) => {
      const now = Cesium.JulianDate.secondsDifference(clock.currentTime, start);
      clockSecRef.current = now;
      ais.update({ sec: now });
      const wall = performance.now();
      if (wall - lastUi >= UI_TICK_MS) {
        lastUi = wall;
        secStore.set(now);
      }
    };
    const removeTick = viewer.clock.onTick.addEventListener(onTick);
    onTick(viewer.clock);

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
        const index = ais.pick(pending);
        setHovered(index);
        tipStore.set(index === undefined ? undefined : { index, x: pending.x, y: pending.y });
        viewer.scene.canvas.style.cursor = index === undefined ? '' : 'pointer';
      });
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    handler.setInputAction((click: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
      const index = ais.pick(click.position);
      if (index !== undefined) {
        setSelected(index);
        setDrill(false);
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    return () => {
      cancelAnimationFrame(raf);
      handler.destroy();
      removeTick();
      ais.destroy();
      df.destroy();
      aisRef.current = undefined;
      setDfLayer(undefined);
      if (!viewer.isDestroyed()) viewer.scene.maximumRenderTimeChange = previousMaxChange;
    };
    // 站名只在建图层时读一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewer, ds, initial, secStore, tipStore]);

  useEffect(() => {
    aisRef.current?.update({ visible: allVisible, selected, hovered, dimOthers: true });
  }, [allVisible, selected, hovered, dfLayer]);

  useEffect(() => {
    if (!viewer) return;
    viewer.clock.shouldAnimate = playing;
    viewer.clock.multiplier = speed;
  }, [viewer, playing, speed]);

  // 此刻全港的核验和选中船的测向：时钟每 250ms 推一次，在这里算好，直接更新三维图层，
  // 再放进仓库给左右栏、计数订阅；不经过页面 state，整页不跟着重渲染
  useEffect(() => {
    if (!ds) return undefined;
    const recompute = () => {
      const sec = secStore.get();
      const live = computeLive(ds, sec, sigma);
      const reading =
        selected !== undefined
          ? readDf(ds.vessels[selected], sec, sigma, DF_STATIONS, drill ? DRILL_OFFSET_KM : undefined)
          : undefined;
      liveStore.set(live);
      readingStore.set(reading);
      if (!dfLayer) return;
      dfLayer.setReading(reading);
      const points: [number, number][] = live.flagged
        .filter((f) => f.index !== selected)
        .map((f) => {
          const s = stateAt(ds.vessels[f.index], sec)!;
          return [s.lon, s.lat];
        });
      // 演练时被挪开的选中船也算一个
      if (reading?.fix?.mismatch) points.push([reading.lon, reading.lat]);
      dfLayer.setFlags(points);
    };
    recompute();
    return secStore.subscribe(recompute);
  }, [ds, dfLayer, secStore, liveStore, readingStore, sigma, selected, drill]);

  // 地址栏
  useEffect(() => {
    if (!ds) return;
    const url = new URL(window.location.href);
    if (selected !== undefined) url.searchParams.set('v', ds.vessels[selected].mmsi);
    else url.searchParams.delete('v');
    url.searchParams.set('s', String(sigma));
    url.searchParams.delete('t');
    window.history.replaceState(window.history.state, '', url);
  }, [ds, selected, sigma]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isTypingTarget(event.target)) {
        setSelected(undefined);
        setDrill(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 读时钟的引用而不是 state：flyTo 不随时刻变化重建，左栏的回调保持稳定
  const flyTo = useCallback(
    (index: number) => {
      if (!viewer || !ds) return;
      const s = stateAt(ds.vessels[index], clockSecRef.current);
      if (!s) return;
      flyToPoint(viewer, s.lon, s.lat, { range: 16_000, minRange: 6000, pitchDeg: -55, radius: 2000 });
    },
    [viewer, ds],
  );

  const select = useCallback(
    (index: number) => {
      setSelected(index);
      setDrill(false);
      flyTo(index);
    },
    [flyTo],
  );

  const formatTime = useCallback((elapsed: number) => (ds ? portClock(ds, elapsed, true) : ''), [ds]);
  const locate = useCallback(() => {
    if (selected !== undefined) flyTo(selected);
  }, [flyTo, selected]);
  const close = useCallback(() => {
    setSelected(undefined);
    setDrill(false);
  }, []);

  return (
    <DemoPage dense descriptionId="page.cesium.direction.desc" source="src/pages/Map/Cesium/Direction.tsx">
      <MapWorkbench
        left={
          ds ? (
            <LiveLeftPanel
              ds={ds}
              sigma={sigma}
              onSigma={setSigma}
              liveStore={liveStore}
              selected={selected}
              onSelect={select}
              onHover={setHovered}
            />
          ) : null
        }
        right={
          ds && selected !== undefined ? (
            <LiveVesselPanel
              ds={ds}
              index={selected}
              readingStore={readingStore}
              drill={drill}
              onDrill={setDrill}
              onLocate={locate}
              onClose={close}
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
          {ds && viewer && (
            <>
              <LiveCount liveStore={liveStore} t={t} />
              {selected !== undefined && (
                <Verdict name={vesselLabel(ds.vessels[selected])} readingStore={readingStore} t={t} fmt={fmt} />
              )}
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
          {ds && <HoverTip ds={ds} sigma={sigma} tipStore={tipStore} secStore={secStore} />}
          <DataBadge>{t('df.badge')}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
