// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@umijs/max', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

import LogTarget from './LogTarget';

/** 日志对象只在告警 / 工单类操作上变成链接，用户事件即使名字像编号也照原样显示 */
describe('LogTarget', () => {
  it('告警处置日志里的告警编号链到告警列表', () => {
    const html = renderToStaticMarkup(<LogTarget target="ALM-0012" action="alarmHandle" empty="-" />);
    expect(html).toBe('<a href="/ops/alarms?keyword=ALM-0012">ALM-0012</a>');
  });

  it('工单类日志里的工单编号链到工单页', () => {
    const html = renderToStaticMarkup(<LogTarget target="WO-0007" action="ticketClose" empty="-" />);
    expect(html).toBe('<a href="/ops/tickets?focus=WO-0007">WO-0007</a>');
  });

  it('用户事件里形如工单号的显示名不出链接', () => {
    expect(renderToStaticMarkup(<LogTarget target="WO-test" action="userUpdate" empty="-" />)).toBe('WO-test');
    expect(renderToStaticMarkup(<LogTarget target="ALM-x" action="userCreate" empty="-" />)).toBe('ALM-x');
  });

  it('没有对象时显示占位', () => {
    expect(renderToStaticMarkup(<LogTarget action="userCreate" empty="-" />)).toBe('-');
  });
});
