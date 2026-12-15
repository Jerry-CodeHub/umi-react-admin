import { useLocation } from '@umijs/max';
import { lazy, Suspense } from 'react';
import { perfEnabled } from './perfStore';

export { markMapRender, perfEnabled } from './perfStore';

const MapPerfPanel = lazy(() => import(/* webpackChunkName: "map-perf" */ './MapPerfPanel'));

/** 布局里常驻的挂载点：只有 ?perf=1 且在 /map 下才加载面板代码，否则什么都不渲染 */
export function MapPerfMount() {
  // 订阅 location：search 变化会重渲染并重读开关（?perf=0 关闭）
  const { pathname } = useLocation();
  const enabled = perfEnabled();
  if (!enabled || !pathname.startsWith('/map')) return null;
  return (
    <Suspense fallback={null}>
      <MapPerfPanel />
    </Suspense>
  );
}
