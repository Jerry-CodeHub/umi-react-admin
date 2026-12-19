/**
 * 路测回放的面板：左栏选运营商与制式、看整条路的指标和切换列表；右栏是此刻这一秒的读数；
 * 底部是 RSRP 沿里程的剖面图（路测软件的「信号随距离」图），和地图、时间轴三向联动。
 *
 * 回放时刻从值仓库（replayKit）订阅：左栏只在跨过一次切换时重渲染（高亮当前那条），
 * 剖面图只有当前时刻那条竖线跟着时钟动，右栏读数按 5Hz 刷新。
 */
import { useIntl } from '@umijs/max';
import { Segmented, Tooltip } from 'antd';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { OPERATOR_NAME } from '../OpenLayers/FilterPanel';
import { OPERATOR_COLOR, plmnOf, type CellDataset } from '../Shared/cellData';
import {
  CARRIER_MHZ,
  fmtDriveTime,
  GAP_KM,
  HANDOVER_OFFSET_DB,
  HANDOVER_TTT_SEC,
  longestWeakStretch,
  meanServingKm,
  NO_SERVICE_DBM,
  positionAt,
  roadLabel,
  RSRP_BINS,
  rsrpBin,
  smoothSeries,
  type DriveAnalysis,
  type DriveRoute,
} from '../Shared/driveData';
import { PanelSection } from '../Shared/MapWorkbench';
import { useStoreSelector, useStoreValue, type ValueStore } from './replayKit';

export const DRIVE_OPERATORS = ['tmobile', 'att', 'verizon'] as const;
export type DriveOperator = (typeof DRIVE_OPERATORS)[number];
export type DriveRadio = 'LTE' | 'NR';

const useT = () => {
  const intl = useIntl();
  return {
    t: (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    fmt: (n: number, digits = 0) =>
      n.toLocaleString(intl.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  };
};

const BIN_KEYS = ['excellent', 'good', 'fair', 'poor', 'bad'] as const;

/* ------------------------------ 左栏 ------------------------------ */

interface LeftProps {
  route: DriveRoute;
  analysis?: DriveAnalysis;
  operator: DriveOperator;
  onOperator: (op: DriveOperator) => void;
  radio: DriveRadio;
  onRadio: (radio: DriveRadio) => void;
  clock: ValueStore<number>;
  onSeek: (sec: number) => void;
}

/** 不晚于 sec 的最后一次切换（列表里高亮的那条）；切换按时刻排好序，二分 */
const handoverIndexAt = (a: DriveAnalysis | undefined, sec: number) => {
  if (!a) return -1;
  let lo = 0;
  let hi = a.handovers.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a.handovers[mid].sec <= sec) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
};

export const DriveLeftPanel = memo(function DriveLeftPanel(props: LeftProps) {
  const { t, fmt } = useT();
  const { route, analysis: a } = props;
  const weak = useMemo(() => (a ? longestWeakStretch(a) : undefined), [a]);
  const covered = a ? a.binKm.reduce((s, v) => s + v, 0) : 0;
  const goodShare = a && covered > 0 ? (a.binKm[0] + a.binKm[1] + a.binKm[2]) / covered : 0;
  const current = useStoreSelector(props.clock, (sec) => handoverIndexAt(a, sec));

  return (
    <>
      <PanelSection title={t('drive.title')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">
          {t('drive.summary', {
            km: fmt(route.distanceKm, 1),
            min: fmt(route.durationSec / 60),
          })}
        </div>
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('drive.operator')}</div>
        <Segmented
          className="mt-1"
          block
          size="small"
          value={props.operator}
          onChange={(v) => props.onOperator(v as DriveOperator)}
          options={DRIVE_OPERATORS.map((op) => ({
            value: op,
            label: (
              <span className="inline-flex items-center gap-1.5">
                <span className="map-wb-swatch" style={{ background: OPERATOR_COLOR[op] }} />
                {OPERATOR_NAME[op]}
              </span>
            ),
          }))}
        />
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('drive.radio')}</div>
        <Segmented
          className="mt-1"
          block
          size="small"
          value={props.radio}
          onChange={(v) => props.onRadio(v as DriveRadio)}
          options={[
            { value: 'LTE', label: t('drive.radio.lte', { mhz: CARRIER_MHZ.LTE }) },
            { value: 'NR', label: t('drive.radio.nr', { mhz: CARRIER_MHZ.NR }) },
          ]}
        />
      </PanelSection>

      {a && (
        <PanelSection title={t('drive.kpi')}>
          {a.usedSites.length === 0 || covered === 0 ? (
            <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('drive.noSites')}</div>
          ) : (
            <>
              <div className="drive-kpis">
                <div>
                  <b>{fmt(a.handovers.length)}</b>
                  <span>{t('drive.kpi.handovers', { per: fmt(a.handovers.length / route.distanceKm, 1) })}</span>
                </div>
                <div>
                  <b>{t('drive.km', { km: fmt(meanServingKm(a), 2) })}</b>
                  <span>{t('drive.kpi.distance')}</span>
                </div>
                <div>
                  <b>{fmt(goodShare * 100)}%</b>
                  <span>{t('drive.kpi.good')}</span>
                </div>
                <div>
                  <b>{t('drive.km', { km: fmt(weak?.km ?? 0, 1) })}</b>
                  <span>{t('drive.kpi.weak')}</span>
                </div>
              </div>
              <div className="drive-bar mt-3" aria-hidden>
                {RSRP_BINS.map((b, i) =>
                  a.binKm[i] > 0 ? <span key={b.color} style={{ flex: a.binKm[i], background: b.color }} /> : null,
                )}
                {a.gapKm > 0 && <span className="drive-bar-gap" style={{ flex: a.gapKm }} />}
              </div>
              <ul className="m-0 mt-2 list-none p-0 text-[13px]">
                {RSRP_BINS.map((b, i) => (
                  <li key={b.color} className="flex items-center gap-2 py-0.5">
                    <span className="map-wb-swatch" style={{ background: b.color }} />
                    <span className="flex-1">{t(`drive.bin.${BIN_KEYS[i]}`)}</span>
                    <span className="map-wb-count">{t('drive.km', { km: fmt(a.binKm[i], 1) })}</span>
                  </li>
                ))}
                {a.gapKm > 0 && (
                  <li className="flex items-center gap-2 py-0.5">
                    <span className="map-wb-swatch drive-bar-gap" />
                    <Tooltip title={t('drive.gap.hint', { km: GAP_KM })}>
                      <span className="flex-1 underline decoration-dotted underline-offset-2">{t('drive.gap')}</span>
                    </Tooltip>
                    <span className="map-wb-count">{t('drive.km', { km: fmt(a.gapKm, 1) })}</span>
                  </li>
                )}
              </ul>
            </>
          )}
        </PanelSection>
      )}

      {a && a.handovers.length > 0 && (
        <section className="flex min-h-0 flex-1 flex-col">
          <div className="map-wb-section-title px-4 pt-3">
            <span>{t('drive.handovers')}</span>
            <Tooltip title={t('drive.handovers.rule', { db: HANDOVER_OFFSET_DB, sec: HANDOVER_TTT_SEC })}>
              <span className="font-normal underline decoration-dotted underline-offset-2">
                {t('drive.handovers.ruleShort')}
              </span>
            </Tooltip>
          </div>
          <ul className="m-0 list-none overflow-y-auto px-2 pb-2">
            {a.handovers.map((h, i) => (
              <li key={h.sec}>
                <button
                  type="button"
                  className="sit-event"
                  aria-current={i === current}
                  onClick={() => props.onSeek(Math.max(0, h.sec - 5))}
                >
                  <span className="w-12 shrink-0 tabular-nums text-[var(--ant-color-text-tertiary)]">
                    {fmtDriveTime(h.sec)}
                  </span>
                  <span className="min-w-0 flex-1 truncate tabular-nums">
                    #{a.sites[h.from].node} → #{a.sites[h.to].node}
                  </span>
                  <span className="shrink-0 tabular-nums text-[var(--ant-color-text-secondary)]">
                    {t('drive.km', { km: fmt(h.km, 1) })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
});

/* ------------------------------ 右栏：此刻读数 ------------------------------ */

interface NowProps {
  route: DriveRoute;
  analysis?: DriveAnalysis;
  cells: CellDataset;
  clock: ValueStore<number>;
}

const RsrpValue = ({ dbm, gap }: { dbm: number; gap?: boolean }) => {
  const { t } = useT();
  if (gap || dbm <= NO_SERVICE_DBM)
    return <span className="text-[var(--ant-color-text-tertiary)]">{t('drive.none')}</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="map-wb-swatch" style={{ background: RSRP_BINS[rsrpBin(dbm)].color }} />
      {t('drive.dbm', { v: Math.round(dbm) })}
    </span>
  );
};

export const DriveNowPanel = memo(function DriveNowPanel({ route, analysis: a, cells, clock }: NowProps) {
  const { t, fmt } = useT();
  const sec = useStoreValue(clock);
  const p = positionAt(route, sec);
  const k = a ? Math.min(a.serving.length - 1, Math.max(0, Math.round(sec))) : 0;
  const s = a ? a.serving[k] : -1;
  const site = a && s >= 0 ? a.sites[s] : undefined;
  const road = route.roads[p.road];
  const next = a?.handovers.find((h) => h.sec > k);
  const gap = a ? a.gap[k] === 1 : false;

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <PanelSection title={t('drive.now')}>
        <div className="text-base font-semibold">{roadLabel(road) ?? t('drive.ramp')}</div>
        {road.ref && road.name && <div className="text-xs text-[var(--ant-color-text-secondary)]">{road.name}</div>}
        <div className="drive-kpis mt-3">
          <div>
            <b>{fmt(p.speed)}</b>
            <span>{t('drive.speed')}</span>
          </div>
          <div>
            <b>
              {fmt(p.km, 1)} / {fmt(route.distanceKm, 1)}
            </b>
            <span>{t('drive.progress')}</span>
          </div>
        </div>
      </PanelSection>
      {a && (
        <PanelSection title={t('drive.serving')}>
          {site ? (
            <dl className="map-wb-kv m-0">
              <dt>{t('drive.rsrp')}</dt>
              <dd className="font-semibold">
                <RsrpValue dbm={a.rsrp[k]} gap={gap} />
              </dd>
              <dt>{t('drive.node', { radio: a.radio === 'NR' ? 'gNB' : 'eNB' })}</dt>
              <dd>
                #{site.node} · {t('drive.sectors', { n: site.cells })}
              </dd>
              <dt>{t('drive.cell')}</dt>
              <dd>
                {plmnOf(cells, site.cell)}-{cells.area[site.cell]}-{cells.cell[site.cell]}
              </dd>
              <dt>{t('drive.siteDistance')}</dt>
              <dd>{t('drive.km', { km: fmt(a.distance[k], 2) })}</dd>
              <dt>{t('drive.neighbour')}</dt>
              <dd>
                <RsrpValue dbm={a.neighbour[k]} />
              </dd>
              <dt>{t('drive.nextHo')}</dt>
              <dd>{next ? t('drive.km', { km: fmt(next.km - p.km, 1) }) : t('drive.none')}</dd>
            </dl>
          ) : (
            <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('drive.noService')}</div>
          )}
          {gap && <div className="mt-2 text-xs text-[var(--ant-color-warning-text)]">{t('drive.gap.now')}</div>}
        </PanelSection>
      )}
      <PanelSection title={t('drive.method')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">{t('drive.method.body')}</div>
      </PanelSection>
    </div>
  );
});

/* ------------------------------ 底部：RSRP 剖面 ------------------------------ */

const Y_TOP = -60;
const Y_BOTTOM = -125;
/** 弱覆盖：平滑后低于 -105 dBm 且持续 10 秒以上 */
const WEAK_DBM = -105;
const WEAK_MIN_SEC = 10;
const PAD = { left: 44, right: 12, top: 22, bottom: 20 };

interface ChartProps {
  route: DriveRoute;
  analysis?: DriveAnalysis;
  clock: ValueStore<number>;
  onSeek: (sec: number) => void;
}

/** 剖面图上的当前时刻竖线：只有它订阅时钟，整张图不跟着重画 */
function ChartCursor({
  route,
  clock,
  x,
  top,
  bottom,
}: {
  route: DriveRoute;
  clock: ValueStore<number>;
  x: (km: number) => number;
  top: number;
  bottom: number;
}) {
  const sec = useStoreValue(clock);
  const px = x(positionAt(route, sec).km);
  return <line x1={px} x2={px} y1={top} y2={bottom} stroke="var(--ant-color-primary)" strokeWidth={1.5} />;
}

export const DriveChart = memo(function DriveChart({ route, analysis: a, clock, onSeek }: ChartProps) {
  const { t, fmt } = useT();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 180 });
  const [hover, setHover] = useState<number>();

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) =>
      setSize({ w: Math.max(300, entry.contentRect.width), h: Math.max(140, entry.contentRect.height) }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w, h } = size;
  const plotW = w - PAD.left - PAD.right;
  const plotH = h - PAD.top - PAD.bottom;
  const x = (km: number) => PAD.left + (km / route.distanceKm) * plotW;
  const y = (dbm: number) =>
    PAD.top + ((Y_TOP - Math.min(Y_TOP, Math.max(Y_BOTTOM, dbm))) / (Y_TOP - Y_BOTTOM)) * plotH;

  const paths = useMemo(() => {
    if (!a)
      return {
        raw: '',
        serving: '',
        area: '',
        neighbour: '',
        gaps: [] as [number, number][],
        weak: [] as [number, number][],
      };
    const smooth = smoothSeries(a.rsrp, a.gap);
    const smoothN = smoothSeries(a.neighbour, a.gap);
    let raw = '';
    let serving = '';
    let neighbour = '';
    const gaps: [number, number][] = [];
    // 连续 10 秒以上平滑后低于 -105 dBm：弱覆盖路段，在图底标红条（路测报告里要逐段列出来的就是这些）
    const weak: [number, number][] = [];
    let gapStart = -1;
    let weakStart = -1;
    const last = a.km.length - 1;
    for (let k = 0; k <= last; k += 1) {
      const px = x(a.km[k]).toFixed(1);
      raw += `${k ? 'L' : 'M'}${px},${y(a.rsrp[k]).toFixed(1)}`;
      serving += `${k ? 'L' : 'M'}${px},${y(smooth[k]).toFixed(1)}`;
      neighbour += `${k ? 'L' : 'M'}${px},${y(smoothN[k]).toFixed(1)}`;
      if (a.gap[k] && gapStart < 0) gapStart = k;
      if ((!a.gap[k] || k === last) && gapStart >= 0) {
        gaps.push([a.km[gapStart], a.km[k]]);
        gapStart = -1;
      }
      const isWeak = !a.gap[k] && smooth[k] < WEAK_DBM;
      if (isWeak && weakStart < 0) weakStart = k;
      if ((!isWeak || k === last) && weakStart >= 0) {
        if (k - weakStart >= WEAK_MIN_SEC) weak.push([a.km[weakStart], a.km[k]]);
        weakStart = -1;
      }
    }
    const area = `${serving}L${x(a.km[last]).toFixed(1)},${(h - PAD.bottom).toFixed(1)}L${PAD.left},${(h - PAD.bottom).toFixed(1)}Z`;
    return { raw, serving, area, neighbour, gaps, weak };
    // x、y 只依赖尺寸
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, w, h]);

  const kmAt = (clientX: number) => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.min(route.distanceKm, Math.max(0, ((clientX - rect.left - PAD.left) / plotW) * route.distanceKm));
  };
  const secAtKm = (km: number) => {
    if (!a) return 0;
    let lo = 0;
    let hi = a.km.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (a.km[mid] <= km) lo = mid;
      else hi = mid;
    }
    return lo;
  };

  const hk = hover !== undefined && a ? hover : undefined;
  const ticks = [-70, -80, -90, -100, -110, -120];
  const roadSpans = route.roads.map((r, i) => ({
    r,
    x0: x(route.km[r.from]),
    x1: x(i + 1 < route.roads.length ? route.km[route.roads[i + 1].from] : route.distanceKm),
  }));

  return (
    <div className="flex h-full flex-col">
      <div className="map-wb-section-title px-4 pt-2">
        <span>{t('drive.chart')}</span>
        <span className="flex items-center gap-3 font-normal">
          <span className="inline-flex items-center gap-1">
            <span className="drive-legend-line" />
            {t('drive.chart.serving')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="drive-legend-line drive-legend-dash" />
            {t('drive.chart.neighbour')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="drive-legend-tick" />
            {t('drive.chart.ho')}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="drive-legend-weak" />
            {t('drive.chart.weak')}
          </span>
        </span>
      </div>
      <div
        ref={box}
        className="relative min-h-0 flex-1 cursor-crosshair select-none"
        onMouseMove={(e) => setHover(secAtKm(kmAt(e.clientX)))}
        onMouseLeave={() => setHover(undefined)}
        onClick={(e) => onSeek(secAtKm(kmAt(e.clientX)))}
      >
        <svg width={w} height={h} className="absolute inset-0" role="img" aria-label={t('drive.chart')}>
          <defs>
            {/* 曲线和面积按纵坐标上色：同一份阈值（-80 / -90 / -100 / -110），线在哪一档就是哪一档的颜色 */}
            <linearGradient id="drive-grad" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={y(Y_TOP)} y2={y(Y_BOTTOM)}>
              {RSRP_BINS.flatMap((b, i) => {
                const top = i === 0 ? Y_TOP : RSRP_BINS[i - 1].min;
                const bottom = Number.isFinite(b.min) ? b.min : Y_BOTTOM;
                const off = (v: number) => (Y_TOP - v) / (Y_TOP - Y_BOTTOM);
                return [
                  <stop key={`${b.color}a`} offset={off(top)} stopColor={b.color} />,
                  <stop key={`${b.color}b`} offset={off(bottom)} stopColor={b.color} />,
                ];
              })}
            </linearGradient>
            <linearGradient id="drive-fade" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity={0.32} />
              <stop offset="1" stopColor="#fff" stopOpacity={0.04} />
            </linearGradient>
            <mask id="drive-mask">
              <rect x={0} y={0} width={w} height={h} fill="url(#drive-fade)" />
            </mask>
          </defs>
          {paths.gaps.map(([k0, k1]) => (
            <rect
              key={k0}
              x={x(k0)}
              width={Math.max(1, x(k1) - x(k0))}
              y={PAD.top}
              height={plotH}
              fill="url(#drive-hatch)"
            />
          ))}
          <defs>
            <pattern id="drive-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--ant-color-text-quaternary)" strokeWidth="2" />
            </pattern>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={PAD.left} x2={w - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--ant-color-split)" />
              <text x={PAD.left - 6} y={y(v) + 4} textAnchor="end" fontSize={10} fill="var(--ant-color-text-tertiary)">
                {v}
              </text>
            </g>
          ))}
          {roadSpans.map(({ r, x0, x1 }) => {
            const label = roadLabel(r);
            return (
              <g key={r.from}>
                <line x1={x0} x2={x0} y1={4} y2={PAD.top - 4} stroke="var(--ant-color-border)" />
                {label && x1 - x0 > label.length * 6.5 + 8 && (
                  <text x={x0 + 4} y={14} fontSize={10} fill="var(--ant-color-text-secondary)">
                    {label}
                  </text>
                )}
              </g>
            );
          })}
          {/* 逐秒原值只做底纹；主线是 9 秒滑动平均，颜色跟着信号档位走 */}
          <path d={paths.area} fill="url(#drive-grad)" mask="url(#drive-mask)" />
          <path d={paths.raw} fill="none" stroke="var(--ant-color-text-quaternary)" strokeWidth={0.8} opacity={0.6} />
          <path d={paths.neighbour} fill="none" stroke="var(--ant-color-text-tertiary)" strokeDasharray="4 3" />
          <path d={paths.serving} fill="none" stroke="url(#drive-grad)" strokeWidth={2.4} strokeLinejoin="round" />
          {paths.weak.map(([k0, k1]) => (
            <rect
              key={`w${k0}`}
              x={x(k0)}
              width={Math.max(2, x(k1) - x(k0))}
              y={h - PAD.bottom - 4}
              height={4}
              rx={2}
              fill="#d7191c"
            >
              <title>{t('drive.chart.weakSpan', { from: fmt(k0, 1), to: fmt(k1, 1) })}</title>
            </rect>
          ))}
          {a?.handovers.map((ho) => (
            <path
              key={ho.sec}
              d={`M${x(ho.km)},${h - PAD.bottom + 2}l-3,5h6z`}
              fill="var(--ant-color-primary)"
              opacity={0.75}
            />
          ))}
          <ChartCursor route={route} clock={clock} x={x} top={PAD.top} bottom={h - PAD.bottom} />
          {hk !== undefined && a && (
            <line
              x1={x(a.km[hk])}
              x2={x(a.km[hk])}
              y1={PAD.top}
              y2={h - PAD.bottom}
              stroke="var(--ant-color-text-tertiary)"
              strokeDasharray="2 2"
            />
          )}
          <text x={w - PAD.right} y={h - 4} textAnchor="end" fontSize={10} fill="var(--ant-color-text-tertiary)">
            {t('drive.km', { km: fmt(route.distanceKm, 1) })}
          </text>
          <text x={PAD.left} y={h - 4} fontSize={10} fill="var(--ant-color-text-tertiary)">
            {t('drive.chart.axis')}
          </text>
        </svg>
        {hk !== undefined && a && (
          <div className="map-wb-tip absolute z-10" style={{ left: Math.min(x(a.km[hk]) + 10, w - 200), top: PAD.top }}>
            {t('drive.chart.tip', {
              time: fmtDriveTime(hk),
              km: fmt(a.km[hk], 1),
              rsrp: a.gap[hk] ? t('drive.gap') : t('drive.dbm', { v: Math.round(a.rsrp[hk]) }),
            })}
          </div>
        )}
      </div>
    </div>
  );
});
