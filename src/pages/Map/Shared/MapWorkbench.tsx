/**
 * 地图工作台骨架（Felt / Esri Map Viewer 的布局）：左侧图层与筛选、中间地图、右侧详情面板、
 * 底部与地图联动的属性表（T 键开关）。各页只往插槽里放内容，所有地图页长得像同一个产品。
 */
import { useEffect, type ReactNode } from 'react';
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

  return (
    <div className={`map-wb${className ? ` ${className}` : ''}`}>
      <aside className="map-wb-left">{left}</aside>
      <div className="map-wb-main">
        <div className="map-wb-map">{children}</div>
        {table && tableOpen ? <section className="map-wb-table">{table}</section> : null}
      </div>
      {right ? <aside className="map-wb-right">{right}</aside> : null}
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
