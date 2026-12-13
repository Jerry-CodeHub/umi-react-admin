import DemoPage from '@/components/DemoPage';
import SemanticTag from '@/components/SemanticTag';
import UserAvatar from '@/components/UserAvatar';
import { LOG_ACTION_KEYS } from '@/constants/enums';
import type { PresetColor } from '@/constants/semantic';
import { useEnums } from '@/hooks/useEnums';
import { useResponsiveTable } from '@/hooks/useResponsiveTable';
import { listLogs } from '@/services/system';
import type { LogAction, OperationLog } from '@/services/types';
import { formatDateTime, fromNow } from '@/utils/format';
import { ProTable, type ProColumns } from '@ant-design/pro-components';
import { Link, useIntl } from '@umijs/max';
import { Tooltip } from 'antd';

/** 操作类别着色：登录类中性、管理类蓝、处置类紫、导出绿（SemanticTag 负责浅色主题下的文字对比度） */
const ACTION_COLOR: Partial<Record<LogAction, PresetColor>> = {
  userCreate: 'blue',
  userUpdate: 'blue',
  userDisable: 'orange',
  userDelete: 'red',
  userRoleAssign: 'gold',
  roleUpdate: 'blue',
  roleReset: 'gold',
  alarmHandle: 'purple',
  ticketAssign: 'purple',
  ticketStart: 'purple',
  ticketReturn: 'orange',
  ticketClose: 'green',
  ticketAccept: 'green',
  ticketRework: 'orange',
  userImport: 'blue',
  reportExport: 'cyan',
  scheduleCreate: 'geekblue',
  scheduleUpdate: 'geekblue',
  scheduleDelete: 'orange',
  demoClock: 'magenta',
};

/**
 * 日志对象是告警 / 工单编号时直接给链接（走查 M：工作台动态里能点，日志里却只能复制再去搜）。
 * 只认完整的编号，其它对象（用户名、角色等）照原样显示。
 */
const ALARM_ID = /^ALM-[\w-]+$/;
const TICKET_ID = /^WO-[\w-]+$/;
function LogTarget({ target, empty }: { target?: string; empty: string }) {
  if (!target) return <>{empty}</>;
  if (ALARM_ID.test(target)) return <Link to={`/ops/alarms?keyword=${encodeURIComponent(target)}`}>{target}</Link>;
  if (TICKET_ID.test(target)) return <Link to={`/ops/tickets?focus=${encodeURIComponent(target)}`}>{target}</Link>;
  return <>{target}</>;
}

export default function Logs() {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const enums = useEnums();
  const table = useResponsiveTable();

  const columns: ProColumns<OperationLog>[] = [
    {
      title: t('users.keyword'),
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: t('logs.keywordPlaceholder') },
    },
    {
      title: t('logs.column.time'),
      dataIndex: 'createdAt',
      valueType: 'dateTimeRange',
      width: 170,
      search: { transform: ([from, to]: [string, string]) => ({ from, to }) },
      render: (_, log) => (
        <Tooltip title={fromNow(log.createdAt, intl.locale)}>
          {formatDateTime(log.createdAt, 'YYYY-MM-DD HH:mm:ss')}
        </Tooltip>
      ),
    },
    {
      title: t('logs.column.actor'),
      dataIndex: 'actorName',
      search: false,
      width: 160,
      render: (_, log) => <UserAvatar name={log.actorName} size={24} />,
    },
    {
      title: t('logs.column.action'),
      dataIndex: 'action',
      width: 140,
      valueEnum: enums.valueEnum('logAction', LOG_ACTION_KEYS),
      render: (_, log) => (
        <SemanticTag tone={ACTION_COLOR[log.action]}>{enums.label('logAction', log.action)}</SemanticTag>
      ),
    },
    {
      title: t('logs.column.target'),
      dataIndex: 'target',
      search: false,
      ellipsis: true,
      render: (_, log) => <LogTarget target={log.target} empty={t('common.none')} />,
    },
    {
      title: t('logs.column.result'),
      dataIndex: 'result',
      width: 100,
      valueEnum: enums.valueEnum('logResult', ['success', 'failure'] as const, (key) => ({
        status: key === 'success' ? 'Success' : 'Error',
      })),
    },
    { title: t('logs.column.ip'), dataIndex: 'ip', search: false, width: 140 },
    { title: t('logs.column.client'), dataIndex: 'userAgent', search: false, width: 170, responsive: ['xl'] },
  ];

  return (
    <DemoPage descriptionId="page.logs.desc" source="src/pages/System/Logs/index.tsx">
      <ProTable<OperationLog>
        rowKey="id"
        columns={columns}
        scroll={table.scroll}
        search={{ labelWidth: 'auto' }}
        pagination={{ defaultPageSize: 20, showSizeChanger: true }}
        request={async (params) => {
          const page = await listLogs(params);
          return { data: page.list, total: page.total, success: true };
        }}
      />
    </DemoPage>
  );
}
