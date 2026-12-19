// @vitest-environment jsdom
import * as Cesium from 'cesium';
import { describe, expect, it, vi } from 'vitest';
import {
  MIN_ZOOM_M,
  handleNavKey,
  installNavigation,
  isNavigating,
  setDoubleClickZoom,
  zoomToward,
} from './navigation';

/** 镜头停在 (0, 0) 正上方 height 米处、正俯视的 Viewer 替身；地面点 = 星下点 */
const fakeViewer = (height: number) => {
  const ground = Cesium.Cartesian3.fromDegrees(0, 0, 0);
  const position = Cesium.Cartesian3.fromDegrees(0, 0, height);
  const direction = Cesium.Cartesian3.normalize(
    Cesium.Cartesian3.subtract(ground, position, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  const flyTo = vi.fn();
  const camera = {
    positionWC: position,
    directionWC: direction,
    upWC: Cesium.Cartesian3.UNIT_Z,
    positionCartographic: { height },
    heading: 0,
    pitch: -Cesium.Math.PI_OVER_TWO,
    roll: 0,
    getPickRay: () => undefined,
    pickEllipsoid: () => ground,
    cancelFlight: vi.fn(),
    flyTo,
    flyToBoundingSphere: vi.fn(),
    flyHome: vi.fn(),
  };
  const viewer = {
    isDestroyed: () => false,
    camera,
    scene: { canvas: { clientWidth: 800, clientHeight: 600 }, globe: { ellipsoid: Cesium.Ellipsoid.WGS84 } },
  } as unknown as Cesium.Viewer;
  return { viewer, flyTo, ground };
};

const key = (k: string, ctrlKey = false) =>
  ({ key: k, ctrlKey, altKey: false, metaKey: false }) as unknown as KeyboardEvent;

const landedHeight = (flyTo: ReturnType<typeof vi.fn>) => {
  const { destination } = flyTo.mock.calls[0][0] as { destination: Cesium.Cartesian3 };
  return Cesium.Cartographic.fromCartesian(destination).height;
};

describe('map navigation', () => {
  it('zooms toward the ground point by the given factor and keeps the camera orientation', () => {
    const { viewer, flyTo } = fakeViewer(10_000);
    zoomToward(viewer, 0.5);
    expect(landedHeight(flyTo)).toBeCloseTo(5_000, -1);
    expect(flyTo.mock.calls[0][0].orientation).toEqual({ heading: 0, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 });
  });

  it('never zooms closer than the minimum height', () => {
    const { viewer, flyTo } = fakeViewer(100);
    zoomToward(viewer, 0.1);
    expect(landedHeight(flyTo)).toBeGreaterThanOrEqual(MIN_ZOOM_M - 1);
  });

  it('maps keys to zoom and ignores keys it does not own', () => {
    const { viewer, flyTo } = fakeViewer(10_000);
    expect(handleNavKey(viewer, key('-'))).toBe(true);
    expect(landedHeight(flyTo)).toBeCloseTo(20_000, -1);
    expect(handleNavKey(viewer, key('a'))).toBe(false);
    expect(handleNavKey(viewer, key('+', true))).toBe(false);
  });

  it('reports no navigation for a viewer without listeners and accepts double-click toggles', () => {
    const { viewer } = fakeViewer(10_000);
    expect(isNavigating(viewer)).toBe(false);
    expect(() => setDoubleClickZoom(viewer, false)).not.toThrow();
  });

  it('caps zoom-out at the scene height limit (regional scenes no longer zoom out into space)', () => {
    const { viewer, flyTo } = fakeViewer(200_000);
    const controller = { minimumZoomDistance: 0, maximumZoomDistance: 0 };
    (viewer.scene as unknown as { screenSpaceCameraController: unknown }).screenSpaceCameraController = controller;
    const remove = installNavigation(viewer, { maxHeight: 300_000 });
    expect(controller.maximumZoomDistance).toBe(300_000);
    zoomToward(viewer, 4);
    expect(landedHeight(flyTo)).toBeLessThanOrEqual(300_001);
    remove();
  });

  it('turns the camera straight down when a move ends looking into space', () => {
    const { viewer, flyTo } = fakeViewer(50_000);
    let onMoveEnd: (() => void) | undefined;
    const camera = viewer.camera as unknown as Record<string, unknown>;
    camera.moveEnd = { addEventListener: (fn: () => void) => ((onMoveEnd = fn), () => undefined) };
    camera.pickEllipsoid = () => undefined;
    camera.positionCartographic = Cesium.Cartographic.fromDegrees(-118.2, 34, 50_000);
    const remove = installNavigation(viewer, { maxHeight: 300_000 });
    onMoveEnd?.();
    expect(flyTo).toHaveBeenCalledTimes(1);
    expect(flyTo.mock.calls[0][0].orientation.pitch).toBeCloseTo(-Cesium.Math.PI_OVER_TWO);
    remove();
  });
});
