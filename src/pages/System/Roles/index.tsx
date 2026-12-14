import DemoPage from '@/components/DemoPage';
import RelativeTime from '@/components/RelativeTime';
import { PERMISSION_KEYS, PERMISSION_TREE, type PermissionNode } from '@/constants/permissions';
import { useApi } from '@/hooks/useApi';
import { useEnums } from '@/hooks/useEnums';
import { listRoles, resetRolePermissions, updateRolePermissions } from '@/services/system';
import type { Role, RoleKey } from '@/services/types';
import { LockOutlined, TeamOutlined } from '@ant-design/icons';
import { history, useAccess, useIntl, useModel } from '@umijs/max';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Flex,
  Listy,
  Popconfirm,
  Row,
  Skeleton,
  Space,
  Tag,
  Tree,
  Typography,
} from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useCallback, useEffect, useMemo, useState } from 'react';

export default function Roles() {
  const intl = useIntl();
  // useCallback 包一层：treeData 的 useMemo 依赖它，行内函数每次渲染都是新引用会让 memo 失效
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const enums = useEnums();
  const { message, modal } = App.useApp();
  const { data: roles, loading, reload } = useApi(listRoles);
  const [activeId, setActiveId] = useState<RoleKey>('lead');
  const [checked, setChecked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const active = roles?.find((role) => role.id === activeId);
  const access = useAccess();
  const { initialState } = useModel('@@initialState');
  /**
   * 与服务端同一口径（routes.ts guardRolePermissionWrite）：admin 锁定为全量；
   * 自己所在的角色不能改也不能 reset；只能授予自己持有的权限点（原本就有的可以保留或收回）。
   */
  const ownRole = !!initialState?.roleKey && initialState.roleKey === activeId;
  const locked = activeId === 'admin' || ownRole;
  const grantable = useCallback(
    (key: string) => access.permission(key) || !!active?.permissions.includes(key),
    [access, active],
  );
  const grantLimited = !locked && PERMISSION_KEYS.some((key) => !grantable(key));

  useEffect(() => {
    if (active) setChecked(active.permissions);
  }, [active]);

  const treeData = useMemo<DataNode[]>(() => {
    const toNode = (node: PermissionNode): DataNode => ({
      key: node.key,
      title: t(`permission.${node.key}`),
      disabled: locked,
      // 叶子权限点：调用者自己没有、目标角色也没有的不能勾选（服务端会以 403 拒绝这次授予）
      disableCheckbox: !node.children && !grantable(node.key),
      children: node.children?.map(toNode),
    });
    return PERMISSION_TREE.map(toNode);
  }, [t, locked, grantable]);

  // antd Tree 的勾选集会带上全选父分组键（dashboard/system/ops/doc），而 active.permissions 只存
  // 叶子键：比较时只剔除分组键，「勾上再取消」净变化为零时 Save 不再虚启用。未知/伪造键仍算
  // dirty——提交时的叶子过滤才是它们的兜底（save.test.tsx 断言的正是这条提交边界）
  const groupKeys = new Set(PERMISSION_TREE.map((group) => group.key));
  const dirty =
    active && [...checked.filter((key) => !groupKeys.has(key))].sort().join() !== [...active.permissions].sort().join();

  /**
   * 切换角色前守住未保存的勾选（走查 H1）：原来点另一个角色会静默丢弃改动，
   * 用户以为已经生效。有改动时先确认，确认后才切换。
   */
  const selectRole = (id: RoleKey) => {
    if (id === activeId) return;
    if (!dirty) {
      setActiveId(id);
      return;
    }
    modal.confirm({
      title: t('roles.discardConfirm'),
      content: t('roles.discardConfirmDesc'),
      okText: t('roles.discard'),
      okButtonProps: { danger: true },
      // 危险操作的确认框默认聚焦「取消」，误按回车不会直接放弃修改 / 执行操作
      autoFocusButton: 'cancel',
      onOk: () => setActiveId(id),
    });
  };

  /**
   * 离开页面同样会丢改动（方案 M3）：点顶栏、页签、浏览器后退时先确认。
   * history.block 在有拦截器时也会注册 beforeunload，刷新 / 关闭标签页由浏览器原生弹窗兜底。
   */
  const [leaveConfirmed, setLeaveConfirmed] = useState(0);
  useEffect(() => {
    if (!dirty) return undefined;
    const unblock = history.block((transition) => {
      modal.confirm({
        title: t('roles.discardConfirm'),
        content: t('roles.leaveConfirmDesc'),
        okText: t('roles.leave'),
        okButtonProps: { danger: true },
        // 危险操作的确认框默认聚焦「取消」，误按回车不会直接放弃修改 / 执行操作
        autoFocusButton: 'cancel',
        onOk: () => {
          unblock();
          // 只改 query 等仍停在本页的跳转：页面不卸载、dirty 不变，拦截器要重新挂上，否则之后再离开不会再问。
          // 必须等这次跳转真正生效后再挂：浏览器后退的重试是异步的 popstate，提前挂上会把它再拦一次，
          // 确认框反复弹出、怎么也退不出去
          const unlisten = history.listen(() => {
            unlisten();
            setLeaveConfirmed((count) => count + 1);
          });
          transition.retry();
        },
      });
    });
    return unblock;
  }, [dirty, modal, t, leaveConfirmed]);

  const revert = () => {
    if (active) setChecked(active.permissions);
  };

  const save = async () => {
    setSaving(true);
    try {
      await updateRolePermissions(
        activeId,
        checked.filter((key) => PERMISSION_KEYS.includes(key)),
      );
      message.success(t('common.saved'));
      reload();
    } finally {
      setSaving(false);
    }
  };

  // 恢复默认与保存共用 saving 态：无防连点时双击会并发触发两次重置，失败也会留下未处理的 rejection
  const restore = async () => {
    setSaving(true);
    try {
      await resetRolePermissions(activeId);
      message.success(t('common.saved'));
      reload();
    } finally {
      setSaving(false);
    }
  };

  return (
    <DemoPage descriptionId="page.roles.desc" source="src/pages/System/Roles/index.tsx">
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={9}>
          <Card styles={{ body: { padding: 8 } }}>
            <Skeleton active loading={loading && !roles} className="p-4">
              <Listy<Role>
                items={roles ?? []}
                rowKey="id"
                styles={{ item: { padding: 0 } }}
                itemRender={(role) => (
                  <div
                    role="button"
                    tabIndex={0}
                    aria-pressed={role.id === activeId}
                    onClick={() => selectRole(role.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        selectRole(role.id);
                      }
                    }}
                    className="cursor-pointer rounded-md px-4 py-3"
                    style={{
                      background: role.id === activeId ? 'var(--ant-control-item-bg-active)' : undefined,
                    }}
                  >
                    {/* 成员数放在标题行右侧：说明文字独占整行，窄屏上不会被挤成两栏交错 */}
                    <div className="flex items-center justify-between gap-2">
                      <Space>
                        {enums.label('role', role.id)}
                        {role.id === 'admin' && <LockOutlined className="opacity-50" />}
                      </Space>
                      <Typography.Text type="secondary" className="whitespace-nowrap text-xs font-normal">
                        <TeamOutlined /> {t('roles.members', { count: role.memberCount })}
                      </Typography.Text>
                    </div>
                    <Typography.Text type="secondary" className="mt-0.5 block">
                      {t(`role.${role.id}.desc`)}
                    </Typography.Text>
                  </div>
                )}
              />
            </Skeleton>
          </Card>
        </Col>
        <Col xs={24} lg={15}>
          <Card
            title={
              <Space>
                {t('roles.permissions')}
                {active && <Typography.Text type="secondary">{enums.label('role', active.id)}</Typography.Text>}
                {dirty && <Tag color="warning">{t('roles.unsaved')}</Tag>}
              </Space>
            }
            extra={
              active && (
                <Typography.Text type="secondary" className="text-xs">
                  <RelativeTime value={active.updatedAt} format={(time) => t('roles.updatedAt', { time })} />
                </Typography.Text>
              )
            }
          >
            {locked && (
              <Alert
                type="info"
                showIcon
                className="mb-4"
                title={t(activeId === 'admin' ? 'roles.adminLocked' : 'roles.selfLocked')}
              />
            )}
            {grantLimited && <Typography.Paragraph type="secondary">{t('roles.grantLimitHint')}</Typography.Paragraph>}
            <Skeleton active loading={!active}>
              {/* 保存 / 恢复默认放在权限树上方（走查 H1）：原来在卡片底部，树全部展开后要滚到底才看得到 */}
              <Flex align="center" justify="space-between" gap={8} wrap className="mb-3">
                <Typography.Text type="secondary">
                  {t('roles.selectedCount', {
                    count: checked.filter((key) => PERMISSION_KEYS.includes(key)).length,
                    total: PERMISSION_KEYS.length,
                  })}
                </Typography.Text>
                {!locked && (
                  <Space wrap>
                    {/* 恢复默认会直接覆盖服务端上的配置，属于破坏性操作，先确认 */}
                    <Popconfirm
                      title={t('roles.restoreConfirm')}
                      okButtonProps={{ danger: true }}
                      disabled={saving}
                      onConfirm={restore}
                    >
                      <Button type="link" disabled={saving}>
                        {t('roles.restoreDefault')}
                      </Button>
                    </Popconfirm>
                    {dirty && (
                      <Button disabled={saving} onClick={revert}>
                        {t('roles.revert')}
                      </Button>
                    )}
                    <Button type="primary" disabled={!dirty} loading={saving} onClick={save}>
                      {t('common.save')}
                    </Button>
                  </Space>
                )}
              </Flex>
              <Tree
                checkable
                defaultExpandAll
                selectable={false}
                treeData={treeData}
                checkedKeys={checked}
                onCheck={(keys) => setChecked((Array.isArray(keys) ? keys : keys.checked) as string[])}
              />
            </Skeleton>
          </Card>
        </Col>
      </Row>
    </DemoPage>
  );
}
