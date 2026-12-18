import { GithubOutlined } from '@ant-design/icons';
import { PageContainer, type PageContainerProps } from '@ant-design/pro-components';
import { useIntl } from '@umijs/max';
import { Button, Space, theme, Tooltip, Typography } from 'antd';

import { repoBlob } from '@/constants/repo';
import { menuKeyOf } from '@/utils/pageTitle';
import { useNamedChain } from '@/utils/routeNav';

type DemoPageProps = Omit<PageContainerProps, 'content'> & {
  /** 页面说明的 i18n 键（显示在标题下方） */
  descriptionId?: string;
  /** 本页核心源码的仓库相对路径，渲染「查看源码」按钮 */
  source?: string;
  /** 紧凑页头：标题和说明排一行（说明过长省略、悬停看全文），给整屏地图这类页面让出高度 */
  dense?: boolean;
};

/**
 * 演示页统一外壳（重构方案第 1 期的 PageHeader）：每页同一套页头——
 * H1 标题（20px / 600）+ 一行说明 + 右侧操作，「查看源码」降为图标按钮（悬停提示）。
 * 参考 Vercel / Linear：页头只回答「这是哪一页、能做什么」，高度控制在 ~64px。
 * 原先组内页省掉了标题（只靠上方页签表明页名），读屏和截图里看不出页名，也没有 H1 地标。
 * 标题由路由链自算（menu.<父级>.<名>，与 document.title 同源）；面包屑关闭（组内页签已表达分组语境）。
 */
export default function DemoPage({
  descriptionId,
  source,
  dense,
  extra,
  children,
  title: titleProp,
  ...rest
}: DemoPageProps) {
  const intl = useIntl();
  const { token } = theme.useToken();
  const chain = useNamedChain();
  const key = menuKeyOf(chain);
  const autoTitle = key && intl.messages[key] ? intl.formatMessage({ id: key }) : undefined;
  const title = titleProp === false ? undefined : (titleProp ?? autoTitle);

  const description = descriptionId ? intl.formatMessage({ id: descriptionId }) : undefined;
  const sourceLabel = intl.formatMessage({ id: 'common.viewSource' });
  const sourceButton = source ? (
    <Tooltip key="source" title={sourceLabel}>
      <Button
        data-tour="source"
        aria-label={sourceLabel}
        icon={<GithubOutlined />}
        href={repoBlob(source)}
        target="_blank"
        rel="noopener noreferrer"
      />
    </Tooltip>
  ) : null;
  const actions =
    extra || sourceButton ? (
      <Space wrap>
        {extra}
        {sourceButton}
      </Space>
    ) : null;

  return (
    <PageContainer title={false} breadcrumbRender={false} {...rest}>
      {dense && (title || description || actions) ? (
        <header className="mb-3 flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-baseline gap-3">
            {title ? (
              <h1
                className="m-0 shrink-0"
                style={{ fontSize: 18, lineHeight: '28px', fontWeight: 600, color: token.colorTextHeading }}
              >
                {title}
              </h1>
            ) : null}
            {description ? (
              <Typography.Text type="secondary" className="min-w-0 text-sm" ellipsis={{ tooltip: description }}>
                {description}
              </Typography.Text>
            ) : null}
          </div>
          {actions}
        </header>
      ) : title || description || actions ? (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            {title ? (
              <h1
                className="m-0"
                style={{ fontSize: 20, lineHeight: '28px', fontWeight: 600, color: token.colorTextHeading }}
              >
                {title}
              </h1>
            ) : null}
            {description ? (
              <Typography.Text type="secondary" className="mt-1 block text-sm">
                {description}
              </Typography.Text>
            ) : null}
          </div>
          {actions}
        </header>
      ) : null}
      {children}
    </PageContainer>
  );
}
