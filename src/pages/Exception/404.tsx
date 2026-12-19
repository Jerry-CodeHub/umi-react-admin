import ExceptionPage from '@/components/ExceptionPage';
import { CompassOutlined } from '@ant-design/icons';
import { history, useIntl } from '@umijs/max';
import { Button } from 'antd';

/** 404：线性图标 + 一句话 + 返回首页；命令面板入口由 ExceptionPage 在登录后统一给出（走查 L7） */
export default () => {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  return (
    <ExceptionPage
      icon={<CompassOutlined />}
      code="404"
      title={t('exception.404.title')}
      description={t('page.404.subTitle')}
      actions={
        <Button type="primary" onClick={() => history.push('/')}>
          {t('page.backHome')}
        </Button>
      }
    />
  );
};
