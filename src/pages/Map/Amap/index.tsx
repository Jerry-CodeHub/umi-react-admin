/**
 * 高德地图页：洛杉矶盆地各运营商的跟踪区（TAC）总览。
 * 数据与 OpenLayers 工作台同源（OpenCelliD，CC BY-SA 4.0），但讲的是另一件事：工作台看单个小区，
 * 这里看运营商怎么分区规划——哪家在哪里、每个跟踪区多少小区、5G 占几成、最近一次被测到是什么时候。
 * 交互取自：
 * - Esri 运营看板：顶部运营商指标卡，点卡片就是筛选；
 * - Google 地图的列表 + 地图双联动：左侧列表悬停即在地图上高亮，点选飞过去、右侧出详情；
 * - Linear / Gmail 的 J / K：键盘逐个过跟踪区，Esc 收起。
 * 三个部署环境都没有配置 AMAP_KEY：此时同一套界面改用 OpenStreetMap 底图（OpenLayers 绘制），并在地图上方说明；
 * 配置 Key 后自动换成高德底图。
 */
import DemoPage from '@/components/DemoPage';
import { useChartTheme } from '@/hooks/useChartTheme';
import { InfoCircleOutlined, SearchOutlined } from '@ant-design/icons';
import { history, useIntl } from '@umijs/max';
import { Input, Result, Segmented, Spin, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { radioName, useOperatorName } from '../OpenLayers/FilterPanel';
import {
  OPERATOR_COLOR,
  RADIO_COLOR,
  dayToIso,
  loadCells,
  type CellDataset,
  type OperatorKey,
} from '../Shared/cellData';
import { DataBadge, MapWorkbench, PanelSection, isTypingTarget } from '../Shared/MapWorkbench';
import { buildTrackingAreas, type TrackingArea } from '../Shared/tacData';
import { ALL_OPERATORS } from '../Shared/workbenchState';
import './amap.css';
import { TacMapAmap, hasAmapKey } from './TacMapAmap';
import { TacMapOl } from './TacMapOl';
import { TacPanel } from './TacPanel';

/** 列表只列小区数达到这个数的跟踪区：更小的多是零星误测，进列表只会稀释 */
const MIN_CELLS = 10;
type SortKey = 'cells' | 'nr' | 'area';

const readQuery = () => {
  const p = new URLSearchParams(window.location.search);
  const op = p.get('op');
  return {
    tac: p.get('tac') ?? undefined,
    // 三家运营商的跟踪区互相重叠，全叠在一起看不清；默认只看小区最多的 T-Mobile，点卡片切换或再点一次看全部
    op:
      op && (ALL_OPERATORS as readonly string[]).includes(op)
        ? (op as OperatorKey)
        : p.get('tac')
          ? undefined
          : 'tmobile',
  };
};

export default function AmapOverview() {
  const intl = useIntl();
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const opName = useOperatorName();
  const fmt = (n: number) => n.toLocaleString(intl.locale);
  const { dark } = useChartTheme();
  const initial = useMemo(readQuery, []);
  const hasKey = hasAmapKey();
  const [ds, setDs] = useState<CellDataset>();
  const [loadError, setLoadError] = useState<string>();
  const [mapError, setMapError] = useState<string>();
  const [carrier, setCarrier] = useState<OperatorKey | undefined>(initial.op);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('cells');
  const [selectedKey, setSelectedKey] = useState<string | undefined>(initial.tac);
  const [hoveredKey, setHoveredKey] = useState<string>();
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    loadCells().then(setDs, (error: unknown) => setLoadError(String(error)));
  }, []);

  const allTacs = useMemo(() => (ds ? buildTrackingAreas(ds, MIN_CELLS) : []), [ds]);
  const kpis = useMemo(
    () =>
      ALL_OPERATORS.filter((op) => op !== 'other')
        .map((op) => {
          const mine = allTacs.filter((tac) => tac.operator === op);
          const cells = mine.reduce((s, tac) => s + tac.cells.length, 0);
          const nr = mine.reduce((s, tac) => s + tac.byRadio.NR, 0);
          return { op, tacs: mine.length, cells, nrShare: cells ? nr / cells : 0 };
        })
        .filter((k) => k.tacs > 0),
    [allTacs],
  );

  const list = useMemo(() => {
    const q = query.trim();
    const rows = allTacs.filter(
      (tac) => (!carrier || tac.operator === carrier) && (!q || String(tac.area).includes(q)),
    );
    const nrShare = (tac: TrackingArea) => tac.byRadio.NR / tac.cells.length;
    return rows.sort((a, b) =>
      sort === 'nr'
        ? nrShare(b) - nrShare(a)
        : sort === 'area'
          ? b.areaKm2 - a.areaKm2
          : b.cells.length - a.cells.length,
    );
  }, [allTacs, carrier, query, sort]);

  const selected = useMemo(() => allTacs.find((tac) => tac.key === selectedKey), [allTacs, selectedKey]);

  // 地址栏：?op=&tac=，复制链接即同一画面
  useEffect(() => {
    const p = new URLSearchParams();
    if (carrier) p.set('op', carrier);
    if (selectedKey) p.set('tac', selectedKey);
    const qs = p.toString();
    const url = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`)
      window.history.replaceState(window.history.state, '', url);
  }, [carrier, selectedKey]);

  // 选中行滚进可视区
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedKey]);

  // J / K 逐个过列表，Esc 收起
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'escape') return setSelectedKey(undefined);
      if (key !== 'j' && key !== 'k') return undefined;
      if (list.length === 0) return undefined;
      event.preventDefault();
      const at = list.findIndex((tac) => tac.key === selectedKey);
      const next =
        at < 0 ? (key === 'j' ? 0 : list.length - 1) : (at + (key === 'j' ? 1 : -1) + list.length) % list.length;
      setSelectedKey(list[next].key);
      return undefined;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [list, selectedKey]);

  const openInWorkbench = (tac: TrackingArea) =>
    history.push(`/map/openlayers?op=${tac.operator}&z=12&c=${tac.center[0].toFixed(2)},${tac.center[1].toFixed(2)}`);

  const MapImpl = hasKey && !mapError ? TacMapAmap : TacMapOl;

  return (
    <DemoPage descriptionId="page.amap.desc" source="src/pages/Map/Amap/index.tsx">
      <MapWorkbench
        className="amap-overview"
        left={
          <>
            <PanelSection title={t('tac.list.title')} extra={<span className="font-normal">{t('tac.list.keys')}</span>}>
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder={t('tac.list.search')}
                aria-label={t('tac.list.search')}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <Segmented<SortKey>
                className="mt-2"
                block
                size="small"
                value={sort}
                onChange={setSort}
                aria-label={t('tac.sort.label')}
                options={(['cells', 'nr', 'area'] as const).map((value) => ({ value, label: t(`tac.sort.${value}`) }))}
              />
              <div className="mt-2 text-xs text-[var(--ant-color-text-secondary)]">
                {t('tac.list.count', { count: list.length, min: MIN_CELLS })}
              </div>
            </PanelSection>
            {!ds && !loadError ? (
              <div className="p-4">
                <Spin size="small" />
              </div>
            ) : (
              <ul ref={listRef} className="tac-list" aria-label={t('tac.list.title')}>
                {list.map((tac) => {
                  const nr = Math.round((tac.byRadio.NR / tac.cells.length) * 100);
                  return (
                    <li key={tac.key}>
                      <button
                        type="button"
                        className="tac-row"
                        aria-current={tac.key === selectedKey}
                        data-hover={tac.key === hoveredKey || undefined}
                        onClick={() => setSelectedKey(tac.key === selectedKey ? undefined : tac.key)}
                        onMouseEnter={() => setHoveredKey(tac.key)}
                        onMouseLeave={() => setHoveredKey(undefined)}
                      >
                        <span className="tac-stripe" style={{ background: OPERATOR_COLOR[tac.operator] }} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="font-semibold tabular-nums">TAC {tac.area}</span>
                            <span className="text-xs text-[var(--ant-color-text-secondary)]">
                              {opName(tac.operator)}
                            </span>
                          </span>
                          <span className="mt-0.5 block text-xs text-[var(--ant-color-text-secondary)] tabular-nums">
                            {t('tac.row.meta', { cells: fmt(tac.cells.length), nr, km2: fmt(Math.round(tac.areaKm2)) })}
                          </span>
                          <span className="tac-bar" aria-hidden>
                            {(['NR', 'LTE', 'UMTS', 'GSM'] as const).map((r) =>
                              tac.byRadio[r] ? (
                                <span key={r} style={{ flexGrow: tac.byRadio[r], background: RADIO_COLOR[r] }} />
                              ) : null,
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        }
        right={
          ds && selected ? (
            <TacPanel
              ds={ds}
              tac={selected}
              onClose={() => setSelectedKey(undefined)}
              onOpenWorkbench={() => openInWorkbench(selected)}
            />
          ) : undefined
        }
      >
        <div className="absolute inset-0" data-basemap={dark ? 'dark' : 'light'}>
          {ds && (
            <MapImpl
              ds={ds}
              tacs={list}
              selected={selected}
              hoveredKey={hoveredKey}
              dark={dark}
              onSelect={setSelectedKey}
              onHover={setHoveredKey}
              onError={setMapError}
            />
          )}
        </div>
        <div className="tac-kpis" role="group" aria-label={t('tac.kpi.label')}>
          {kpis.map((k) => (
            <button
              key={k.op}
              type="button"
              className="tac-kpi"
              aria-pressed={carrier === k.op}
              data-dim={(carrier && carrier !== k.op) || undefined}
              onClick={() => setCarrier(carrier === k.op ? undefined : k.op)}
            >
              <span className="tac-kpi-top" style={{ background: OPERATOR_COLOR[k.op] }} />
              <span className="text-xs text-[var(--ant-color-text-secondary)]">{opName(k.op)}</span>
              <span className="text-xl leading-7 font-semibold tabular-nums">{fmt(k.cells)}</span>
              <span className="text-xs text-[var(--ant-color-text-secondary)] tabular-nums">
                {t('tac.kpi.meta', { tacs: k.tacs, nr: Math.round(k.nrShare * 100) })}
              </span>
              <span className="tac-kpi-nr" aria-hidden>
                <span style={{ width: `${Math.round(k.nrShare * 100)}%`, background: RADIO_COLOR.NR }} />
              </span>
            </button>
          ))}
        </div>
        {(!hasKey || mapError) && (
          <Tooltip
            placement="bottomRight"
            title={mapError ? t('tac.amapFailed', { reason: mapError }) : t('tac.noKey')}
          >
            <span className="tac-keynote" data-error={mapError ? true : undefined} tabIndex={0}>
              <InfoCircleOutlined aria-hidden />
              {t('tac.noKey.short')}
            </span>
          </Tooltip>
        )}
        {loadError && (
          <div className="absolute inset-0 grid place-items-center bg-[var(--ant-color-bg-container)]">
            <Result status="warning" title={t('wb.loadFailed')} subTitle={loadError} />
          </div>
        )}
        <div className="tac-legend">
          {(['NR', 'LTE', 'UMTS'] as const).map((r) => (
            <span key={r} className="inline-flex items-center gap-1">
              <span className="map-wb-swatch" style={{ background: RADIO_COLOR[r] }} />
              {radioName(r)}
            </span>
          ))}
        </div>
        <DataBadge>
          {t('wb.badge.cells', { date: ds ? dayToIso(ds.snapshotDay) : '…' })}{' '}
          {hasKey && !mapError ? t('tac.badge.amap') : '© OpenStreetMap'}
        </DataBadge>
      </MapWorkbench>
    </DemoPage>
  );
}
