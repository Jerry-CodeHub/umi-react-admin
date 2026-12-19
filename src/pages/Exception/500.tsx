import ExceptionPage from '@/components/ExceptionPage';
import { CloudServerOutlined } from '@ant-design/icons';
import { history, useIntl } from '@umijs/max';
import { Button } from 'antd';

/** 500：多数是一次性故障，先给「重新加载」，再给回首页 */
export default () => {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  return (
    <ExceptionPage
      icon={<CloudServerOutlined />}
      code="500"
      title={t('exception.500.title')}
      description={t('page.500.subTitle')}
      actions={
        <>
          <Button type="primary" onClick={() => window.location.reload()}>
            {t('exception.500.reload')}
          </Button>
          <Button onClick={() => history.push('/')}>{t('page.backHome')}</Button>
        </>
      }
    />
  );
};
