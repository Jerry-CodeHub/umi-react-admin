// 路由切换时的全局加载占位（umi 按页分包）：形状贴近真实页面（标题 + 说明 + 内容卡片），减少跳动。
// 位置是 umi 约定：只认 src/loading.tsx。曾放在 src/pages/loading.tsx，从未生效——登录后、首次进入
// 某页时分包加载的那一两秒整屏空白
import { InLayoutContext } from '@/constants/layoutContext';
import { Card, Skeleton, theme } from 'antd';
import { useContext } from 'react';

const Body = () => (
  <div className="px-4 py-6 sm:px-10 sm:py-8">
    <Skeleton.Input active size="small" style={{ width: 160 }} />
    <Skeleton active title={false} paragraph={{ rows: 1, width: '40%' }} className="mt-3" />
    <Card className="mt-4">
      <Skeleton active paragraph={{ rows: 8 }} />
    </Card>
  </div>
);

export default () => {
  const { token } = theme.useToken();
  // 登录后首屏：布局还没挂上（会话 / 布局分包仍在加载），此前整屏只有内容骨架，像是跳到了另一个页面。
  // 这时先画出与真实顶栏同高的外壳，布局出来时只是内容替换（走查 L3）；布局内切页时不重复画顶栏。
  // 用布局提供的 context 判断，而不是渲染时查 DOM：冷启动直达某页时，布局与页面分包同一轮提交，
  // 查 DOM 那一刻布局还没挂上，会在布局里再画一条顶栏
  const inLayout = useContext(InLayoutContext);
  if (inLayout) return <Body />;
  return (
    <div className="min-h-screen">
      <div
        className="flex h-14 items-center gap-6 px-4"
        style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}
        aria-hidden
      >
        <Skeleton.Avatar active size="small" shape="square" />
        <Skeleton.Input active size="small" style={{ width: 320 }} className="hidden sm:inline-block" />
        <span className="flex-1" />
        <Skeleton.Avatar active size="small" />
      </div>
      <Body />
    </div>
  );
};
