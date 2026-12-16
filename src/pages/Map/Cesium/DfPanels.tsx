/**
 * 测向页的面板：左栏是测向站、测量精度和此刻全港的核验结果（哪些船的位置对不上）；
 * 右栏是选中那艘船的核验明细——各站测得的方位、与自报位置的偏差、交会点离自报位置多远，
 * 还有一个「演练」开关：把这艘船的自报位置挪开 2 公里，看测向能不能识破。
 */
import { Button, Segmented, Switch, Tag } from 'antd';
import { memo } from 'react';
import { CATEGORY_COLOR, vesselLabel, type AisDataset } from '../Shared/aisData';
import { angleDiff, DF_STATIONS, horizonKm, type DfReading } from '../Shared/dfModel';
import { PanelSection } from '../Shared/MapWorkbench';
import { useAreaFormat } from './AreaPanels';
import { STATION_COLORS } from './DfLayer';

export const SIGMAS = [1, 1.5, 3];
export const DRILL_OFFSET_KM: [number, number] = [2, 0];

export interface DfLive {
  present: number;
  fixed: number;
  /** 位置对不上的船：下标和偏差（米），偏差大的在前 */
  flagged: { index: number; offsetM: number }[];
  /** 每个站此刻看得到几艘船 */
  inView: number[];
  medianOffsetM: number;
}

interface LeftProps {
  ds: AisDataset;
  sigma: number;
  onSigma: (sigma: number) => void;
  live: DfLive;
  selected?: number;
  onSelect: (index: number) => void;
  onHover: (index: number | undefined) => void;
}

export const DfLeftPanel = memo(function DfLeftPanel({ ds, sigma, onSigma, live, ...props }: LeftProps) {
  const { t, fmt } = useAreaFormat();
  const consistent = live.fixed ? ((live.fixed - live.flagged.length) / live.fixed) * 100 : 0;
  return (
    <>
      <PanelSection title={t('df.title')}>
        <div className="text-xs leading-5 text-[var(--ant-color-text-secondary)]">{t('df.intro')}</div>
        <div className="mt-3 text-xs text-[var(--ant-color-text-tertiary)]">{t('df.sigma')}</div>
        <Segmented
          className="mt-1"
          block
          size="small"
          value={sigma}
          onChange={(v) => onSigma(Number(v))}
          options={SIGMAS.map((s) => ({ value: s, label: `σ ${s}°` }))}
        />
      </PanelSection>

      <PanelSection title={t('df.stations')}>
        <ul className="m-0 list-none p-0 text-[13px]">
          {DF_STATIONS.map((st, k) => (
            // 站名和参数分两行：左栏只有 272px，放一行时站名会被截成一个字
            <li key={st.key} className="flex items-start gap-2 py-1">
              <span className="map-wb-swatch mt-1.5" style={{ background: STATION_COLORS[k] }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{t(`df.station.${st.key}`)}</span>
                <span className="map-wb-count block">
                  {t('df.stationRow', { h: st.heightM, km: fmt(horizonKm(st.heightM)), n: live.inView[k] ?? 0 })}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('df.stationsNote')}</div>
      </PanelSection>

      <PanelSection title={t('df.now')}>
        <div className="drive-kpis">
          <div>
            <b>{fmt(live.present)}</b>
            <span>{t('df.kpi.present')}</span>
          </div>
          <div>
            <b>{fmt(live.fixed)}</b>
            <span>{t('df.kpi.fixed')}</span>
          </div>
          <div>
            <b>{fmt(consistent)}%</b>
            <span>{t('df.kpi.consistent')}</span>
          </div>
          <div>
            <b>{t('df.m', { m: fmt(live.medianOffsetM) })}</b>
            <span>{t('df.kpi.median')}</span>
          </div>
        </div>
      </PanelSection>

      <PanelSection title={t('df.flagged', { n: live.flagged.length })}>
        {live.flagged.length === 0 ? (
          <div className="text-[13px] text-[var(--ant-color-text-secondary)]">{t('df.flaggedNone')}</div>
        ) : (
          <ol className="m-0 list-none p-0" onMouseLeave={() => props.onHover(undefined)}>
            {live.flagged.slice(0, 12).map(({ index, offsetM }) => {
              const v = ds.vessels[index];
              return (
                <li key={v.mmsi}>
                  <button
                    type="button"
                    className="sit-row"
                    aria-current={props.selected === index}
                    onClick={() => props.onSelect(index)}
                    onMouseEnter={() => props.onHover(index)}
                  >
                    <span className="map-wb-swatch" style={{ background: CATEGORY_COLOR[v.category] }} />
                    <span className="min-w-0 flex-1 truncate text-[13px]">{vesselLabel(v)}</span>
                    <span className="map-wb-count text-[13px]">{t('df.m', { m: fmt(offsetM) })}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('df.flaggedNote')}</div>
      </PanelSection>
    </>
  );
});

interface RightProps {
  ds: AisDataset;
  index: number;
  reading?: DfReading;
  drill: boolean;
  onDrill: (on: boolean) => void;
  onLocate: () => void;
  onClose: () => void;
}

export const DfVesselPanel = memo(function DfVesselPanel({ ds, index, reading, drill, ...props }: RightProps) {
  const { t, fmt } = useAreaFormat();
  const v = ds.vessels[index];
  const fix = reading?.fix;
  const status = !reading ? 'absent' : !fix ? 'nofix' : fix.mismatch ? 'mismatch' : 'ok';
  const color = { absent: 'default', nofix: 'default', mismatch: 'error', ok: 'success' }[status];

  return (
    <>
      <PanelSection
        title={vesselLabel(v)}
        extra={
          <Button size="small" type="text" onClick={props.onClose}>
            {t('coverage.close')}
          </Button>
        }
      >
        <div className="flex items-center gap-2 text-xs text-[var(--ant-color-text-secondary)]">
          <span className="map-wb-swatch" style={{ background: CATEGORY_COLOR[v.category] }} />
          {t(`sit.cat.${v.category}`)} · MMSI {v.mmsi}
          {v.length ? ` · ${v.length} m` : ''}
        </div>
        <div className="mt-2 flex items-center gap-2">
          <Tag color={color} className="m-0">
            {t(`df.status.${status}`)}
          </Tag>
          <Button size="small" onClick={props.onLocate}>
            {t('df.locate')}
          </Button>
        </div>
        {fix && (
          <div className="drive-kpis mt-3">
            <div>
              <b>{t('df.m', { m: fmt(fix.offsetM) })}</b>
              <span>{t('df.kpi.offset')}</span>
            </div>
            <div>
              <b>
                {fmt(fix.semiMajorM)} × {fmt(fix.semiMinorM)}
              </b>
              <span>{t('df.kpi.ellipse')}</span>
            </div>
          </div>
        )}
        {reading && !fix && (
          <div className="mt-2 text-[13px] text-[var(--ant-color-text-secondary)]">
            {t(reading.bearings.length < 2 ? 'df.nofix.stations' : 'df.nofix.geometry')}
          </div>
        )}
      </PanelSection>

      {reading && reading.bearings.length > 0 && (
        <PanelSection title={t('df.bearings')}>
          <table className="w-full text-[13px]">
            <thead className="text-xs text-[var(--ant-color-text-tertiary)]">
              <tr>
                <th className="py-1 text-left font-normal">{t('df.col.station')}</th>
                <th className="py-1 text-right font-normal">{t('df.col.range')}</th>
                <th className="py-1 text-right font-normal">{t('df.col.bearing')}</th>
                <th className="py-1 text-right font-normal">{t('df.col.residual')}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {reading.bearings.map((b) => (
                <tr key={b.station}>
                  <td className="py-1">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="map-wb-swatch" style={{ background: STATION_COLORS[b.station] }} />
                      {t(`df.station.${DF_STATIONS[b.station].key}`)}
                    </span>
                  </td>
                  <td className="py-1 text-right">{fmt(b.rangeKm, 1)} km</td>
                  <td className="py-1 text-right">{fmt(b.measured, 1)}°</td>
                  <td className="py-1 text-right">{fmt(angleDiff(b.measured, b.reported), 1)}°</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('df.bearingsNote')}</div>
        </PanelSection>
      )}

      <PanelSection title={t('df.drill')}>
        <div className="flex items-center justify-between gap-3 text-[13px]">
          <span>{t('df.drillLabel', { km: DRILL_OFFSET_KM[0] })}</span>
          <Switch size="small" checked={drill} onChange={props.onDrill} />
        </div>
        <div className="mt-2 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">{t('df.drillNote')}</div>
      </PanelSection>
    </>
  );
});
