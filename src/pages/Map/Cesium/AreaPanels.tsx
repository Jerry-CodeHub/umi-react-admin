/**
 * 范围统计页的左栏：选范围（常用区域 / 圆 / 矩形 / 多边形）、测距，再看范围内的汇总——
 * 面积、小区、基站、密度、5G 占比，按运营商和制式分开，最后是小区最多的几个基站。
 * 数字都从同一份选中集合算出来，和地图上亮起的点、底部表格一一对应。
 */
import { radioName, useOperatorName } from '@/pages/Map/OpenLayers/FilterPanel';
import { useIntl } from '@umijs/max';
import { Button, Segmented } from 'antd';
import { memo } from 'react';
import type { NodeColumn } from '../Shared/areaQuery';
import {
  OPERATOR_COLOR,
  RADIO_COLOR,
  type CellDataset,
  type CellStats,
  type OperatorKey,
  type Radio,
} from '../Shared/cellData';
import { PanelSection } from '../Shared/MapWorkbench';

export type AreaTool = 'pan' | 'circle' | 'box' | 'polygon' | 'measure';
export type Units = 'km' | 'mi';

export const KM_PER_MI = 1.609344;
export const KM2_PER_MI2 = KM_PER_MI ** 2;

export const PRESETS = [
  { key: 'dtla', center: [-118.2468, 34.0522] },
  { key: 'lax', center: [-118.4085, 33.9416] },
  { key: 'polb', center: [-118.2165, 33.7542] },
  { key: 'hollywood', center: [-118.3287, 34.0928] },
] as const satisfies readonly { key: string; center: [number, number] }[];
export type PresetKey = (typeof PRESETS)[number]['key'];
export const PRESET_RADIUS_KM = 3;

export const useAreaFormat = () => {
  const intl = useIntl();
  const fmt = (n: number, digits = 0) =>
    n.toLocaleString(intl.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return {
    t: (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    fmt,
    length: (km: number, units: Units) =>
      units === 'km' ? `${fmt(km, km < 10 ? 2 : 1)} km` : `${fmt(km / KM_PER_MI, km < 16 ? 2 : 1)} mi`,
    area: (km2: number, units: Units) =>
      units === 'km' ? `${fmt(km2, km2 < 10 ? 2 : 1)} km²` : `${fmt(km2 / KM2_PER_MI2, km2 < 26 ? 2 : 1)} mi²`,
  };
};

export interface AreaSummary {
  areaKm2: number;
  stats: CellStats;
  nodes: NodeColumn[];
  nodesByOperator: Record<OperatorKey, number>;
  tacs: number;
}

interface LeftProps {
  ds: CellDataset;
  tool: AreaTool;
  onTool: (tool: AreaTool) => void;
  preset?: PresetKey;
  onPreset: (key: PresetKey) => void;
  units: Units;
  onUnits: (units: Units) => void;
  summary?: AreaSummary;
  onClear: () => void;
  measureKm?: number;
  measureSegments: number;
  onClearMeasure: () => void;
  selectedNode?: number;
  onNode: (index: number) => void;
  onHoverNode: (index: number | undefined) => void;
}

const TOP_NODES = 8;
const RADIOS: Radio[] = ['NR', 'LTE', 'UMTS', 'GSM', 'CDMA'];

export const AreaLeftPanel = memo(function AreaLeftPanel(props: LeftProps) {
  const { t, fmt, length, area } = useAreaFormat();
  const opName = useOperatorName();
  const { ds, summary, units } = props;
  const stats = summary?.stats;
  const perUnitArea = summary ? (units === 'km' ? summary.areaKm2 : summary.areaKm2 / KM2_PER_MI2) : 0;

  return (
    <>
      <PanelSection title={t('area.title')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">{t('area.summary')}</div>
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('area.presets')}</div>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <Button
              key={p.key}
              size="small"
              type={props.preset === p.key ? 'primary' : 'default'}
              onClick={() => props.onPreset(p.key)}
            >
              {t(`area.preset.${p.key}`)}
            </Button>
          ))}
        </div>
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('area.draw')}</div>
        {/* 五个工具平分宽度会把「多边形」截成「多…」：按字数排，放不下就折到第二行 */}
        <Segmented
          className="map-wb-seg-wrap mt-1"
          size="small"
          value={props.tool}
          onChange={(v) => props.onTool(v as AreaTool)}
          options={(['pan', 'circle', 'box', 'polygon', 'measure'] as const).map((k) => ({
            value: k,
            label: t(`area.tool.${k}`),
          }))}
        />
        <div className="mt-2 flex items-center gap-2">
          <span className="text-xs text-[var(--ant-color-text-tertiary)]">{t('area.units')}</span>
          <Segmented
            size="small"
            value={units}
            onChange={(v) => props.onUnits(v as Units)}
            options={[
              { value: 'km', label: t('area.units.km') },
              { value: 'mi', label: t('area.units.mi') },
            ]}
          />
        </div>
      </PanelSection>

      {(props.tool === 'measure' || props.measureKm !== undefined) && (
        <PanelSection
          title={t('area.measure')}
          extra={
            props.measureKm !== undefined ? (
              <Button size="small" type="text" onClick={props.onClearMeasure}>
                {t('area.clear')}
              </Button>
            ) : undefined
          }
        >
          {props.measureKm === undefined ? (
            <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('area.measure.hint')}</div>
          ) : (
            <div className="drive-kpis">
              <div>
                <b>{length(props.measureKm, units)}</b>
                <span>{t('area.measure.total')}</span>
              </div>
              <div>
                <b>{fmt(props.measureSegments)}</b>
                <span>{t('area.measure.segments')}</span>
              </div>
            </div>
          )}
        </PanelSection>
      )}

      {summary && stats ? (
        <>
          <PanelSection
            title={t('area.inside')}
            extra={
              <Button size="small" type="text" onClick={props.onClear}>
                {t('area.clear')}
              </Button>
            }
          >
            <div className="drive-kpis">
              <div>
                <b>{area(summary.areaKm2, units)}</b>
                <span>{t('area.kpi.area')}</span>
              </div>
              <div>
                <b>{fmt(stats.total)}</b>
                <span>{t('area.kpi.cells')}</span>
              </div>
              <div>
                <b>{fmt(summary.nodes.length)}</b>
                <span>{t('area.kpi.nodes')}</span>
              </div>
              <div>
                <b>{fmt(perUnitArea ? stats.total / perUnitArea : 0, 1)}</b>
                <span>{t(units === 'km' ? 'area.kpi.densityKm' : 'area.kpi.densityMi')}</span>
              </div>
              <div>
                <b>{fmt(stats.total ? (stats.byRadio.NR / stats.total) * 100 : 0, 1)}%</b>
                <span>{t('area.kpi.nr')}</span>
              </div>
              <div>
                <b>{fmt(summary.tacs)}</b>
                <span>{t('area.kpi.tacs')}</span>
              </div>
            </div>
            <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">
              {t('area.recent', {
                pct: fmt(stats.total ? ((stats.total - stats.stale) / stats.total) * 100 : 0),
              })}
            </div>
          </PanelSection>

          <PanelSection title={t('area.byOperator')}>
            <div className="drive-bar" aria-hidden>
              {ds.operators.map((key) =>
                stats.byOperator[key] > 0 ? (
                  <span key={key} style={{ flex: stats.byOperator[key], background: OPERATOR_COLOR[key] }} />
                ) : null,
              )}
            </div>
            <ul className="m-0 mt-2 list-none p-0 text-[13px]">
              {ds.operators
                .filter((key) => stats.byOperator[key] > 0)
                .map((key) => (
                  <li key={key} className="flex items-center gap-2 py-0.5">
                    <span className="map-wb-swatch" style={{ background: OPERATOR_COLOR[key] }} />
                    <span className="truncate">{opName(key)}</span>
                    <span className="map-wb-count">
                      {t('area.opRow', { cells: fmt(stats.byOperator[key]), nodes: fmt(summary.nodesByOperator[key]) })}
                    </span>
                  </li>
                ))}
            </ul>
          </PanelSection>

          <PanelSection title={t('area.byRadio')}>
            <div className="drive-bar" aria-hidden>
              {RADIOS.map((r) =>
                stats.byRadio[r] > 0 ? (
                  <span key={r} style={{ flex: stats.byRadio[r], background: RADIO_COLOR[r] }} />
                ) : null,
              )}
            </div>
            <ul className="m-0 mt-2 list-none p-0 text-[13px]">
              {RADIOS.filter((r) => stats.byRadio[r] > 0).map((r) => (
                <li key={r} className="flex items-center gap-2 py-0.5">
                  <span className="map-wb-swatch" style={{ background: RADIO_COLOR[r] }} />
                  <span>{radioName(r)}</span>
                  <span className="map-wb-count">
                    {fmt(stats.byRadio[r])}
                    <span className="ml-2 inline-block w-10 text-right">
                      {fmt((stats.byRadio[r] / stats.total) * 100)}%
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </PanelSection>

          {summary.nodes.length > 0 && (
            <PanelSection title={t('area.topNodes')}>
              <ol className="m-0 list-none p-0" onMouseLeave={() => props.onHoverNode(undefined)}>
                {summary.nodes.slice(0, TOP_NODES).map((node, k) => (
                  <li key={node.key}>
                    <button
                      type="button"
                      className="sit-row"
                      aria-current={props.selectedNode === k}
                      onClick={() => props.onNode(k)}
                      onMouseEnter={() => props.onHoverNode(k)}
                    >
                      <span className="map-wb-swatch" style={{ background: OPERATOR_COLOR[ds.operators[node.op]] }} />
                      <span className="min-w-0 flex-1 truncate text-[13px]">
                        {opName(ds.operators[node.op])}
                        <span className="ml-1.5 font-mono text-xs text-[var(--ant-color-text-tertiary)]">
                          {node.nr ? 'gNB' : 'eNB'} {node.node}
                        </span>
                      </span>
                      <span className="map-wb-count text-[13px]">
                        {t('area.nodeCells', { n: fmt(node.cells.length) })}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('area.nodeNote')}</div>
            </PanelSection>
          )}
        </>
      ) : (
        <PanelSection title={t('area.inside')}>
          <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('area.empty')}</div>
        </PanelSection>
      )}
    </>
  );
});
