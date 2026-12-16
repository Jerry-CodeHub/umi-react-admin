/**
 * 工作台中间的三维地图：只有地球本身、加载态和底图失败提示，不带 SceneStage 的四角 HUD。
 * 面板放在工作台两侧（与 OpenLayers、高德页同一套布局），地图上只留时间轴等少量叠加层。
 */
import { CesiumInitError } from '@/components/CesiumViewer';
import { MapNav } from '@/components/CesiumViewer/MapNav';
import { handleNavKey } from '@/components/CesiumViewer/navigation';
import { useIntl } from '@umijs/max';
import { Alert, Button, Spin } from 'antd';
import type * as Cesium from 'cesium';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';

interface CesiumMapProps {
  containerRef: RefObject<HTMLDivElement | null>;
  viewer: Cesium.Viewer | null;
  error: boolean;
  basemapFailed?: boolean;
  onRetryBasemap?: () => void;
  children?: ReactNode;
}

export function CesiumMap({ containerRef, viewer, error, basemapFailed, onRetryBasemap, children }: CesiumMapProps) {
  const intl = useIntl();
  if (error) return <CesiumInitError />;
  // 键盘操作地图：点一下地图（或 Tab 到地图）后 +/- 缩放、方向键平移、N 回正北、0 回初始视角
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!viewer || event.target !== event.currentTarget) return;
    if (handleNavKey(viewer, event)) event.preventDefault();
  };
  return (
    <div
      className="map-wb-globe"
      tabIndex={0}
      aria-label={intl.formatMessage({ id: 'mapNav.keys' })}
      onKeyDown={onKeyDown}
      // Cesium 在画布上拦下了默认的聚焦：按下时手动聚焦，键盘操作才接得上
      onPointerDown={(event) => event.currentTarget.focus({ preventScroll: true })}
    >
      <div ref={containerRef} className="absolute inset-0" />
      {!viewer && (
        <div className="absolute inset-0 flex items-center justify-center">
          <Spin size="large" />
        </div>
      )}
      {viewer && basemapFailed && (
        <div className="absolute inset-x-3 top-3 z-20">
          <Alert
            type="warning"
            showIcon
            title={intl.formatMessage({ id: 'cesium.basemapFailed.title' })}
            description={intl.formatMessage({ id: 'cesium.basemapFailed.desc' })}
            action={
              <Button size="small" onClick={onRetryBasemap}>
                {intl.formatMessage({ id: 'cesium.basemapFailed.retry' })}
              </Button>
            }
          />
        </div>
      )}
      {viewer && <MapNav viewer={viewer} />}
      {children}
    </div>
  );
}
