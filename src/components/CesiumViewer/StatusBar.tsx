import { useIntl } from '@umijs/max';
import { Tooltip } from 'antd';
import * as Cesium from 'cesium';
import { useEffect, useState } from 'react';
import { formatAltitude, formatHeading, formatLatLon, formatPitch, niceScale } from './hudFormat';

type CameraReadout = { heading: number; pitch: number; height: number; scale?: { px: number; label: string } };

/** 屏幕中心一像素对应的地面米数；视线没落在地球上（看天）时返回 NaN */
const metersPerPixelAtCenter = (viewer: Cesium.Viewer) => {
  const { scene } = viewer;
  const { clientWidth: width, clientHeight: height } = scene.canvas;
  if (!width || !height) return Number.NaN;
  const y = Math.round(height / 2);
  const x = Math.round(width / 2);
  const a = scene.camera.getPickRay(new Cesium.Cartesian2(x, y));
  const b = scene.camera.getPickRay(new Cesium.Cartesian2(x + 1, y));
  const pa = a && scene.globe.pick(a, scene);
  const pb = b && scene.globe.pick(b, scene);
  if (!pa || !pb) return Number.NaN;
  const geodesic = new Cesium.EllipsoidGeodesic(
    scene.globe.ellipsoid.cartesianToCartographic(pa),
    scene.globe.ellipsoid.cartesianToCartographic(pb),
  );
  return geodesic.surfaceDistance;
};

/** 回正北：绕屏幕中心的地面点转到航向 0，保持俯仰与距离（专业软件「指北」的惯例，而不是原地转头） */
const resetNorth = (viewer: Cesium.Viewer) => {
  const { scene, camera } = viewer;
  const center = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
  const ray = camera.getPickRay(center);
  const target = ray && scene.globe.pick(ray, scene);
  if (!target || scene.mode !== Cesium.SceneMode.SCENE3D) {
    // 2D / 哥伦布视图下 positionWC 是投影坐标而不是 ECEF，直接交给 flyTo 会被再投影一次、飞错地方；
    // 用地理坐标重建目的地，原地只把航向转回 0
    const here = camera.positionCartographic;
    camera.flyTo({
      destination: Cesium.Cartesian3.fromRadians(here.longitude, here.latitude, here.height),
      orientation: { heading: 0, pitch: camera.pitch, roll: 0 },
      duration: 0.6,
    });
    return;
  }
  const range = Cesium.Cartesian3.distance(camera.positionWC, target);
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 0), {
    offset: new Cesium.HeadingPitchRange(0, camera.pitch, range),
    duration: 0.6,
  });
};

/**
 * 六场景统一的底部状态栏（对标 ArcGIS Pro / QGIS / Cesium for Unreal 编辑器的状态栏口径）：
 * 左侧是相机仪表——可点击回正北的罗盘、比例尺、航向/俯仰/高度；右侧是光标读数——纬经度、MGRS、
 * 坐标系与经纬网格开关。取代此前的 cesium-navigation-es6：它的罗盘固定在 right:0/top:100px，
 * 被右列面板整块盖住；比例尺压在左下图例底下，两件仪表在六页里实际都看不到。
 */
export const SceneStatusBar = ({
  viewer,
  graticuleOn,
  onToggleGraticule,
  toMgrs,
}: {
  viewer: Cesium.Viewer | null;
  graticuleOn: boolean;
  onToggleGraticule: () => void;
  toMgrs: (lng: number, lat: number) => string;
}) => {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const [camera, setCamera] = useState<CameraReadout>();
  const [cursor, setCursor] = useState<{ latLon: string; mgrs: string }>();

  // 相机仪表：postRender 节流到 ~8 Hz，只在读数变化时 setState
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return undefined;
    let last = 0;
    let lastKey = '';
    const remove = viewer.scene.postRender.addEventListener(() => {
      const now = performance.now();
      if (now - last < 120 || viewer.isDestroyed()) return;
      last = now;
      const cam = viewer.camera;
      const carto = cam.positionCartographic;
      if (!carto) return;
      const heading = Cesium.Math.toDegrees(cam.heading);
      const pitch = Cesium.Math.toDegrees(cam.pitch);
      const scale = niceScale(metersPerPixelAtCenter(viewer), 88);
      const key = `${heading.toFixed(0)}|${pitch.toFixed(0)}|${Math.round(carto.height)}|${scale?.label}|${scale?.px.toFixed(0)}`;
      if (key === lastKey) return;
      lastKey = key;
      setCamera({ heading, pitch, height: carto.height, scale: scale && { px: scale.px, label: scale.label } });
    });
    return () => remove();
  }, [viewer]);

  // 光标读数：鼠标所在地面点（十进制度 + MGRS），rAF 节流；移出地球时清空
  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return undefined;
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    let raf = 0;
    handler.setInputAction((movement: { endPosition: Cesium.Cartesian2 }) => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        if (viewer.isDestroyed()) return;
        const cartesian = viewer.camera.pickEllipsoid(movement.endPosition, viewer.scene.globe.ellipsoid);
        if (!cartesian) {
          setCursor(undefined);
          return;
        }
        const carto = Cesium.Cartographic.fromCartesian(cartesian);
        const lng = Cesium.Math.toDegrees(carto.longitude);
        const lat = Cesium.Math.toDegrees(carto.latitude);
        let mgrs = '';
        try {
          mgrs = toMgrs(lng, lat);
        } catch {
          mgrs = '';
        }
        setCursor({ latLon: formatLatLon(lat, lng), mgrs });
      });
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      handler.destroy();
    };
  }, [viewer, toMgrs]);

  const heading = camera?.heading ?? 0;

  return (
    <div className="scene-statusbar" data-testid="scene-statusbar">
      <div className="scene-statusbar-group">
        <Tooltip title={t('cesium.hud.resetNorth')}>
          <button
            type="button"
            className="scene-compass"
            aria-label={t('cesium.hud.resetNorth')}
            disabled={!viewer}
            onClick={() => viewer && !viewer.isDestroyed() && resetNorth(viewer)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" style={{ transform: `rotate(${-heading}deg)` }}>
              <circle cx="12" cy="12" r="10.5" fill="none" stroke="currentColor" strokeOpacity="0.35" />
              <path d="M12 3 L15.2 12 L12 10.6 L8.8 12 Z" fill="#ff4d4f" />
              <path d="M12 21 L8.8 12 L12 13.4 L15.2 12 Z" fill="currentColor" fillOpacity="0.55" />
            </svg>
          </button>
        </Tooltip>
        {camera?.scale && (
          <span className="scene-scale" aria-label={t('cesium.hud.scale')}>
            <span className="scene-scale-bar" style={{ width: Math.round(camera.scale.px) }} />
            <span className="scene-scale-label">{camera.scale.label}</span>
          </span>
        )}
        {camera && (
          <>
            <span className="scene-readout">
              <span className="scene-readout-key">HDG</span>
              {formatHeading(camera.heading)}
            </span>
            <span className="scene-readout scene-readout-optional">
              <span className="scene-readout-key">PIT</span>
              {formatPitch(camera.pitch)}
            </span>
            <span className="scene-readout">
              <span className="scene-readout-key">ALT</span>
              {formatAltitude(camera.height)}
            </span>
          </>
        )}
      </div>
      <div className="scene-statusbar-group scene-statusbar-cursor">
        <span className="scene-readout" data-testid="scene-coords">
          {cursor ? cursor.latLon : <span className="scene-readout-key">{t('cesium.hud.cursorIdle')}</span>}
        </span>
        {cursor?.mgrs && (
          <span className="scene-readout scene-readout-optional">
            <span className="scene-readout-key">MGRS</span>
            {cursor.mgrs}
          </span>
        )}
        <span className="scene-readout scene-readout-optional scene-readout-key">WGS 84</span>
        <Tooltip title={t('cesium.hud.graticule')}>
          <button
            type="button"
            aria-label={t('cesium.hud.graticule')}
            aria-pressed={graticuleOn}
            className={`scene-grid-toggle${graticuleOn ? ' is-on' : ''}`}
            onClick={onToggleGraticule}
          >
            #
          </button>
        </Tooltip>
      </div>
    </div>
  );
};
