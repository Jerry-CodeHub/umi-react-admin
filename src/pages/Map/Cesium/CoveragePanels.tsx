/**
 * 覆盖预测页的面板：左栏选运营商、制式和着色方式，看整片盆地的指标；右栏是点中那一点的读数——
 * 最强信号、它落在哪一档、谁在服务、离多远、有几个站在抢（重叠），以及这一点是不是数据缺口。
 */
import { Alert, Button, Segmented } from 'antd';
import { memo } from 'react';
import { OPERATOR_NAME } from '../OpenLayers/FilterPanel';
import { OPERATOR_COLOR } from '../Shared/cellData';
import { OVERLAP_DB, type CoverageRadio, type CoverageResult, type PointReading } from '../Shared/coverageModel';
import { CARRIER_MHZ, GAP_KM, RSRP_BINS, rsrpBin } from '../Shared/driveData';
import { PanelSection } from '../Shared/MapWorkbench';
import { useAreaFormat } from './AreaPanels';
import { OVERLAP_COLORS, RANK_COLORS, type CoverageMode } from './CoverageLayer';
import { DRIVE_OPERATORS, type DriveOperator } from './DrivePanels';

const BIN_KEYS = ['excellent', 'good', 'fair', 'poor', 'bad'] as const;
const OVERLAP_KEYS = ['none', 'one', 'two', 'three', 'more'] as const;

export const nodeLabel = (radio: CoverageRadio, node: number) => `${radio === 'NR' ? 'gNB' : 'eNB'} ${node}`;

interface LeftProps {
  operator: DriveOperator;
  onOperator: (op: DriveOperator) => void;
  radio: CoverageRadio;
  onRadio: (radio: CoverageRadio) => void;
  mode: CoverageMode;
  onMode: (mode: CoverageMode) => void;
  result?: CoverageResult;
  overlapShares?: number[];
  busy: boolean;
}

export const CoverageLeftPanel = memo(function CoverageLeftPanel(props: LeftProps) {
  const { t, fmt } = useAreaFormat();
  const r = props.result;
  const coveredKm2 = r ? r.grid.cols * r.grid.rows * r.cellKm2 * (1 - r.gapShare) : 0;
  const usable = r ? r.binShare[0] + r.binShare[1] + r.binShare[2] : 0;

  return (
    <>
      <PanelSection title={t('coverage.title')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">{t('coverage.intro')}</div>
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
          onChange={(v) => props.onRadio(v as CoverageRadio)}
          options={[
            { value: 'LTE', label: t('drive.radio.lte', { mhz: CARRIER_MHZ.LTE }) },
            { value: 'NR', label: t('drive.radio.nr', { mhz: CARRIER_MHZ.NR }) },
          ]}
        />
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('coverage.mode')}</div>
        <Segmented
          className="mt-1"
          block
          size="small"
          value={props.mode}
          onChange={(v) => props.onMode(v as CoverageMode)}
          options={[
            { value: 'rsrp', label: t('coverage.mode.rsrp') },
            { value: 'server', label: t('coverage.mode.server') },
            { value: 'overlap', label: t('coverage.mode.overlap') },
          ]}
        />
      </PanelSection>

      <PanelSection title={t('coverage.kpi')}>
        {!r || props.busy ? (
          <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('coverage.computing')}</div>
        ) : r.sites.length === 0 ? (
          <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('coverage.noSites')}</div>
        ) : (
          <>
            <div className="drive-kpis">
              <div>
                <b>{fmt(r.sites.length)}</b>
                <span>{t('coverage.kpi.sites')}</span>
              </div>
              <div>
                <b>{fmt(usable * 100)}%</b>
                <span>{t('coverage.kpi.usable')}</span>
              </div>
              <div>
                <b>{t('coverage.dbm', { v: fmt(r.meanRsrp, 1) })}</b>
                <span>{t('coverage.kpi.mean')}</span>
              </div>
              <div>
                <b>{fmt(r.overlapShare * 100)}%</b>
                <span>{t('coverage.kpi.overlap', { db: OVERLAP_DB })}</span>
              </div>
            </div>
            <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">
              {t('coverage.area', { km2: fmt(coveredKm2), gap: fmt(r.gapShare * 100) })}
            </div>
          </>
        )}
      </PanelSection>

      {r && !props.busy && r.sites.length > 0 && (
        <PanelSection title={t('coverage.legend')}>
          {props.mode === 'rsrp' && (
            <>
              <div className="drive-bar" aria-hidden>
                {RSRP_BINS.map((b, i) =>
                  r.binShare[i] > 0 ? (
                    <span key={b.color} style={{ flex: r.binShare[i], background: b.color }} />
                  ) : null,
                )}
              </div>
              <ul className="m-0 mt-2 list-none p-0 text-[13px]">
                {RSRP_BINS.map((b, i) => (
                  <li key={b.color} className="flex items-center gap-2 py-0.5">
                    <span className="map-wb-swatch" style={{ background: b.color }} />
                    <span className="truncate">{t(`drive.bin.${BIN_KEYS[i]}`)}</span>
                    <span className="map-wb-count">{fmt(r.binShare[i] * 100)}%</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {props.mode === 'server' && (
            <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">{t('coverage.serverNote')}</div>
          )}
          {props.mode === 'overlap' && props.overlapShares && (
            <ul className="m-0 list-none p-0 text-[13px]">
              {OVERLAP_COLORS.map((color, k) => (
                <li key={color} className="flex items-center gap-2 py-0.5">
                  <span className="map-wb-swatch" style={{ background: color }} />
                  <span className="truncate">{t(`coverage.overlap.${OVERLAP_KEYS[k]}`)}</span>
                  <span className="map-wb-count">{fmt((props.overlapShares?.[k] ?? 0) * 100)}%</span>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 flex items-center gap-2 text-[13px]">
            <span className="map-wb-swatch drive-bar-gap" />
            <span className="truncate">{t('coverage.gap', { km: GAP_KM })}</span>
          </div>
        </PanelSection>
      )}

      <PanelSection title={t('coverage.method')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('coverage.methodNote')}</div>
      </PanelSection>
    </>
  );
});

interface RightProps {
  result: CoverageResult;
  reading: PointReading;
  onClose: () => void;
}

export const CoverageReadout = memo(function CoverageReadout({ result, reading, onClose }: RightProps) {
  const { t, fmt } = useAreaFormat();
  const bin = Number.isFinite(reading.best) ? rsrpBin(reading.best) : RSRP_BINS.length - 1;

  return (
    <>
      <PanelSection
        title={t('coverage.point')}
        extra={
          <Button size="small" type="text" onClick={onClose}>
            {t('coverage.close')}
          </Button>
        }
      >
        <div className="font-mono text-xs text-[var(--ant-color-text-tertiary)]">
          {reading.lat.toFixed(5)}, {reading.lon.toFixed(5)}
        </div>
        {reading.gap && (
          <Alert className="mt-2" type="warning" showIcon title={t('coverage.pointGap', { km: GAP_KM })} />
        )}
        {reading.servers.length === 0 ? (
          <div className="mt-2 text-[13px] text-[var(--ant-color-text-secondary)]">{t('coverage.pointNone')}</div>
        ) : (
          <div className="drive-kpis mt-2">
            <div>
              <b style={{ color: RSRP_BINS[bin].color }}>{t('coverage.dbm', { v: fmt(reading.best, 1) })}</b>
              <span>{t(`drive.bin.${BIN_KEYS[bin]}`)}</span>
            </div>
            <div>
              <b>{fmt(reading.overlap)}</b>
              <span>{t('coverage.pointOverlap', { db: OVERLAP_DB })}</span>
            </div>
          </div>
        )}
      </PanelSection>
      {reading.servers.length > 0 && (
        <PanelSection title={t('coverage.servers')}>
          <ol className="m-0 list-none p-0">
            {reading.servers.map((s, k) => {
              const site = result.sites[s.site];
              return (
                <li key={s.site} className="flex items-center gap-2 py-1 text-[13px]">
                  <span className="map-wb-swatch" style={{ background: RANK_COLORS[k] }} />
                  <span className="min-w-0 flex-1 truncate">
                    {k === 0 ? t('coverage.serving') : t('coverage.neighbour', { n: k })}
                    <span className="ml-1.5 font-mono text-xs text-[var(--ant-color-text-tertiary)]">
                      {nodeLabel(result.radio, site.node)}
                    </span>
                  </span>
                  <span className="map-wb-count">
                    {t('coverage.serverRow', { dbm: fmt(s.rsrp, 1), km: fmt(s.km, 2) })}
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">
            {t('coverage.serversNote', {
              cells: fmt(result.sites[reading.servers[0].site].cells),
            })}
          </div>
        </PanelSection>
      )}
    </>
  );
});
