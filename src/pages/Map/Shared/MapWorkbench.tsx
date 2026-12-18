/**
 * 地图工作台骨架（Grafana Geomap / kepler.gl / Felt 的布局）：地图铺满整块内容区，
 * 图层与筛选是浮在地图左上的卡片（可收起），右侧详情面板可收起，底部是与地图联动的属性表（T 键开关）。
 * 各页只往插槽里放内容，所有地图页长得像同一个产品。
 */
import { LeftOutlined, MenuFoldOutlined, MenuUnfoldOutlined, RightOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { useEffect, useState, type ReactNode } from 'react';
import './workbench.css';

export const isTypingTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

interface MapWorkbenchProps {
  left: ReactNode;
  /** 有内容时右侧面板展开 */
  right?: ReactNode;
  table?: ReactNode;
  tableOpen?: boolean;
  onToggleTable?: () => void;
  children: ReactNode;
  className?: string;
}

export function MapWorkbench({ left, right, table, tableOpen, onToggleTable, children, className }: MapWorkbenchProps) {
  const intl = useIntl();
  // 图层卡片浮在地图左上，左上角按钮开关；窄屏（≤960px）默认收起，免得一进页就盖住半张地图
  const [leftOpen, setLeftOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 960);
  const [rightOpen, setRightOpen] = useState(true);
  useEffect(() => {
    if (!onToggleTable) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key.toLowerCase() === 't') {
        event.preventDefault();
        onToggleTable();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onToggleTable]);

  const cls = ['map-wb', leftOpen ? 'map-wb-left-open' : 'map-wb-left-closed'];
  if (right && !rightOpen) cls.push('map-wb-right-closed');
  if (className) cls.push(className);
  const leftLabel = intl.formatMessage({ id: 'map.wb.toggleLeft' });
  const rightLabel = intl.formatMessage({ id: rightOpen ? 'map.wb.hideRight' : 'map.wb.showRight' });

  return (
    <div className={cls.join(' ')}>
      <div className="map-wb-main">
        <div className="map-wb-map">
          {children}
          <aside className="map-wb-left">{left}</aside>
          <button
            type="button"
            className="map-wb-left-toggle"
            aria-expanded={leftOpen}
            aria-label={leftLabel}
            title={leftLabel}
            onClick={() => setLeftOpen((open) => !open)}
          >
            {leftOpen ? <MenuFoldOutlined /> : <MenuUnfoldOutlined />}
          </button>
          {right ? (
            <button
              type="button"
              className="map-wb-right-toggle"
              aria-expanded={rightOpen}
              aria-label={rightLabel}
              title={rightLabel}
              onClick={() => setRightOpen((open) => !open)}
            >
              {rightOpen ? <RightOutlined /> : <LeftOutlined />}
            </button>
          ) : null}
        </div>
        {table && tableOpen ? <section className="map-wb-table">{table}</section> : null}
      </div>
      {right && rightOpen ? <aside className="map-wb-right">{right}</aside> : null}
    </div>
  );
}

/** 左侧面板里的一节：小标题 + 内容 */
export function PanelSection({ title, extra, children }: { title: ReactNode; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="map-wb-section">
      <div className="map-wb-section-title">
        <span>{title}</span>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** 右下角数据来源角标：数据从哪来、什么许可、什么时候的快照，一眼可查 */
export function DataBadge({ children }: { children: ReactNode }) {
  return <div className="map-wb-badge">{children}</div>;
}
