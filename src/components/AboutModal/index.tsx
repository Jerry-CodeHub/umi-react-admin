import { REPO_URL } from '@/constants/repo';
import { formatDateTime } from '@/utils/format';
import { APP_TITLE } from '@/utils/pageTitle';
import { GithubOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Descriptions, Modal, Typography } from 'antd';
import { useEffect, useState } from 'react';

/** 账户菜单「关于」派发这个事件打开弹窗 */
export const OPEN_ABOUT_EVENT = 'umi-react-admin:open-about';

/**
 * 关于：构建提交、时间与部署目标（与 dist/version.json 同源）。原先每页底部都有一行页脚，
 * 信息有用但天天看是噪音（重构方案第 1 期），收进账户菜单，需要核对线上版本时再打开。
 */
export default function AboutModal() {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const [open, setOpen] = useState(false);
  const { sha, time, target } = BUILD_INFO;
  const short = sha.slice(0, 7);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_ABOUT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ABOUT_EVENT, onOpen);
  }, []);

  return (
    <Modal title={t('about.title')} open={open} onCancel={() => setOpen(false)} footer={null} width={440}>
      <Typography.Paragraph type="secondary">{t('about.desc')}</Typography.Paragraph>
      <Descriptions
        column={1}
        size="small"
        bordered
        items={[
          { key: 'app', label: t('about.app'), children: APP_TITLE },
          {
            key: 'commit',
            label: t('about.commit'),
            children:
              sha === 'unknown' ? (
                short
              ) : (
                <Typography.Link href={`${REPO_URL}/commit/${sha}`} target="_blank" rel="noopener noreferrer">
                  {short}
                </Typography.Link>
              ),
          },
          { key: 'time', label: t('about.time'), children: formatDateTime(time, 'YYYY-MM-DD HH:mm') },
          { key: 'target', label: t('about.target'), children: target },
          {
            key: 'repo',
            label: t('about.repo'),
            children: (
              <Typography.Link href={REPO_URL} target="_blank" rel="noopener noreferrer">
                <GithubOutlined /> Jerry-CodeHub/umi-react-admin
              </Typography.Link>
            ),
          },
        ]}
      />
    </Modal>
  );
}
