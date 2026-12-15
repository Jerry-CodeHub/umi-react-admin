/** 左栏：数据集概况、搜索、运营商 / 制式 / 活跃度筛选、着色方式、底图、当前图层图例 */
import { SearchOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Input, Segmented } from 'antd';
import {
  OPERATOR_COLOR,
  RADIO_COLOR,
  RADIO_GENERATION,
  type CellDataset,
  type CellStats,
  type Freshness,
  type OperatorKey,
  type Radio,
} from '../Shared/cellData';
import { PanelSection } from '../Shared/MapWorkbench';
import { ALL_OPERATORS, ALL_RADIOS, type Basemap, type ColorBy } from '../Shared/workbenchState';

export const OPERATOR_NAME: Record<Exclude<OperatorKey, 'other'>, string> = {
  tmobile: 'T-Mobile',
  att: 'AT&T',
  verizon: 'Verizon',
  boost: 'Boost Mobile',
};

export const useOperatorName = () => {
  const intl = useIntl();
  return (key: OperatorKey) => (key === 'other' ? intl.formatMessage({ id: 'wb.op.other' }) : OPERATOR_NAME[key]);
};

export const radioName = (radio: Radio) => `${RADIO_GENERATION[radio]} ${radio}`;

interface FilterPanelProps {
  ds: CellDataset;
  /** 不受当前筛选影响的总数（行尾计数） */
  totals: CellStats;
  shown: CellStats;
  operators: ReadonlySet<OperatorKey>;
  onToggleOperator: (key: OperatorKey, only: boolean) => void;
  radios: ReadonlySet<Radio>;
  onToggleRadio: (key: Radio, only: boolean) => void;
  freshness: Freshness;
  onFreshness: (value: Freshness) => void;
  colorBy: ColorBy;
  onColorBy: (value: ColorBy) => void;
  basemap: Basemap;
  onBasemap: (value: Basemap) => void;
  onSearch: (text: string) => void;
  legend?: { colors: string[]; breaks: number[] };
}

export function FilterPanel(props: FilterPanelProps) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const opName = useOperatorName();
  const fmt = (n: number) => n.toLocaleString(intl.locale);
  const { totals, shown } = props;

  return (
    <>
      <PanelSection title={t('wb.dataset')}>
        <div className="text-base font-semibold leading-6">{t('wb.cells.title')}</div>
        <div className="mt-1 text-xs text-[var(--ant-color-text-secondary)]">
          {t('wb.cells.summary', { cells: fmt(shown.total), sites: fmt(shown.sites), total: fmt(totals.total) })}
        </div>
        <Input
          className="mt-3"
          allowClear
          prefix={<SearchOutlined />}
          placeholder={t('wb.search.placeholder')}
          aria-label={t('wb.search.placeholder')}
          onPressEnter={(event) => props.onSearch((event.target as HTMLInputElement).value)}
        />
      </PanelSection>

      <PanelSection title={t('wb.operators')} extra={<span className="font-normal">{t('wb.altOnly')}</span>}>
        {ALL_OPERATORS.filter((key) => totals.byOperator[key] > 0).map((key) => (
          <button
            key={key}
            type="button"
            className="map-wb-row"
            aria-pressed={props.operators.has(key)}
            onClick={(event) => props.onToggleOperator(key, event.altKey)}
          >
            <span className="map-wb-swatch" style={{ background: OPERATOR_COLOR[key] }} />
            {opName(key)}
            <span className="map-wb-count">{fmt(totals.byOperator[key])}</span>
          </button>
        ))}
      </PanelSection>

      <PanelSection title={t('wb.radios')}>
        {ALL_RADIOS.filter((key) => totals.byRadio[key] > 0).map((key) => (
          <button
            key={key}
            type="button"
            className="map-wb-row"
            aria-pressed={props.radios.has(key)}
            onClick={(event) => props.onToggleRadio(key, event.altKey)}
          >
            <span className="map-wb-swatch" style={{ background: RADIO_COLOR[key] }} />
            {radioName(key)}
            <span className="map-wb-count">{fmt(totals.byRadio[key])}</span>
          </button>
        ))}
      </PanelSection>

      <PanelSection title={t('wb.freshness')}>
        <Segmented<Freshness>
          block
          size="small"
          value={props.freshness}
          onChange={props.onFreshness}
          options={(['all', 'recent', 'stale'] as const).map((value) => ({ value, label: t(`wb.freshness.${value}`) }))}
        />
        <div className="mt-1.5 text-xs text-[var(--ant-color-text-tertiary)]">{t('wb.freshness.hint')}</div>
      </PanelSection>

      <PanelSection title={t('wb.style')}>
        <div className="flex flex-col gap-2">
          <Segmented<ColorBy>
            block
            size="small"
            value={props.colorBy}
            onChange={props.onColorBy}
            aria-label={t('wb.colorBy')}
            options={(['operator', 'radio'] as const).map((value) => ({ value, label: t(`wb.colorBy.${value}`) }))}
          />
          <Segmented<Basemap>
            block
            size="small"
            value={props.basemap}
            onChange={props.onBasemap}
            aria-label={t('map.basemap.label')}
            options={(['light', 'dark', 'osm'] as const).map((value) => ({ value, label: t(`map.basemap.${value}`) }))}
          />
        </div>
      </PanelSection>

      {props.legend && props.legend.colors.length > 0 && (
        <PanelSection title={t('wb.legend.hex')}>
          <div className="flex h-2.5 overflow-hidden rounded-sm">
            {props.legend.colors.map((color) => (
              <span key={color} className="flex-1" style={{ background: color }} />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-xs tabular-nums text-[var(--ant-color-text-secondary)]">
            <span>1</span>
            {props.legend.breaks.map((b) => (
              <span key={b}>{fmt(b)}</span>
            ))}
          </div>
          <div className="mt-1.5 text-xs text-[var(--ant-color-text-tertiary)]">{t('wb.legend.hexHint')}</div>
        </PanelSection>
      )}

      <div className="mt-auto px-4 py-3 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('wb.keys')}</div>
    </>
  );
}
