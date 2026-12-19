import DemoPage from '@/components/DemoPage';
import MeasureRowSafeTitle from '@/components/MeasureRowSafeTitle';
import RelativeTime from '@/components/RelativeTime';
import SavedViews from '@/components/SavedViews';
import StatusTabs from '@/components/StatusTabs';
import UserAvatar from '@/components/UserAvatar';
import { DEPARTMENT_KEYS, USER_STATUS_KEYS } from '@/constants/enums';
import { canManageAccount, PROTECTED_USERNAMES, ROLE_KEYS } from '@/constants/permissions';
import { useEnums } from '@/hooks/useEnums';
import { useResponsiveTable } from '@/hooks/useResponsiveTable';
import { useUndoToast } from '@/hooks/useUndoToast';
import { useUrlFilters } from '@/hooks/useUrlFilters';
import type { User, UserBatchAction, UserCreateInput } from '@/services/types';
import { assignUserRole, batchUsers, createUser, deleteUser, listUsers, updateUser } from '@/services/users';
import { formatDateTime } from '@/utils/format';
import { ImportOutlined, LockOutlined, MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { ProTable, type ActionType, type ProColumns } from '@ant-design/pro-components';
import { history, useIntl, useLocation, useModel } from '@umijs/max';
import { App, Button, Dropdown, Grid, Popconfirm, Space, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import UserDrawer from './UserDrawer';
import UserForm from './UserForm';

export default function Users() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const enums = useEnums();
  const { message, modal } = App.useApp();
  const { initialState } = useModel('@@initialState');
  /**
   * admin / lead 账号只由管理员角色维护（canManageAccount，与演示后端同一个函数）：
   * 委派角色看到这些行时编辑 / 停用 / 启用 / 删除置灰、不能勾选进批量，避免走完确认框才被 403。
   */
  const manageable = (user: User) => canManageAccount(initialState, user);
  const actionRef = useRef<ActionType>(undefined);
  const [editing, setEditing] = useState<User | null | undefined>(undefined);
  const [viewing, setViewing] = useState<User>();
  const table = useResponsiveTable('users');
  const filters = useUrlFilters({ keys: ['keyword', 'department', 'role', 'status'] });
  // 手机上只留「用户 + 状态 + 操作」三列（审计 U02：其余字段靠详情抽屉看，操作不再要横滚去找）
  const { md } = Grid.useBreakpoint();

  // 命令面板「新建用户」带 ?new=1 进来：直接打开新建表单，并把参数从地址栏去掉（刷新不会再弹）
  const location = useLocation();
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('new') !== '1') return;
    setEditing(null);
    params.delete('new');
    const search = params.toString();
    history.replace({ pathname: location.pathname, search: search ? `?${search}` : '' });
  }, [location.search, location.pathname]);

  // 启用 / 停用 / 删除后计数要跟着变
  const [countsKey, setCountsKey] = useState(0);
  const reload = () => {
    actionRef.current?.reload();
    setCountsKey((value) => value + 1);
  };

  const showUndo = useUndoToast();
  const toggleStatus = async (user: User) => {
    const disabling = user.status === 'active';
    await updateUser(user.id, { status: disabling ? 'disabled' : 'active' });
    reload();
    if (!disabling) {
      message.success(t('common.saved'));
      return;
    }
    // 停用后给 10 秒撤销（与告警处置同一个提示，Ctrl/⌘+Z 也可以）：点错了不用再去找「启用」
    showUndo(t('users.disabledToast', { name: user.name }), async () => {
      await updateUser(user.id, { status: user.status });
      message.success(t('common.undone'));
      reload();
    });
  };

  // 批量启用/停用按钮直接挂 onClick（antd 丢弃返回的 promise）：失败必须就地 catch（modal.confirm
  // 的删除路径由 onOk 的加载契约兜底，无需处理）
  const runBatch = async (ids: string[], action: UserBatchAction, clear: () => void) => {
    try {
      const count = await batchUsers(ids, action);
      message.success(t('users.batchDone', { count }));
      clear();
      reload();
    } catch {
      // 错误提示由请求层统一弹出
    }
  };

  const columns: ProColumns<User>[] = [
    {
      title: t('users.keyword'),
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: t('users.keywordPlaceholder') },
    },
    {
      title: t('users.column.user'),
      dataIndex: 'name',
      search: false,
      width: 280,
      // 点姓名/邮箱看字段摘要（详情抽屉）：与设备页一致的链接样式，手机上这是主要入口
      render: (_, user) => (
        <Typography.Link
          role="button"
          tabIndex={0}
          onClick={() => setViewing(user)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            setViewing(user);
          }}
        >
          <UserAvatar name={user.name} description={user.email} size={20} inline />
        </Typography.Link>
      ),
    },
    { title: t('users.column.id'), dataIndex: 'id', search: false, width: 90, sorter: true, responsive: ['md'] },
    {
      title: t('users.column.department'),
      dataIndex: 'department',
      valueEnum: enums.valueEnum('department', DEPARTMENT_KEYS),
      width: 130,
      responsive: ['md'],
    },
    {
      title: t('users.column.role'),
      dataIndex: 'role',
      valueEnum: enums.valueEnum('role', ROLE_KEYS),
      width: 120,
      responsive: ['md'],
      render: (_, user) => (
        <Space size={4}>
          <Tag color={user.role === 'admin' ? 'blue' : undefined}>{enums.label('role', user.role)}</Tag>
          {!manageable(user) && (
            <Tooltip title={t('users.accountScopeHint')}>
              <LockOutlined aria-label={t('users.accountScopeHint')} className="opacity-60" />
            </Tooltip>
          )}
        </Space>
      ),
    },
    { title: t('users.column.phone'), dataIndex: 'phone', search: false, width: 130, responsive: ['xxl'] },
    {
      title: t('users.column.status'),
      dataIndex: 'status',
      width: 100,
      valueEnum: enums.valueEnum('userStatus', USER_STATUS_KEYS, (key) => ({
        status: { active: 'Success', disabled: 'Default', locked: 'Error' }[key],
      })),
    },
    {
      title: t('users.column.lastLogin'),
      dataIndex: 'lastLoginAt',
      search: false,
      sorter: true,
      width: 130,
      responsive: ['md'],
      render: (_, user) => (user.lastLoginAt ? <RelativeTime value={user.lastLoginAt} /> : t('common.none')),
    },
    {
      title: t('users.column.createdAt'),
      dataIndex: 'createdAt',
      search: false,
      sorter: true,
      width: 120,
      responsive: ['xxl'],
      render: (_, user) => formatDateTime(user.createdAt, 'YYYY-MM-DD'),
    },
    {
      title: t('common.actions'),
      valueType: 'option',
      // 英文「Edit / Disable / Delete」比中文宽，按英文留足，避免最后一个按钮被截断；
      // 手机上收成一个「···」菜单（md 以下），不用横向滚动去找操作列
      width: md ? 210 : 56,
      // 手机上「···」只有 56px，固定在右侧不挤数据列；不固定时 500px 宽仍会被挤出视口，要横向滚动才找得到
      fixed: md ? table.fixedRight : 'right',
      render: (_, user) => {
        // scopeLocked：调用者无权维护这一行（admin / lead 账号且自己不是管理员角色），连编辑与启用一起置灰
        const scopeLocked = !manageable(user);
        const isSelf = !!initialState?.name && initialState.name === user.username;
        const locked = scopeLocked || isSelf || PROTECTED_USERNAMES.has(user.username);
        /**
         * 置灰的按钮要说清为什么（走查 H2）：没有说明时用户只会反复点、或以为是故障。
         * 优先级与服务端判定顺序一致：先是维护范围（403），再是自己 / 体验账号（业务规则）。
         */
        const lockReason = scopeLocked
          ? t('users.accountScopeHint')
          : isSelf
            ? t('users.selfAccountHint')
            : locked
              ? t('users.demoAccountHint')
              : undefined;
        const editReason = scopeLocked ? lockReason : undefined;
        const withReason = (node: ReactElement, reason: string | undefined, key: string) =>
          reason ? (
            // 置灰按钮不派发悬停事件，且中间隔着 Popconfirm，Tooltip 直接包会永远不弹；外面套一层 span 接住悬停
            <Tooltip key={key} title={reason}>
              <span className="inline-block">{node}</span>
            </Tooltip>
          ) : (
            node
          );
        if (!md) {
          return [
            <Dropdown
              key="more"
              trigger={['click']}
              menu={{
                items: [
                  { key: 'edit', label: t('common.edit'), disabled: scopeLocked },
                  user.status === 'active'
                    ? { key: 'toggle', label: t('common.disable'), disabled: locked }
                    : { key: 'toggle', label: t('common.enable'), disabled: scopeLocked },
                  { key: 'delete', label: t('common.delete'), danger: true, disabled: locked },
                  // 手机上没有悬停：把置灰原因作为一条不可点的说明放在菜单底部
                  ...(lockReason
                    ? [
                        { type: 'divider' as const },
                        {
                          key: 'reason',
                          disabled: true,
                          label: (
                            <Typography.Text type="secondary" className="block max-w-56 whitespace-normal text-xs">
                              {lockReason}
                            </Typography.Text>
                          ),
                        },
                      ]
                    : []),
                ],
                // 手机菜单里没有 Popconfirm 的落点，停用 / 删除改用 modal.confirm（与批量操作一致）
                onClick: ({ key }) => {
                  if (key === 'edit') {
                    setEditing(user);
                  } else if (key === 'toggle') {
                    if (user.status !== 'active') toggleStatus(user);
                    else
                      modal.confirm({
                        title: t('users.disableConfirm', { name: user.name }),
                        // 与删除、批量停用一致：默认聚焦「取消」，误按回车不会把人停用
                        autoFocusButton: 'cancel',
                        onOk: () => toggleStatus(user),
                      });
                  } else if (key === 'delete') {
                    modal.confirm({
                      title: t('users.deleteConfirm', { name: user.name }),
                      okButtonProps: { danger: true },
                      // 危险操作的确认框默认聚焦「取消」，误按回车不会直接放弃修改 / 执行操作
                      autoFocusButton: 'cancel',
                      onOk: async () => {
                        await deleteUser(user.id);
                        message.success(t('common.deleted'));
                        reload();
                      },
                    });
                  }
                },
              }}
            >
              <Button type="text" size="small" icon={<MoreOutlined />} aria-label={t('common.actions')} />
            </Dropdown>,
          ];
        }
        return [
          withReason(
            <Button key="edit" type="link" size="small" disabled={scopeLocked} onClick={() => setEditing(user)}>
              {t('common.edit')}
            </Button>,
            editReason,
            'edit',
          ),
          user.status === 'active'
            ? withReason(
                <Popconfirm
                  key="toggle"
                  title={t('users.disableConfirm', { name: user.name })}
                  disabled={locked}
                  onConfirm={() => toggleStatus(user)}
                >
                  <Button type="link" size="small" disabled={locked}>
                    {t('common.disable')}
                  </Button>
                </Popconfirm>,
                locked ? lockReason : undefined,
                'toggle',
              )
            : withReason(
                <Button key="toggle" type="link" size="small" disabled={scopeLocked} onClick={() => toggleStatus(user)}>
                  {t('common.enable')}
                </Button>,
                editReason,
                'toggle',
              ),
          withReason(
            <Popconfirm
              key="delete"
              title={t('users.deleteConfirm', { name: user.name })}
              disabled={locked}
              onConfirm={async () => {
                await deleteUser(user.id);
                message.success(t('common.deleted'));
                reload();
              }}
            >
              <Button type="link" size="small" danger disabled={locked}>
                {t('common.delete')}
              </Button>
            </Popconfirm>,
            lockReason,
            'delete',
          ),
        ];
      },
    },
  ];

  /**
   * 提交分两步（审查 F1）：资料走 updateUser（载荷里没有 role），
   * 角色只在真的变化时走 assignUserRole——那是需要 system.user.role.assign 的独立入口。
   * 新建时角色随创建载荷提交（服务端同样要求该权限）。
   */
  const handleSubmit = async (values: UserCreateInput) => {
    const { role, ...profile } = values;
    if (editing) {
      await updateUser(editing.id, profile);
      if (role && role !== editing.role) await assignUserRole(editing.id, role);
    } else {
      await createUser(values);
    }
    message.success(t('common.saved'));
    setEditing(undefined);
    reload();
  };

  return (
    <DemoPage descriptionId="page.users.desc" source="src/pages/System/Users/index.tsx">
      <ProTable<User>
        rowKey="id"
        actionRef={actionRef}
        {...filters.tableProps}
        columns={columns}
        scroll={table.scroll}
        sticky={table.sticky}
        columnsState={table.columnsState}
        {...table.density}
        pagination={table.pagination}
        rowSelection={{
          columnTitle: (checkbox) => <MeasureRowSafeTitle>{checkbox}</MeasureRowSafeTitle>,
          // 批量接口对混入的 admin / lead 账号整批 403：无权维护的行不进入勾选
          getCheckboxProps: (user) => ({ disabled: !manageable(user) }),
        }}
        tableAlertOptionRender={({ selectedRowKeys, onCleanSelected }) => {
          const ids = selectedRowKeys as string[];
          return (
            <Space>
              <Button size="small" onClick={() => runBatch(ids, 'enable', onCleanSelected)}>
                {t('users.batchEnable')}
              </Button>
              <Button size="small" onClick={() => runBatch(ids, 'disable', onCleanSelected)}>
                {t('users.batchDisable')}
              </Button>
              <Button
                size="small"
                danger
                onClick={() =>
                  modal.confirm({
                    title: t('users.batchDeleteConfirm', { count: ids.length }),
                    okButtonProps: { danger: true },
                    // 危险操作的确认框默认聚焦「取消」，误按回车不会直接放弃修改 / 执行操作
                    autoFocusButton: 'cancel',
                    onOk: () => runBatch(ids, 'delete', onCleanSelected),
                  })
                }
              >
                {t('users.batchDelete')}
              </Button>
            </Space>
          );
        }}
        request={async (params, sort) => {
          const [sortField, order] = Object.entries(sort ?? {})[0] ?? [];
          const page = await listUsers({ ...params, sortField, sortOrder: order ?? undefined });
          return { data: page.list, total: page.total, success: true };
        }}
        headerTitle={
          <StatusTabs
            value={filters.applied.status}
            options={USER_STATUS_KEYS.map((key) => ({
              value: key,
              label: enums.label('userStatus', key),
              status: ({ active: 'success', disabled: 'default', locked: 'error' } as const)[key],
            }))}
            count={async (status) => (await listUsers({ current: 1, pageSize: 1, status })).total}
            onChange={(status) => filters.apply({ status })}
            refreshKey={countsKey}
          />
        }
        toolBarRender={() => [
          <SavedViews key="views" pageKey="users" />,
          <Button key="create" type="primary" icon={<PlusOutlined />} onClick={() => setEditing(null)}>
            {t('users.create')}
          </Button>,
          // 原来是只有一项的「更多」下拉：多一次点击，且看不出里面是导入导出。直接给出按钮
          <Button key="import" icon={<ImportOutlined />} onClick={() => history.push('/document/excel')}>
            {t('users.importExport')}
          </Button>,
        ]}
      />
      <UserForm user={editing} onClose={() => setEditing(undefined)} onSubmit={handleSubmit} />
      <UserDrawer user={viewing} onClose={() => setViewing(undefined)} />
    </DemoPage>
  );
}
