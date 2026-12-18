import ExceptionPage from '@/components/ExceptionPage';
import { DEMO_MODE } from '@/demo/mode';
import { login } from '@/services/auth';
import type { RoleKey } from '@/services/types';
import { LockOutlined } from '@ant-design/icons';
import { history, useAppData, useIntl, useLocation, useModel } from '@umijs/max';
import { App, Button, Space, theme } from 'antd';
import { useState } from 'react';
import { DEMO_ACCOUNT, missingPermissionOf, rolesWith } from './forbidden';

/**
 * 403（重构方案第 4 期，对标 GitHub / Notion 的无权限页）：说清楚缺哪个权限、当前是什么角色，
 * 给出「申请权限」（复制一段申请说明发给管理员）；演示站再列出出厂就有该权限的角色，一键换身份、留在当前页。
 */
export default function Forbidden() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);
  const { token } = theme.useToken();
  const { message } = App.useApp();
  const location = useLocation();
  const { clientRoutes } = useAppData();
  const { initialState } = useModel('@@initialState');
  const [switching, setSwitching] = useState<RoleKey>();

  const permission = missingPermissionOf(clientRoutes, location.pathname);
  const permissionLabel = permission ? t(`permission.${permission}`) : undefined;
  const roleKey = initialState?.roleKey as RoleKey | undefined;
  const currentRole = (roleKey ? t(`role.${roleKey}`) : initialState?.role) ?? '-';
  const candidates = permission ? rolesWith(permission).filter((role) => role !== roleKey) : [];

  const copyRequest = async () => {
    const text = t('exception.403.requestText', {
      page: location.pathname,
      permission: permission ? `${permissionLabel} (${permission})` : location.pathname,
      role: currentRole,
    });
    try {
      await navigator.clipboard.writeText(text);
      message.success(t('exception.403.requestCopied'));
    } catch {
      // 剪贴板不可用（非安全上下文、权限被拒）：把申请说明直接展示出来，手动复制
      message.info(text, 8);
    }
  };

  const switchRole = async (role: RoleKey) => {
    if (switching) return;
    setSwitching(role);
    try {
      await login({ name: DEMO_ACCOUNT[role], password: 'demo' });
      // 新会话已写入本标签页；整页重载让布局按新角色重新判定路由权限。
      // 只 setInitialState 不够：plugin-layout 的 matchedRoute 只随 pathname 重算，同一路径会一直停在 403
      window.location.reload();
    } catch {
      message.error(t('login.failed'));
      setSwitching(undefined);
    }
  };

  return (
    <ExceptionPage
      icon={<LockOutlined />}
      code="403"
      title={t('exception.403.title')}
      description={
        permissionLabel
          ? intl.formatMessage(
              { id: 'exception.403.missing' },
              { permission: <strong style={{ color: token.colorText }}>{permissionLabel}</strong>, role: currentRole },
            )
          : t('page.403.subTitle')
      }
      actions={
        <>
          <Button type="primary" onClick={() => history.push('/')}>
            {t('page.backHome')}
          </Button>
          <Button onClick={copyRequest}>{t('exception.403.request')}</Button>
        </>
      }
    >
      {permission && (
        <div
          className="mt-6 w-full rounded-lg px-4 py-3 text-left text-sm"
          style={{ border: `1px solid ${token.colorBorderSecondary}`, background: token.colorBgContainer }}
        >
          <div className="flex items-center justify-between gap-3">
            <span style={{ color: token.colorTextSecondary }}>{t('exception.403.permissionKey')}</span>
            <code className="font-mono text-xs" style={{ color: token.colorText }}>
              {permission}
            </code>
          </div>
          {DEMO_MODE && candidates.length > 0 && (
            <div className="mt-3 pt-3" style={{ borderTop: `1px solid ${token.colorSplit}` }}>
              <div className="mb-2" style={{ color: token.colorTextSecondary }}>
                {t('exception.403.switchRole')}
              </div>
              <Space wrap size={8}>
                {candidates.map((role) => (
                  <Button
                    key={role}
                    size="small"
                    loading={switching === role}
                    disabled={!!switching && switching !== role}
                    onClick={() => switchRole(role)}
                  >
                    {t(`role.${role}`)}
                  </Button>
                ))}
              </Space>
            </div>
          )}
        </div>
      )}
    </ExceptionPage>
  );
}
