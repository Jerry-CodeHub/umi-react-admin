/**
 * 三维地图右下角的导航控件：放大、缩小、指北针、回到初始视角。
 * 形态参考 Google Earth 与 Mapbox GL 的 NavigationControl：竖排一组按钮，指北针随镜头朝向转动，
 * 倾斜时指针压扁，一眼看出现在朝哪、斜着还是正俯视。
 */
import { HomeOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Tooltip } from 'antd';
import * as Cesium from 'cesium';
import { useEffect, useState } from 'react';
import { flyHome, resetNorth, zoomToward } from './navigation';

export function MapNav({ viewer }: { viewer: Cesium.Viewer }) {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const [pose, setPose] = useState({ heading: 0, tilt: 0 });

  // 指北针跟着镜头转：每帧读朝向，变化超过 1° 才更新，避免无谓的重渲染
  useEffect(() => {
    if (viewer.isDestroyed()) return undefined;
    let last = { heading: Number.NaN, tilt: Number.NaN };
    const sync = () => {
      if (viewer.isDestroyed()) return;
      const heading = Cesium.Math.toDegrees(viewer.camera.heading);
      // 倾斜角：0 = 正俯视，90 = 平视
      const tilt = 90 + Cesium.Math.toDegrees(viewer.camera.pitch);
      if (Math.abs(heading - last.heading) < 1 && Math.abs(tilt - last.tilt) < 2) return;
      last = { heading, tilt };
      setPose({ heading, tilt });
    };
    sync();
    return viewer.scene.postRender.addEventListener(sync);
  }, [viewer]);

  const tilted = pose.tilt > 3;
  const offNorth = Math.abs(((pose.heading + 540) % 360) - 180) < 179;
  return (
    <div className="map-nav" role="group" aria-label={t('mapNav.group')}>
      <Tooltip placement="left" title={t('mapNav.zoomIn')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.zoomIn')}
          onClick={() => zoomToward(viewer, 0.5)}
        >
          <PlusOutlined />
        </button>
      </Tooltip>
      <Tooltip placement="left" title={t('mapNav.zoomOut')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.zoomOut')}
          onClick={() => zoomToward(viewer, 2)}
        >
          <MinusOutlined />
        </button>
      </Tooltip>
      <span className="map-nav-sep" aria-hidden />
      <Tooltip placement="left" title={t('mapNav.north')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.north')}
          data-active={offNorth || tilted ? true : undefined}
          onClick={() => resetNorth(viewer)}
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            aria-hidden
            style={{
              transform: `rotateX(${Math.min(pose.tilt, 75)}deg) rotate(${-pose.heading}deg)`,
              transition: 'transform 80ms linear',
            }}
          >
            <path d="M12 2.5 16 12h-8z" fill="#ff4d4f" />
            <path d="M12 21.5 8 12h8z" fill="currentColor" opacity="0.75" />
          </svg>
        </button>
      </Tooltip>
      <Tooltip placement="left" title={t('mapNav.home')}>
        <button type="button" className="map-nav-btn" aria-label={t('mapNav.home')} onClick={() => flyHome(viewer)}>
          <HomeOutlined />
        </button>
      </Tooltip>
    </div>
  );
}
