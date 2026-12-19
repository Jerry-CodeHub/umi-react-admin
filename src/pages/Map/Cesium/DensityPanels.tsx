/**
 * 全美密度页的面板：左栏选精度和着色指标、看全国指标与排行；右栏是选中格子的明细；地图左下角是图例。
 */
import { useIntl } from '@umijs/max';
import { Button, Segmented } from 'antd';
import { memo } from 'react';
import { PanelSection } from '../Shared/MapWorkbench';
import { cellSizeKm, nrShare, placesIn, type HashCell, type Place } from '../Shared/usGridData';

export type DensityMetric = 'count' | 'nr';
export const PRECISIONS = [3, 4] as const;
export type DensityPrecision = (typeof PRECISIONS)[number];

/** 5G 占比的色带：暗蓝灰 → 紫 → 亮紫，0 到 50% 以上 */
export const NR_RAMP = ['#3b4a6b', '#5a54a4', '#7c5cff', '#b18cff', '#f0d7ff'];
export const NR_SCALE_MAX = 0.5;
/** 样本太少的格子不算占比，画成灰色 */
export const MIN_FOR_SHARE: Record<DensityPrecision, number> = { 3: 200, 4: 50 };
export const THIN_CSS = '#5b6472';

const useT = () => {
  const intl = useIntl();
  return {
    t: (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    fmt: (n: number, digits = 0) =>
      n.toLocaleString(intl.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }),
    zh: intl.locale.startsWith('zh'),
    compact: (n: number) =>
      new Intl.NumberFormat(intl.locale, { notation: 'compact', maximumFractionDigits: 1 }).format(n),
  };
};

export const placeName = (place: Place, zh: boolean) => (zh && place.zh ? place.zh : place.name);

export interface RankedCell {
  index: number;
  cell: HashCell;
  name?: string;
  near: boolean;
}

/* ------------------------------ 左栏 ------------------------------ */

interface LeftProps {
  precision: DensityPrecision;
  onPrecision: (p: DensityPrecision) => void;
  metric: DensityMetric;
  onMetric: (m: DensityMetric) => void;
  totalCells: number;
  hashCells: number;
  nationalNr: number;
  /** 小区最多的 5% 格子装下全部小区的比例 */
  topShare: number;
  ranking: RankedCell[];
  selected?: number;
  onSelect: (index: number) => void;
  onHover: (index: number | undefined) => void;
}

export const DensityLeftPanel = memo(function DensityLeftPanel(props: LeftProps) {
  const { t, fmt } = useT();
  return (
    <>
      <PanelSection title={t('density.title')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">{t('density.summary')}</div>
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('density.precision')}</div>
        <Segmented
          className="mt-1"
          block
          size="small"
          value={props.precision}
          onChange={(v) => props.onPrecision(v as DensityPrecision)}
          options={PRECISIONS.map((p) => ({ value: p, label: t(`density.precision.${p}`) }))}
        />
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('density.metric')}</div>
        <Segmented
          className="mt-1"
          block
          size="small"
          value={props.metric}
          onChange={(v) => props.onMetric(v as DensityMetric)}
          options={[
            { value: 'count', label: t('density.metric.count') },
            { value: 'nr', label: t('density.metric.nr') },
          ]}
        />
      </PanelSection>

      <PanelSection title={t('density.kpi')}>
        <div className="drive-kpis">
          <div>
            <b>{fmt(props.totalCells)}</b>
            <span>{t('density.kpi.cells')}</span>
          </div>
          <div>
            <b>{fmt(props.hashCells)}</b>
            <span>{t('density.kpi.hash')}</span>
          </div>
          <div>
            <b>{fmt(props.nationalNr * 100, 1)}%</b>
            <span>{t('density.kpi.nr')}</span>
          </div>
          <div>
            <b>{fmt(props.topShare * 100)}%</b>
            <span>{t('density.kpi.top')}</span>
          </div>
        </div>
      </PanelSection>

      <PanelSection title={t(props.metric === 'count' ? 'density.rank.count' : 'density.rank.nr')}>
        {props.metric === 'nr' && (
          <div className="mb-1 text-xs text-[var(--ant-color-text-tertiary)]">
            {t('density.rank.nrNote', { min: MIN_FOR_SHARE[props.precision] })}
          </div>
        )}
        <ol className="m-0 list-none p-0" onMouseLeave={() => props.onHover(undefined)}>
          {props.ranking.map((r, k) => (
            <li key={r.cell.hash}>
              <button
                type="button"
                className="sit-row"
                aria-current={props.selected === r.index}
                onClick={() => props.onSelect(r.index)}
                onMouseEnter={() => props.onHover(r.index)}
              >
                <span className="w-5 shrink-0 text-right text-xs tabular-nums text-[var(--ant-color-text-tertiary)]">
                  {k + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px]">
                  {r.name ? (r.near ? t('density.near', { name: r.name }) : r.name) : t('density.unnamed')}
                  <span className="ml-1.5 font-mono text-xs text-[var(--ant-color-text-tertiary)]">{r.cell.hash}</span>
                </span>
                <span className="map-wb-count text-[13px]">
                  {props.metric === 'count' ? fmt(r.cell.total) : `${fmt(nrShare(r.cell) * 100)}%`}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </PanelSection>
    </>
  );
});

/* ------------------------------ 右栏 ------------------------------ */

interface CellPanelProps {
  cell: HashCell;
  rank: number;
  of: number;
  name?: string;
  near: boolean;
  nationalNr: number;
  places: readonly Place[];
  onLocate: () => void;
  onClose: () => void;
}

const RADIO_ROWS = [
  { key: 'nr', color: '#7c5cff' },
  { key: 'lte', color: '#13a8a8' },
  { key: 'legacy', color: '#8c8c8c' },
] as const;

export function DensityCellPanel(props: CellPanelProps) {
  const { t, fmt, zh, compact } = useT();
  const { cell } = props;
  const [w, h] = cellSizeKm(cell);
  const share = nrShare(cell);
  const inside = placesIn(cell, props.places).slice(0, 6);
  return (
    <>
      <PanelSection
        title={t('density.cell.title')}
        extra={
          <Button size="small" type="text" onClick={props.onClose}>
            {t('density.cell.close')}
          </Button>
        }
      >
        <div className="text-base font-semibold">
          {props.name ? (props.near ? t('density.near', { name: props.name }) : props.name) : t('density.unnamed')}
        </div>
        <div className="mt-0.5 font-mono text-xs text-[var(--ant-color-text-tertiary)]">{cell.hash}</div>
        <dl className="map-wb-kv mt-3">
          <dt>{t('density.cell.size')}</dt>
          <dd>{t('density.cell.sizeValue', { w: fmt(w), h: fmt(h) })}</dd>
          <dt>{t('density.cell.total')}</dt>
          <dd>{t('density.cell.totalValue', { n: fmt(cell.total), rank: fmt(props.rank), of: fmt(props.of) })}</dd>
          <dt>{t('density.cell.nr')}</dt>
          <dd>
            {t('density.cell.nrValue', {
              share: fmt(share * 100, 1),
              national: fmt(props.nationalNr * 100, 1),
            })}
          </dd>
          <dt>{t('density.cell.grids')}</dt>
          <dd>{t('density.cell.gridsValue', { n: fmt(cell.grids) })}</dd>
        </dl>
        <Button className="mt-3" size="small" block onClick={props.onLocate}>
          {t('density.cell.locate')}
        </Button>
      </PanelSection>

      <PanelSection title={t('density.cell.radio')}>
        <div className="drive-bar" aria-hidden>
          {RADIO_ROWS.map((r) =>
            cell[r.key] > 0 ? <span key={r.key} style={{ flex: cell[r.key], background: r.color }} /> : null,
          )}
        </div>
        <ul className="m-0 mt-2 list-none p-0 text-[13px]">
          {RADIO_ROWS.map((r) => (
            <li key={r.key} className="flex items-center gap-2 py-0.5">
              <span className="map-wb-swatch" style={{ background: r.color }} />
              <span>{t(`density.radio.${r.key}`)}</span>
              <span className="map-wb-count">
                {fmt(cell[r.key])}
                <span className="ml-2 inline-block w-10 text-right">
                  {fmt(cell.total ? (cell[r.key] / cell.total) * 100 : 0)}%
                </span>
              </span>
            </li>
          ))}
        </ul>
      </PanelSection>

      <PanelSection title={t('density.cell.places')}>
        {inside.length === 0 ? (
          <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('density.cell.noPlaces')}</div>
        ) : (
          <ul className="m-0 list-none p-0 text-[13px]">
            {inside.map((p) => (
              <li key={`${p.name}-${p.lon}`} className="flex items-center gap-2 py-0.5">
                <span className="truncate">{placeName(p, zh)}</span>
                <span className="text-xs text-[var(--ant-color-text-tertiary)]">{p.state}</span>
                <span className="map-wb-count">{t('density.cell.pop', { n: compact(p.pop) })}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('density.cell.popNote')}</div>
      </PanelSection>
    </>
  );
}

/* ------------------------------ 图例 ------------------------------ */

export function DensityLegend({
  metric,
  ticks,
  ramp,
}: {
  metric: DensityMetric;
  /** 分位色阶的三个刻度：最少、中位、最多 */
  ticks: [number, number, number];
  ramp: string;
}) {
  const { t, fmt } = useT();
  return (
    <div className="density-legend">
      <div className="density-legend-title">{t(metric === 'count' ? 'density.legend.count' : 'density.legend.nr')}</div>
      <div className="density-legend-bar" style={{ background: ramp }} />
      <div className="density-legend-ticks">
        {metric === 'count' ? (
          <>
            <span>{fmt(ticks[0])}</span>
            <span>{fmt(ticks[1])}</span>
            <span>{fmt(ticks[2])}</span>
          </>
        ) : (
          <>
            <span>0%</span>
            <span>25%</span>
            <span>≥50%</span>
          </>
        )}
      </div>
      <div className="density-legend-note">{t('density.legend.height')}</div>
      {metric === 'nr' && (
        <div className="density-legend-note flex items-center gap-1.5">
          <span className="map-wb-swatch" style={{ background: THIN_CSS, borderRadius: 2 }} />
          {t('density.legend.thin')}
        </div>
      )}
    </div>
  );
}
