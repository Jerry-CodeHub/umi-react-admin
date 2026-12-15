/**
 * 工作台中间的三维地图：只有地球本身、加载态和底图失败提示，不带 SceneStage 的四角 HUD。
 * 面板放在工作台两侧（与 OpenLayers、高德页同一套布局），地图上只留时间轴等少量叠加层。
 */
import { CesiumInitError } from '@/components/CesiumViewer';
import { useIntl } from '@umijs/max';
import { Alert, Button, Spin } from 'antd';
import type * as Cesium from 'cesium';
import type { ReactNode, RefObject } from 'react';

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
  return (
    <div className="map-wb-globe">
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
      {children}
    </div>
  );
}
