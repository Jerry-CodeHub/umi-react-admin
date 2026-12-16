/**
 * 海上态势的两侧面板：左栏筛选与船舶列表、右栏选中船的详情卡或动态流。
 * 结构对齐 OpenLayers 工作台（同一套 MapWorkbench 样式），内容参考 MarineTraffic / VesselFinder 的船舶卡片：
 * 先说是什么船、此刻在干什么，再给识别信息和窗口内统计，最后是这艘船的动态。
 */
import { AimOutlined, CloseOutlined, EyeInvisibleOutlined, EyeOutlined, SearchOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button, Empty, Input, Switch, Tooltip } from 'antd';
import { memo, useMemo } from 'react';
import {
  CATEGORIES,
  CATEGORY_COLOR,
  portClock,
  stateAt,
  vesselLabel,
  type AisDataset,
  type AisEvent,
  type AisEventKind,
  type Vessel,
  type VesselCategory,
} from '../Shared/aisData';
import { PanelSection } from '../Shared/MapWorkbench';
import { useStoreSelector, useStoreValue, type ValueStore } from './replayKit';

const useT = () => {
  const intl = useIntl();
  return {
    t: (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    fmt: (n: number, digits = 0) =>
      n.toLocaleString(intl.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }),
  };
};

const EVENT_COLOR: Record<AisEventKind, string> = {
  depart: 'var(--ant-color-success)',
  stop: 'var(--ant-color-warning)',
  appear: 'var(--ant-color-primary)',
  vanish: 'var(--ant-color-text-quaternary)',
};

const lengthText = (t: ReturnType<typeof useT>['t'], v: Vessel) =>
  v.length ? t('sit.length', { m: v.length }) : t('sit.lengthUnknown');

interface LeftPanelProps {
  ds: AisDataset;
  query: string;
  onQuery: (value: string) => void;
  hidden: ReadonlySet<VesselCategory>;
  onToggleCategory: (category: VesselCategory, only: boolean) => void;
  movingOnly: boolean;
  onMovingOnly: (value: boolean) => void;
  /** 已按筛选排好序的船舶下标 */
  list: number[];
  selected?: number;
  onSelect: (index: number) => void;
  onHover: (index: number | undefined) => void;
}

export const LeftPanel = memo(function LeftPanel(props: LeftPanelProps) {
  const { t, fmt } = useT();
  const { ds } = props;
  const counts = useMemo(() => {
    const c = Object.fromEntries(CATEGORIES.map((k) => [k, 0])) as Record<VesselCategory, number>;
    ds.vessels.forEach((v) => (c[v.category] += 1));
    return c;
  }, [ds]);
  const stationary = useMemo(() => ds.vessels.filter((v) => v.stationary).length, [ds]);
  const date = new Date(ds.startMs).toISOString().slice(0, 10);

  return (
    <>
      <PanelSection title={t('sit.title')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">
          {t('sit.summary', {
            date,
            from: portClock(ds, 0),
            to: portClock(ds, ds.durationSec),
            vessels: fmt(ds.vessels.length),
            points: fmt(ds.meta.pointCount),
          })}
        </div>
        <Input
          className="mt-3"
          allowClear
          prefix={<SearchOutlined />}
          placeholder={t('sit.search')}
          aria-label={t('sit.search')}
          value={props.query}
          onChange={(event) => props.onQuery(event.target.value)}
        />
      </PanelSection>

      <PanelSection title={t('sit.types')} extra={<span className="font-normal">{t('wb.altOnly')}</span>}>
        {CATEGORIES.filter((key) => counts[key] > 0).map((key) => (
          <button
            key={key}
            type="button"
            className="map-wb-row"
            aria-pressed={!props.hidden.has(key)}
            onClick={(event) => props.onToggleCategory(key, event.altKey)}
          >
            <span className="map-wb-swatch" style={{ background: CATEGORY_COLOR[key] }} />
            <span>{t(`sit.cat.${key}`)}</span>
            <span className="map-wb-count">{fmt(counts[key])}</span>
          </button>
        ))}
        <label className="mt-2 flex cursor-pointer items-center justify-between text-[13px]">
          <span>{t('sit.movingOnly')}</span>
          <Switch size="small" checked={props.movingOnly} onChange={props.onMovingOnly} />
        </label>
        <div className="mt-1 text-xs text-[var(--ant-color-text-tertiary)]">
          {t('sit.movingHint', { count: fmt(stationary) })}
        </div>
      </PanelSection>

      <section className="flex min-h-0 flex-1 flex-col">
        <div className="map-wb-section-title px-4 pt-3">
          <span>{t('sit.list')}</span>
          <Tooltip title={t('sit.list.sort')}>
            <span className="font-normal">{t('sit.list.count', { count: fmt(props.list.length) })}</span>
          </Tooltip>
        </div>
        {props.list.length ? (
          <ul className="m-0 list-none overflow-y-auto px-2 pb-2">
            {props.list.map((i) => {
              const v = ds.vessels[i];
              return (
                <li key={v.mmsi}>
                  <button
                    type="button"
                    className="sit-row"
                    aria-current={i === props.selected}
                    onClick={() => props.onSelect(i)}
                    onMouseEnter={() => props.onHover(i)}
                    onMouseLeave={() => props.onHover(undefined)}
                  >
                    <span className="map-wb-swatch" style={{ background: CATEGORY_COLOR[v.category] }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">
                        {v.name ?? t('sit.vessel.unnamed')}
                      </span>
                      <span className="block truncate text-xs text-[var(--ant-color-text-tertiary)]">
                        {t('sit.list.meta', { type: t(`sit.cat.${v.category}`), length: lengthText(t, v) })}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-[var(--ant-color-text-secondary)]">
                      {v.stationary ? t('sit.list.moored') : t('sit.list.maxSpeed', { kn: fmt(v.maxSog, 1) })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <Empty className="my-6" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('sit.notFound')} />
        )}
      </section>
    </>
  );
});

/** 航速图上的当前时刻竖线：只有它跟着时钟重渲染 */
function SpeedCursor({
  clock,
  durationSec,
  width,
  height,
}: {
  clock: ValueStore<number>;
  durationSec: number;
  width: number;
  height: number;
}) {
  const sec = useStoreValue(clock);
  const x = (sec / durationSec) * width;
  return <line x1={x} x2={x} y1={0} y2={height} stroke="var(--ant-color-text)" strokeDasharray="2 2" />;
}

/** 航速随时间的小折线，竖线标出当前回放时刻（Flightradar24 航班卡片里的高度/速度曲线） */
function SpeedChart({ ds, v, clock }: { ds: AisDataset; v: Vessel; clock: ValueStore<number> }) {
  const W = 296;
  const H = 64;
  const path = useMemo(() => {
    const top = Math.max(2, Math.ceil(v.maxSog / 5) * 5);
    let d = '';
    let pen = false;
    for (let k = 0; k < v.t.length; k += 1) {
      const s = v.sog[k];
      if (Number.isNaN(s)) {
        pen = false;
        continue;
      }
      const x = (v.t[k] / ds.durationSec) * W;
      const y = H - (s / top) * (H - 4) - 2;
      d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
      pen = true;
    }
    return { d, top };
  }, [ds, v]);
  return (
    <svg viewBox={`0 0 ${W} ${H + 14}`} className="block w-full" role="img" aria-hidden>
      <line x1={0} x2={W} y1={H} y2={H} stroke="var(--ant-color-split)" />
      <text x={0} y={10} fontSize={10} fill="var(--ant-color-text-tertiary)">
        {path.top}
      </text>
      <path d={path.d} fill="none" stroke={CATEGORY_COLOR[v.category]} strokeWidth={1.5} />
      <SpeedCursor clock={clock} durationSec={ds.durationSec} width={W} height={H} />
      <text x={0} y={H + 12} fontSize={10} fill="var(--ant-color-text-tertiary)">
        {portClock(ds, 0)}
      </text>
      <text x={W} y={H + 12} fontSize={10} textAnchor="end" fill="var(--ant-color-text-tertiary)">
        {portClock(ds, ds.durationSec)}
      </text>
    </svg>
  );
}

interface EventListProps {
  ds: AisDataset;
  events: AisEvent[];
  indexOf: Map<string, number>;
  onJump: (event: AisEvent) => void;
  showName?: boolean;
}

const EventList = memo(function EventList({ ds, events, indexOf, onJump, showName = true }: EventListProps) {
  const { t } = useT();
  return (
    <ul className="m-0 list-none p-0">
      {events.map((event) => {
        const v = ds.vessels[indexOf.get(event.mmsi) ?? 0];
        return (
          <li key={event.id}>
            <button type="button" className="sit-event" onClick={() => onJump(event)}>
              <span className="w-[42px] shrink-0 tabular-nums text-[var(--ant-color-text-tertiary)]">
                {portClock(ds, event.sec)}
              </span>
              <span className="sit-event-dot" style={{ background: EVENT_COLOR[event.kind] }} />
              <span className="min-w-0 flex-1 truncate">
                {showName ? (
                  <>
                    <span className="font-medium">{vesselLabel(v)}</span>{' '}
                    <span className="text-[var(--ant-color-text-secondary)]">{t(`sit.ev.${event.kind}`)}</span>
                  </>
                ) : (
                  t(`sit.ev.${event.kind}`)
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
});

/** 已发生（sec 不晚于当前时刻）的事件数：事件按时刻排好序，二分 */
const countHappened = (events: AisEvent[], sec: number) => {
  let lo = 0;
  let hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].sec <= sec) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

export const EventFeed = memo(function EventFeed({
  clock,
  ...props
}: Omit<EventListProps, 'showName'> & { clock: ValueStore<number> }) {
  const { t } = useT();
  const { events } = props;
  // 只订阅「已发生的事件数」：跨过一条事件才重渲染，不跟着 4Hz 时钟刷。
  // 列表只在这个数变化时重切，最新的在上面，最多 80 条；按数量而不是按时间分桶缓存，回拖时间轴也不会露出还没发生的事件
  const happened = useStoreSelector(clock, (sec) => countHappened(events, sec));
  const shown = useMemo(() => events.slice(Math.max(0, happened - 80), happened).reverse(), [events, happened]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="map-wb-section-title px-4 pt-3">
        <span>{t('sit.events')}</span>
        <Tooltip title={t('sit.events.hint')}>
          <span className="cursor-help font-normal underline decoration-dotted">?</span>
        </Tooltip>
      </div>
      {shown.length ? (
        <div className="overflow-y-auto px-2 pb-2">
          <EventList {...props} events={shown} />
        </div>
      ) : (
        <Empty className="my-6" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('sit.events.empty')} />
      )}
    </div>
  );
});

interface VesselPanelProps {
  ds: AisDataset;
  index: number;
  clock: ValueStore<number>;
  events: AisEvent[];
  indexOf: Map<string, number>;
  following: boolean;
  onFollow: () => void;
  onLocate: () => void;
  onJump: (event: AisEvent) => void;
  onClose: () => void;
}

export const VesselPanel = memo(function VesselPanel({
  ds,
  index,
  clock,
  events,
  indexOf,
  following,
  onFollow,
  onLocate,
  onJump,
  onClose,
}: VesselPanelProps) {
  const { t, fmt } = useT();
  const v = ds.vessels[index];
  // 航速、航向、状态每 250ms 跟着回放刷新；下面的识别信息和事件列表（memo）不跟着重画
  const sec = useStoreValue(clock);
  const s = stateAt(v, sec);
  const mine = useMemo(() => events.filter((e) => e.mmsi === v.mmsi), [events, v]);
  const num = (x: number, unit: 'kn' | 'deg') =>
    Number.isNaN(x)
      ? t('sit.vessel.na')
      : unit === 'kn'
        ? t('sit.vessel.kn', { kn: fmt(x, 1) })
        : t('sit.vessel.deg', { deg: fmt(x) });

  return (
    <div className="flex min-h-0 flex-col">
      <div className="h-1 shrink-0" style={{ background: CATEGORY_COLOR[v.category] }} />
      <div className="flex items-start gap-2 px-4 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[var(--ant-color-text-secondary)]">
            {t(`sit.cat.${v.category}`)} · {lengthText(t, v)}
          </div>
          <div className="mt-0.5 truncate text-lg leading-7 font-semibold">{v.name ?? t('sit.vessel.unnamed')}</div>
          <div
            className={`mt-1 text-xs ${s?.underway ? 'text-[var(--ant-color-success-text)]' : 'text-[var(--ant-color-text-secondary)]'}`}
          >
            {s ? (s.underway ? t('sit.vessel.underway') : t('sit.vessel.moored')) : t('sit.vessel.notReporting')}
          </div>
        </div>
        <Button type="text" size="small" icon={<CloseOutlined />} aria-label={t('common.close')} onClick={onClose} />
      </div>
      <div className="flex gap-2 px-4 pb-3">
        <Button size="small" icon={<AimOutlined />} onClick={onLocate} disabled={!s}>
          {t('sit.vessel.locate')}
        </Button>
        <Button
          size="small"
          type={following ? 'primary' : 'default'}
          icon={following ? <EyeInvisibleOutlined /> : <EyeOutlined />}
          onClick={onFollow}
          disabled={!s && !following}
        >
          {following ? t('sit.vessel.unfollow') : t('sit.vessel.follow')}
        </Button>
      </div>

      <div className="grid grid-cols-3 border-t border-[var(--ant-color-split)]">
        {(
          [
            ['sit.vessel.sog', s ? num(s.sog, 'kn') : '—'],
            ['sit.vessel.cog', s ? num(s.cog, 'deg') : '—'],
            ['sit.vessel.heading', s ? num(s.heading, 'deg') : '—'],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="px-4 py-2.5">
            <div className="text-xs text-[var(--ant-color-text-secondary)]">{t(label)}</div>
            <div className="mt-0.5 text-[15px] font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </div>

      <div className="border-t border-[var(--ant-color-split)] px-4 py-3">
        <div className="mb-1 text-xs font-semibold text-[var(--ant-color-text-secondary)]">
          {t('sit.vessel.speedChart')}
        </div>
        <SpeedChart ds={ds} v={v} clock={clock} />
      </div>

      <dl className="map-wb-kv border-t border-[var(--ant-color-split)] px-4 py-3">
        <dt>MMSI</dt>
        <dd>{v.mmsi}</dd>
        {v.imo && (
          <>
            <dt>IMO</dt>
            <dd>{v.imo.replace(/^IMO/, '')}</dd>
          </>
        )}
        {v.callsign && (
          <>
            <dt>{t('sit.vessel.callsign')}</dt>
            <dd>{v.callsign}</dd>
          </>
        )}
        {v.length && v.width ? (
          <>
            <dt>{t('sit.vessel.size')}</dt>
            <dd>{t('sit.vessel.sizeValue', { length: v.length, width: v.width })}</dd>
          </>
        ) : null}
        {v.draft ? (
          <>
            <dt>{t('sit.vessel.draft')}</dt>
            <dd>{t('sit.vessel.draftValue', { draft: fmt(v.draft, 1) })}</dd>
          </>
        ) : null}
        {v.aisClass && (
          <>
            <dt>{t('sit.vessel.aisClass')}</dt>
            <dd>Class {v.aisClass}</dd>
          </>
        )}
        <dt>{t('sit.vessel.seen')}</dt>
        <dd>
          {portClock(ds, v.t[0])}–{portClock(ds, v.t[v.t.length - 1])}
        </dd>
        <dt>{t('sit.vessel.reports')}</dt>
        <dd>{fmt(v.t.length)}</dd>
        <dt>{t('sit.vessel.distance')}</dt>
        <dd>{t('sit.vessel.distanceValue', { km: fmt(v.distanceKm, 1), nm: fmt(v.distanceKm / 1.852, 1) })}</dd>
        <dt>{t('sit.vessel.maxSog')}</dt>
        <dd>{t('sit.vessel.kn', { kn: fmt(v.maxSog, 1) })}</dd>
      </dl>

      {mine.length > 0 && (
        <div className="border-t border-[var(--ant-color-split)] px-2 py-3">
          <div className="mb-1 px-2 text-xs font-semibold text-[var(--ant-color-text-secondary)]">
            {t('sit.vessel.events')}
          </div>
          <EventList ds={ds} events={mine} indexOf={indexOf} onJump={onJump} showName={false} />
        </div>
      )}
    </div>
  );
});
