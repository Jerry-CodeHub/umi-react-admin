import type { LogAction } from '@/services/types';
import { Link } from '@umijs/max';

/**
 * 日志对象是告警 / 工单编号时直接给链接（走查 M：工作台动态里能点，日志里却只能复制再去搜）。
 * 只在告警类、工单类操作上认编号：用户显示名可能恰好写成 WO-xxx，那是用户事件，照原样显示。
 */
const ALARM_ID = /^ALM-[\w-]+$/;
const TICKET_ID = /^WO-[\w-]+$/;
export default function LogTarget({ target, action, empty }: { target?: string; action: LogAction; empty: string }) {
  if (!target) return <>{empty}</>;
  if (action.startsWith('alarm') && ALARM_ID.test(target)) {
    return <Link to={`/ops/alarms?keyword=${encodeURIComponent(target)}`}>{target}</Link>;
  }
  if (action.startsWith('ticket') && TICKET_ID.test(target)) {
    return <Link to={`/ops/tickets?focus=${encodeURIComponent(target)}`}>{target}</Link>;
  }
  return <>{target}</>;
}
