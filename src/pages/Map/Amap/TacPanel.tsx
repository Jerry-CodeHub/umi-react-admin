/** 右栏：一个跟踪区的详情——是谁的、多大、多少小区、各制式占比、最近测到时间 */
import { CloseOutlined, ExportOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button } from 'antd';
import { radioName, useOperatorName } from '../OpenLayers/FilterPanel';
import { OPERATOR_COLOR, RADIO_COLOR, dayToIso, type CellDataset } from '../Shared/cellData';
import type { TrackingArea } from '../Shared/tacData';

interface TacPanelProps {
  ds: CellDataset;
  tac: TrackingArea;
  onClose: () => void;
  onOpenWorkbench: () => void;
}

export function TacPanel({ ds, tac, onClose, onOpenWorkbench }: TacPanelProps) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const opName = useOperatorName();
  const fmt = (n: number) => n.toLocaleString(intl.locale);
  const total = tac.cells.length;
  const age = ds.snapshotDay - tac.lastSeen;
  const sites = new Set(tac.cells.map((i) => ds.site[i])).size;

  return (
    <div className="flex flex-col">
      <div className="h-1" style={{ background: OPERATOR_COLOR[tac.operator] }} />
      <div className="flex items-start gap-2 px-4 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[var(--ant-color-text-secondary)]">
            {opName(tac.operator)} · PLMN {tac.plmn}
          </div>
          <div className="mt-0.5 text-lg leading-7 font-semibold tabular-nums">TAC {tac.area}</div>
          <div className="mt-1 text-xs text-[var(--ant-color-text-secondary)]">
            {age === 0 ? t('wb.cell.seenToday') : t('tac.panel.lastSeen', { days: age, date: dayToIso(tac.lastSeen) })}
          </div>
        </div>
        <Button type="text" size="small" icon={<CloseOutlined />} aria-label={t('common.close')} onClick={onClose} />
      </div>
      <div className="grid grid-cols-3 gap-px border-y border-[var(--ant-color-split)] bg-[var(--ant-color-split)]">
        {[
          [t('tac.panel.cells'), fmt(total)],
          [t('tac.panel.sites'), fmt(sites)],
          [t('tac.panel.area'), `${fmt(Math.round(tac.areaKm2))} km²`],
        ].map(([label, value]) => (
          <div key={label} className="bg-[var(--ant-color-bg-container)] px-3 py-2">
            <div className="text-xs text-[var(--ant-color-text-secondary)]">{label}</div>
            <div className="text-base font-semibold tabular-nums">{value}</div>
          </div>
        ))}
      </div>
      <div className="px-4 py-3">
        <div className="mb-2 text-xs font-semibold text-[var(--ant-color-text-secondary)]">{t('tac.panel.radios')}</div>
        {(['NR', 'LTE', 'UMTS', 'GSM', 'CDMA'] as const)
          .filter((r) => tac.byRadio[r] > 0)
          .map((r) => {
            const pct = (tac.byRadio[r] / total) * 100;
            return (
              <div key={r} className="mb-2">
                <div className="flex justify-between text-sm">
                  <span>{radioName(r)}</span>
                  <span className="tabular-nums text-[var(--ant-color-text-secondary)]">
                    {fmt(tac.byRadio[r])} · {pct.toFixed(0)}%
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--ant-color-fill-secondary)]">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: RADIO_COLOR[r] }} />
                </div>
              </div>
            );
          })}
        <div className="mt-3 text-xs leading-5 text-[var(--ant-color-text-tertiary)]">
          {t('tac.panel.staleNote', { stale: fmt(tac.stale), total: fmt(total) })}
        </div>
      </div>
      <div className="px-4 pb-4">
        <Button block icon={<ExportOutlined />} onClick={onOpenWorkbench}>
          {t('tac.panel.openWorkbench')}
        </Button>
      </div>
    </div>
  );
}
