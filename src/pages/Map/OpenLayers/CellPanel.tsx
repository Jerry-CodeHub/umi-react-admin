/** 右栏：选中小区的详情 + 同址小区（Google 地图的地点卡片：先说是什么，再给关键事实，最后是相关地点） */
import { AimOutlined, CloseOutlined, LinkOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button, Tooltip } from 'antd';
import {
  OPERATOR_COLOR,
  RADIO_COLOR,
  cellParts,
  coSited,
  dayToIso,
  isStale,
  operatorOf,
  plmnOf,
  radioOf,
  type CellDataset,
} from '../Shared/cellData';
import { radioName, useOperatorName } from './FilterPanel';

interface CellPanelProps {
  ds: CellDataset;
  index: number;
  onSelect: (index: number) => void;
  onHover: (index: number | undefined) => void;
  onFly: () => void;
  onCopyLink: () => void;
  onClose: () => void;
}

export function CellPanel({ ds, index, onSelect, onHover, onFly, onCopyLink, onClose }: CellPanelProps) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const opName = useOperatorName();
  const fmt = (n: number) => n.toLocaleString(intl.locale);
  const op = operatorOf(ds, index);
  const radio = radioOf(ds, index);
  const parts = cellParts(ds, index);
  const age = ds.snapshotDay - ds.updated[index];
  const siblings = coSited(ds, index);
  const nodeLabel = radio === 'UMTS' ? 'RNC' : 'eNB';
  const localLabel = radio === 'UMTS' ? t('wb.cell.cid') : t('wb.cell.sector');

  return (
    <div className="flex flex-col">
      <div className="h-1" style={{ background: OPERATOR_COLOR[op] }} />
      <div className="flex items-start gap-2 px-4 pt-3 pb-2">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[var(--ant-color-text-secondary)]">
            {opName(op)} · {radioName(radio)}
          </div>
          <div className="mt-0.5 text-lg leading-7 font-semibold tabular-nums">
            {parts.node !== undefined
              ? `${nodeLabel} ${parts.node} · ${localLabel} ${parts.local}`
              : t('wb.cell.id', { id: ds.cell[index] })}
          </div>
          <div
            className={`mt-1 text-xs ${isStale(ds, index) ? 'text-[var(--ant-color-warning-text)]' : 'text-[var(--ant-color-success-text)]'}`}
          >
            {age === 0 ? t('wb.cell.seenToday') : t('wb.cell.seenAgo', { days: age })}
          </div>
        </div>
        <Button type="text" size="small" icon={<CloseOutlined />} aria-label={t('common.close')} onClick={onClose} />
      </div>
      <div className="flex gap-2 px-4 pb-3">
        <Button size="small" icon={<AimOutlined />} onClick={onFly}>
          {t('wb.cell.fly')}
        </Button>
        <Button size="small" icon={<LinkOutlined />} onClick={onCopyLink}>
          {t('map.share.copy')}
        </Button>
      </div>
      <dl className="map-wb-kv border-t border-[var(--ant-color-split)] px-4 py-3">
        <dt>PLMN</dt>
        <dd>{plmnOf(ds, index)}</dd>
        <dt>{radio === 'LTE' || radio === 'NR' ? 'TAC' : 'LAC'}</dt>
        <dd>{ds.area[index]}</dd>
        <dt>{radio === 'NR' ? 'NCI' : radio === 'LTE' ? 'ECI' : 'CID'}</dt>
        <dd>{ds.cell[index]}</dd>
        <dt>{t('wb.cell.position')}</dt>
        <dd>
          {ds.lat[index].toFixed(5)}, {ds.lon[index].toFixed(5)}
        </dd>
        <dt>
          <Tooltip title={t('wb.cell.rangeHint')}>
            <span className="cursor-help border-b border-dotted">{t('wb.cell.range')}</span>
          </Tooltip>
        </dt>
        <dd>{t('wb.cell.rangeValue', { km: (ds.range[index] / 1000).toFixed(ds.range[index] < 10_000 ? 1 : 0) })}</dd>
        <dt>{t('wb.cell.samples')}</dt>
        <dd>{fmt(ds.samples[index])}</dd>
        <dt>{t('wb.cell.updated')}</dt>
        <dd>{dayToIso(ds.updated[index])}</dd>
      </dl>
      <div className="border-t border-[var(--ant-color-split)] px-4 py-3">
        <div className="mb-1.5 text-xs font-semibold text-[var(--ant-color-text-secondary)]">
          {t('wb.cell.cosited', { count: siblings.length })}
        </div>
        <ul className="m-0 flex list-none flex-col p-0">
          {siblings.map((j) => {
            const p = cellParts(ds, j);
            const r = radioOf(ds, j);
            return (
              <li key={j}>
                <button
                  type="button"
                  className="map-wb-row"
                  aria-current={j === index}
                  onClick={() => onSelect(j)}
                  onMouseEnter={() => onHover(j)}
                  onMouseLeave={() => onHover(undefined)}
                >
                  <span className="map-wb-swatch" style={{ background: RADIO_COLOR[r] }} />
                  <span className={j === index ? 'font-semibold' : undefined}>
                    {r} · {opName(operatorOf(ds, j))}
                  </span>
                  <span className="map-wb-count">{p.local !== undefined ? `${p.node}/${p.local}` : ds.cell[j]}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
