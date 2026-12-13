import { OPEN_COMMAND_PALETTE_EVENT } from '@/components/CommandPalette';
import { isMac } from '@/utils/platform';
import { SearchOutlined } from '@ant-design/icons';
import { history, useIntl, useModel } from '@umijs/max';
import { Button, Result, Space } from 'antd';

export default () => {
  const intl = useIntl();
  const { initialState } = useModel('@@initialState');
  const t = (id: string) => intl.formatMessage({ id });
  return (
    <Result
      status="404"
      title="404"
      subTitle={t('page.404.subTitle')}
      extra={
        <Space wrap className="justify-center">
          <Button
            type="primary"
            onClick={() => {
              history.push('/');
            }}
          >
            {t('page.backHome')}
          </Button>
          {/* 地址打错时最快的路是直接搜页面名（走查 L7）；命令面板只在登录后的布局里挂载 */}
          {initialState?.name && (
            <Button
              icon={<SearchOutlined />}
              onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT))}
            >
              {`${t('header.search')} (${isMac() ? '⌘K' : 'Ctrl+K'})`}
            </Button>
          )}
        </Space>
      }
    />
  );
};
