// 路由切换时的全局加载占位（umi 按页分包）：形状贴近真实页面（标题 + 说明 + 内容卡片），减少跳动。
// 位置是 umi 约定：只认 src/loading.tsx。曾放在 src/pages/loading.tsx，从未生效——登录后、首次进入
// 某页时分包加载的那一两秒整屏空白
import { InLayoutContext } from '@/constants/layoutContext';
import { Card, Col, Row, Skeleton, theme } from 'antd';
import { useContext } from 'react';

/**
 * 按目标页面的形态选骨架（走查方案：路由级加载只有通用骨架，首屏会跳布局）。
 * 加载占位拿不到路由信息，按地址末尾判断；GitHub Pages 带 /umi-react-admin/ 前缀，所以只比末尾。
 */
export type LoadingShape = 'table' | 'dashboard' | 'map' | 'generic';
export const loadingShape = (pathname: string): LoadingShape => {
  const path = pathname.replace(/\/+$/, '');
  if (/\/dashboard$/.test(path)) return 'dashboard';
  if (/\/(system\/(users|logs)|ops\/(devices|alarms))$/.test(path)) return 'table';
  if (/\/map(\/|$)/.test(path)) return 'map';
  return 'generic';
};

const Header = () => (
  <>
    <Skeleton.Input active size="small" style={{ width: 160 }} />
    <Skeleton active title={false} paragraph={{ rows: 1, width: '40%' }} className="mt-3" />
  </>
);

/** 列表页：筛选卡（一行三个条件 + 按钮）+ 表格（表头 + 行 + 分页），与 ProTable 的高度大致对齐 */
const TableShape = () => (
  <>
    <Card className="mt-4">
      <Row gutter={24}>
        {[0, 1, 2].map((key) => (
          <Col key={key} xs={24} md={8} className="mb-2">
            <Skeleton.Input active block size="small" />
          </Col>
        ))}
      </Row>
      <div className="flex justify-end gap-2">
        <Skeleton.Button active size="small" />
        <Skeleton.Button active size="small" />
      </div>
    </Card>
    <Card className="mt-4">
      <div className="mb-4 flex justify-between">
        <Skeleton.Input active size="small" style={{ width: 120 }} />
        <Skeleton.Button active size="small" />
      </div>
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton.Input key={index} active block size="small" className="!mb-3" style={{ opacity: index ? 0.6 : 1 }} />
      ))}
      <div className="mt-2 flex justify-end">
        <Skeleton.Input active size="small" style={{ width: 240 }} />
      </div>
    </Card>
  </>
);

/** 工作台：四张指标卡 + 两行图表卡，栅格与真实页面一致 */
const DashboardShape = () => (
  <Row gutter={[16, 16]} className="mt-4">
    {[0, 1, 2, 3].map((key) => (
      <Col key={key} xs={24} sm={12} xl={6}>
        <Card>
          <Skeleton active title={{ width: '50%' }} paragraph={{ rows: 2, width: ['70%', '40%'] }} />
        </Card>
      </Col>
    ))}
    <Col xs={24} xl={16}>
      <Card>
        <Skeleton.Node active className="!h-[320px] !w-full" />
      </Card>
    </Col>
    <Col xs={24} xl={8}>
      <Card>
        <Skeleton.Node active className="!h-[320px] !w-full" />
      </Card>
    </Col>
  </Row>
);

/** 地图页：整块画布占位，地图出来时不会把下方内容往下推 */
const MapShape = () => (
  <Card className="mt-4" styles={{ body: { padding: 0 } }}>
    <Skeleton.Node active className="!h-[calc(100vh-220px)] !min-h-[360px] !w-full" />
  </Card>
);

const GenericShape = () => (
  <Card className="mt-4">
    <Skeleton active paragraph={{ rows: 8 }} />
  </Card>
);

const SHAPES: Record<LoadingShape, () => React.JSX.Element> = {
  table: TableShape,
  dashboard: DashboardShape,
  map: MapShape,
  generic: GenericShape,
};

const Body = () => {
  const Shape = SHAPES[loadingShape(typeof window === 'undefined' ? '' : window.location.pathname)];
  return (
    <div className="px-4 py-6 sm:px-10 sm:py-8" aria-busy="true">
      <Header />
      <Shape />
    </div>
  );
};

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
