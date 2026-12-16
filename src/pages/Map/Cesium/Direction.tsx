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
 */
import { SCENE_THEME, useCesiumViewer } from '@/components/CesiumViewer';
import { isNavigating } from '@/components/CesiumViewer/navigation';
import { TimeDeck } from '@/components/CesiumViewer/TimeDeck';
import DemoPage from '@/components/DemoPage';
import { Alert, ConfigProvider } from 'antd';
import * as Cesium from 'cesium';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadAis, portClock, stateAt, vesselLabel, type AisDataset } from '../Shared/aisData';
import { CesiumMap } from '../Shared/CesiumMap';
import { DF_STATIONS, readDf, type DfReading } from '../Shared/dfModel';
import { DataBadge, isTypingTarget, MapWorkbench } from '../Shared/MapWorkbench';
import { useAreaFormat } from './AreaPanels';
import { createDfLayer, type DfLayer } from './DfLayer';
import { DfLeftPanel, DfVesselPanel, DRILL_OFFSET_KM, SIGMAS, type DfLive } from './DfPanels';
import { createAisLayer, type AisLayer } from './SituationLayer';

const SPEEDS = [10, 30, 60, 120];
/** 从南边海上往北看：三个站和港外锚地都在画面里 */
const HOME: [number, number, number] = [-118.215, 33.47, 30_000];
const ENTRY = { heading: 0, pitch: Cesium.Math.toRadians(-52) };
const UI_TICK_MS = 250;
const START_SEC = 1800;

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
  const [sec, setSec] = useState(initial.sec);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(30);
  const [tip, setTip] = useState<{ index: number; x: number; y: number }>();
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
    let best = -1;
    ds.vessels.forEach((v, i) => {
      const s = stateAt(v, initial.sec);
      if (!s?.underway || !readDf(v, initial.sec, initial.sigma)?.fix) return;
      if (best < 0 || (v.length ?? 0) > (ds.vessels[best].length ?? 0)) best = i;
    });
    if (best >= 0) setSelected(best);
  }, [ds, initial]);

  const allVisible = useMemo(() => new Uint8Array(ds?.vessels.length ?? 0).fill(1), [ds]);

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
        setSec(now);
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
          setTip(undefined);
          return;
        }
        const index = ais.pick(pending);
        setHovered(index);
        setTip(index === undefined ? undefined : { index, x: pending.x, y: pending.y });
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
  }, [viewer, ds, initial]);

  useEffect(() => {
    aisRef.current?.update({ visible: allVisible, selected, hovered });
  }, [allVisible, selected, hovered, dfLayer]);

  useEffect(() => {
    if (!viewer) return;
    viewer.clock.shouldAnimate = playing;
    viewer.clock.multiplier = speed;
  }, [viewer, playing, speed]);

  // 此刻全港的核验：每 250ms 跟着回放刷新一次
  const live: DfLive = useMemo(() => {
    const inView = DF_STATIONS.map(() => 0);
    const flagged: DfLive['flagged'] = [];
    const offsets: number[] = [];
    let present = 0;
    ds?.vessels.forEach((v, i) => {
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
  }, [ds, sec, sigma]);

  const reading: DfReading | undefined = useMemo(
    () =>
      ds && selected !== undefined
        ? readDf(ds.vessels[selected], sec, sigma, DF_STATIONS, drill ? DRILL_OFFSET_KM : undefined)
        : undefined,
    [ds, selected, sec, sigma, drill],
  );

  useEffect(() => dfLayer?.setReading(reading), [dfLayer, reading]);
  useEffect(() => {
    if (!dfLayer || !ds) return;
    const points: [number, number][] = live.flagged
      .filter((f) => f.index !== selected)
      .map((f) => {
        const s = stateAt(ds.vessels[f.index], sec)!;
        return [s.lon, s.lat];
      });
    // 演练时被挪开的选中船也算一个
    if (reading?.fix?.mismatch) points.push([reading.lon, reading.lat]);
    dfLayer.setFlags(points);
  }, [dfLayer, ds, live, selected, reading, sec]);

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

  const flyTo = useCallback(
    (index: number) => {
      if (!viewer || !ds) return;
      const s = stateAt(ds.vessels[index], sec);
      if (!s) return;
      viewer.camera.flyToBoundingSphere(
        new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(s.lon, s.lat, 0), 2000),
        { offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-55), 16_000), duration: 1.2 },
      );
    },
    [viewer, ds, sec],
  );

  const select = useCallback(
    (index: number) => {
      setSelected(index);
      setDrill(false);
      flyTo(index);
    },
    [flyTo],
  );

  const tipVessel = tip && ds ? ds.vessels[tip.index] : undefined;
  const tipReading = tipVessel ? readDf(tipVessel, sec, sigma) : undefined;

  return (
    <DemoPage descriptionId="page.cesium.direction.desc" source="src/pages/Map/Cesium/Direction.tsx">
      <MapWorkbench
        left={
          ds ? (
            <DfLeftPanel
              ds={ds}
              sigma={sigma}
              onSigma={setSigma}
              live={live}
              selected={selected}
              onSelect={select}
              onHover={setHovered}
            />
          ) : null
        }
        right={
          ds && selected !== undefined ? (
            <DfVesselPanel
              ds={ds}
              index={selected}
              reading={reading}
              drill={drill}
              onDrill={setDrill}
              onLocate={() => flyTo(selected)}
              onClose={() => {
                setSelected(undefined);
                setDrill(false);
              }}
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
              <div className="sit-live">
                {t('df.live', { present: live.present, fixed: live.fixed, flagged: live.flagged.length })}
              </div>
              <ConfigProvider theme={SCENE_THEME}>
                <div className="map-wb-timeline">
                  <TimeDeck
                    viewer={viewer}
                    playing={playing}
                    onPlayingChange={setPlaying}
                    speed={speed}
                    onSpeedChange={setSpeed}
                    speeds={SPEEDS}
                    formatTime={(elapsed) => portClock(ds, elapsed, true)}
                  />
                </div>
              </ConfigProvider>
            </>
          )}
          {tip && tipVessel && (
            <div className="map-wb-tip absolute z-10" style={{ left: tip.x + 14, top: tip.y + 14 }}>
              <div className="font-semibold">{vesselLabel(tipVessel)}</div>
              {tipReading?.fix
                ? t(tipReading.fix.mismatch ? 'df.tip.mismatch' : 'df.tip.ok', { m: fmt(tipReading.fix.offsetM) })
                : t('df.tip.nofix')}
            </div>
          )}
          <DataBadge>{t('df.badge')}</DataBadge>
        </CesiumMap>
      </MapWorkbench>
    </DemoPage>
  );
}
