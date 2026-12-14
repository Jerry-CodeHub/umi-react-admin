import DemoPage from '@/components/DemoPage';
import UserAvatar from '@/components/UserAvatar';
import { DEMO_MODE } from '@/demo/mode';
import { useApi } from '@/hooks/useApi';
import { useEnums } from '@/hooks/useEnums';
import { login } from '@/services/auth';
import { listDevices } from '@/services/ops';
import { BizError } from '@/utils/BizError';
import { CheckCircleFilled, LockFilled, SwapOutlined } from '@ant-design/icons';
import { Access, Link, useAccess, useIntl, useModel } from '@umijs/max';
import { Alert, App, Button, Card, Col, Listy, Row, Space, Table, Tag, Tooltip, Typography, theme } from 'antd';

/**
 * 数据范围演示（审查 F12）：精确坐标的判定口径与服务端一致——都看 ops.device.coordinate.view。
 * 注意这里的 isAdmin 不是授权依据：没有该权限时接口返回的本就是粗化坐标（coordinatePrecision='coarse'），
 * 因此即使有人绕过 UI 直接读接口也拿不到精确值。
 */
const coordText = (value: number) => value.toFixed(4);

const ADMIN_ROUTES = [
  { path: '/system/users', menu: 'menu.system.users', permission: 'system.user.view' },
  { path: '/system/roles', menu: 'menu.system.roles', permission: 'system.role.view' },
  { path: '/system/logs', menu: 'menu.system.logs', permission: 'system.log.view' },
];

export default function AccessDemo() {
  const intl = useIntl();
  const { message } = App.useApp();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  /** 文案里嵌一段代码（代码不翻译，也不写进文案：ICU 会把花括号 / 尖括号当语法解析） */
  const withCode = (id: string, code: string) =>
    intl.formatMessage({ id }, { code: <Typography.Text code>{code}</Typography.Text> });
  const enums = useEnums();
  const access = useAccess();
  const { token } = theme.useToken();
  const { initialState } = useModel('@@initialState');
  const isAdmin = access.canSeeAdmin;
  // 权限点即口径（F02）：本页展示的判断与菜单/按钮/演示接口共用同一份 key
  const canDeleteUser = access.permission('system.user.delete');
  const canExportReport = access.permission('doc.export');
  // 数据级（F12）：与演示后端的 ops.device.coordinate.view 同一权限点
  const canViewCoordinates = access.opsDeviceCoordinateView;
  const { data: sample, loading: sampleLoading } = useApi(() => listDevices({ pageSize: 5 }).then((page) => page.list));

  /** 切换身份：用另一个体验账号重新登录，整页刷新让路由、菜单、权限全部按新身份生效 */
  const switchIdentity = async () => {
    if (!DEMO_MODE) return;
    try {
      await login({ name: isAdmin ? 'guest' : 'admin', password: 'demo' });
      window.location.reload();
    } catch (error) {
      message.error(error instanceof BizError ? error.message : t('login.failed'));
    }
  };

  const rows = (sample ?? []).map((device) => ({
    key: device.id,
    name: device.name,
    // 服务端已经按权限决定精度：这里只按返回的 precision 标注，不再自行脱敏
    coords:
      device.coordinatePrecision === 'exact'
        ? `${coordText(device.lng)}, ${coordText(device.lat)}`
        : `~${device.lng.toFixed(1)}, ~${device.lat.toFixed(1)} (~10 km)`,
  }));

  return (
    <DemoPage descriptionId="page.access.desc" source="src/pages/System/Access/index.tsx">
      <Space orientation="vertical" size={16} className="w-full">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Space size={16}>
              <UserAvatar name={initialState?.nickName || initialState?.name || ''} size={44} />
              <div>
                <Tag color={isAdmin ? 'blue' : 'default'}>{enums.label('role', isAdmin ? 'admin' : 'viewer')}</Tag>
                <Typography.Text type="secondary">
                  {t(isAdmin ? 'access.identity.admin' : 'access.identity.user')}
                </Typography.Text>
              </div>
            </Space>
            {DEMO_MODE && (
              <Button type="primary" icon={<SwapOutlined />} onClick={switchIdentity}>
                {t(isAdmin ? 'access.switchToGuest' : 'access.switchToAdmin')}
              </Button>
            )}
          </div>
        </Card>

        <Row gutter={[16, 16]}>
          <Col xs={24} lg={8}>
            <Card title={t('access.route.title')} className="h-full">
              <Typography.Paragraph type="secondary">
                {withCode('access.route.desc', 'access: permission key')}
              </Typography.Paragraph>
              <Listy
                items={ADMIN_ROUTES}
                rowKey="path"
                styles={{ item: { paddingBlock: 12, paddingInline: 0 } }}
                itemRender={(route) => (
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <Link to={route.path}>{t(route.menu)}</Link>
                      <br />
                      <Typography.Text code className="text-xs">
                        {route.permission}
                      </Typography.Text>
                    </span>
                    {access.permission(route.permission) ? (
                      <Tag icon={<CheckCircleFilled />} color="success">
                        {t('access.route.allowed')}
                      </Tag>
                    ) : (
                      <Tag icon={<LockFilled />}>{t('access.route.denied')}</Tag>
                    )}
                  </div>
                )}
              />
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card title={t('access.button.title')} className="h-full">
              <Typography.Paragraph type="secondary">
                {withCode('access.button.desc', '<Access accessible={…}>')}
              </Typography.Paragraph>
              <Space wrap>
                {/* 置灰按钮要说清缺哪个权限点；置灰按钮不派发悬停事件，外面套一层 span 接住 */}
                <Tooltip title={canExportReport ? undefined : t('access.button.need', { permission: 'doc.export' })}>
                  <span className="inline-block">
                    <Button disabled={!canExportReport}>{t('access.button.export')}</Button>
                  </span>
                </Tooltip>
                <Access accessible={canDeleteUser}>
                  <Button danger>{t('access.button.deleteUser')}</Button>
                </Access>
                <Access
                  accessible={canDeleteUser}
                  fallback={
                    <Tooltip title={t('access.button.need', { permission: 'system.user.delete' })}>
                      <span className="inline-block">
                        <Button disabled>{t('access.button.resetPassword')}</Button>
                      </span>
                    </Tooltip>
                  }
                >
                  <Button>{t('access.button.resetPassword')}</Button>
                </Access>
              </Space>
              {!canDeleteUser && (
                <Typography.Paragraph type="secondary" className="mt-3 text-xs">
                  {t('access.button.hiddenHint', { name: t('access.button.deleteUser') })}
                </Typography.Paragraph>
              )}
              <Typography.Paragraph type="secondary" className="mt-3 text-xs">
                {t('access.permissions.count', { count: initialState?.permissions?.size ?? 0 })}
              </Typography.Paragraph>
            </Card>
          </Col>
          <Col xs={24} lg={8}>
            <Card title={t('access.data.title')} className="h-full">
              <Typography.Paragraph type="secondary">{t('access.data.desc')}</Typography.Paragraph>
              <Table
                size="small"
                pagination={false}
                // 首次加载时显示加载态（走查 H3）：原来先闪一下「暂无数据」再出数据，像是没权限
                loading={sampleLoading && !sample}
                dataSource={rows}
                columns={[
                  { title: t('screenshot.device'), dataIndex: 'name' },
                  {
                    title: t('access.data.coords'),
                    dataIndex: 'coords',
                    render: (value: string) => (
                      <Typography.Text code style={{ color: canViewCoordinates ? undefined : token.colorTextTertiary }}>
                        {value}
                      </Typography.Text>
                    ),
                  },
                ]}
              />
            </Card>
          </Col>
        </Row>
        <Alert type="info" showIcon title={t('access.note')} />
      </Space>
    </DemoPage>
  );
}
