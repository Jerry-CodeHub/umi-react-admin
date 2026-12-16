/**
 * 二维地图的导航控件：和三维页的 MapNav 同一套外观（深色玻璃、竖排），放大、缩小、指北（地图被转过时才出现）、回到初始视角。
 * 连点放大按钮时按「上一次的目标级别」累加，不会因为动画还没走完而少放大一级（Mapbox NavigationControl 的手感）。
 */
import { HomeOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Tooltip } from 'antd';
import type Map from 'ol/Map';
import { useEffect, useState } from 'react';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** 动画中的目标级别：连按时在它的基础上再加减 */
const pendingZoom = new WeakMap<Map, number>();

export const zoomMapBy = (map: Map, delta: number) => {
  const view = map.getView();
  const current = view.getZoom();
  if (current === undefined) return;
  const pending = view.getAnimating() ? pendingZoom.get(map) : undefined;
  const target = view.getConstrainedZoom((pending ?? current) + delta) ?? current + delta;
  if (view.getAnimating()) view.cancelAnimations();
  pendingZoom.set(map, target);
  view.animate({ zoom: target, duration: reducedMotion() ? 0 : 250 }, () => pendingZoom.delete(map));
};

export function OlNav({ map, onHome }: { map: Map | undefined; onHome: () => void }) {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const [rotation, setRotation] = useState(0);

  // 只在转角真正变了才 setState（平移、缩放不会触发）
  useEffect(() => {
    if (!map) return undefined;
    const view = map.getView();
    const sync = () => setRotation(view.getRotation());
    sync();
    view.on('change:rotation', sync);
    return () => view.un('change:rotation', sync);
  }, [map]);

  const rotated = Math.abs(rotation) > 1e-3;
  return (
    <div className="map-nav ol-wb-nav" role="group" aria-label={t('mapNav.group')}>
      <Tooltip placement="left" title={t('mapNav.zoomIn')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.zoomIn')}
          onClick={() => map && zoomMapBy(map, 1)}
        >
          <PlusOutlined />
        </button>
      </Tooltip>
      <Tooltip placement="left" title={t('mapNav.zoomOut')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.zoomOut')}
          onClick={() => map && zoomMapBy(map, -1)}
        >
          <MinusOutlined />
        </button>
      </Tooltip>
      <span className="map-nav-sep" aria-hidden />
      {rotated && (
        <Tooltip placement="left" title={t('ol.nav.north')}>
          <button
            type="button"
            className="map-nav-btn"
            aria-label={t('ol.nav.north')}
            data-active
            onClick={() => map?.getView().animate({ rotation: 0, duration: reducedMotion() ? 0 : 300 })}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden
              style={{ transform: `rotate(${(rotation * 180) / Math.PI}deg)` }}
            >
              <path d="M12 2.5 16 12h-8z" fill="#ff4d4f" />
              <path d="M12 21.5 8 12h8z" fill="currentColor" opacity="0.75" />
            </svg>
          </button>
        </Tooltip>
      )}
      <Tooltip placement="left" title={t('mapNav.home')}>
        <button type="button" className="map-nav-btn" aria-label={t('mapNav.home')} onClick={onHome}>
          <HomeOutlined />
        </button>
      </Tooltip>
    </div>
  );
}
