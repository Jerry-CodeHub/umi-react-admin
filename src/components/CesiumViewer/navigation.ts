/**
 * 三维页共用的镜头操作：平滑放大缩小、回正北、回初始视角、键盘与双击。
 *
 * 做法参考 Google Earth、Mapbox GL 的导航控件与 Cesium 自带 ScreenSpaceCameraController 的手感：
 * - 按钮和键盘缩放不是瞬移，而是 0.3 秒缓动飞到屏幕中心对准的地面点的一半距离（或两倍），
 *   与滚轮缩放同一种「朝着看的地方推近」的感觉；
 * - 双击朝鼠标下的地面点推近一半（Google 地图的习惯），Shift + 双击拉远；
 * - 指北针点一下：保持看着的地面点不动，镜头转回正北；再点一下回到正俯视；
 * - 镜头高度设上下限，不会钻进地面或飞出地球之外看不见业务数据。
 */
import * as Cesium from 'cesium';

/** 离地最近 60 米（街区里看清船和基站），最远 3 万公里（整个地球仍在画面里） */
export const MIN_ZOOM_M = 60;
export const MAX_ZOOM_M = 30_000_000;
const ZOOM_FLIGHT_SEC = 0.3;
const TURN_FLIGHT_SEC = 0.5;

export interface HomePose {
  destination: Cesium.Cartesian3;
  orientation: { heading: number; pitch: number; roll: number };
}

const homes = new WeakMap<Cesium.Viewer, HomePose>();
/** 每个 Viewer 的镜头高度上限（区域场景按初始高度封顶） */
const maxHeights = new WeakMap<Cesium.Viewer, number>();

/** 每个 Viewer 的「正在操作镜头」状态：按住鼠标拖、滚轮刚滚过 */
const navigating = new WeakMap<Cesium.Viewer, { pressed: boolean; wheelUntil: number }>();

/**
 * 用户是否正在拖动或滚轮缩放。悬停拾取（scene.pick 要额外画一遍拾取帧）在这期间跳过：
 * 测量里拖动时一半以上的主线程时间花在逐帧拾取上，而拖动地图时本来也不需要悬停高亮
 * （Google 地图、Mapbox 拖动时同样不出悬停卡片）。松手后下一次移动鼠标恢复。
 */
export const isNavigating = (viewer: Cesium.Viewer) => {
  const state = navigating.get(viewer);
  return Boolean(state && (state.pressed || performance.now() < state.wheelUntil));
};

/** 双击缩放的开关：画多边形、测距要用双击收口的工具打开时关掉 */
const doubleClickOff = new WeakSet<Cesium.Viewer>();
export const setDoubleClickZoom = (viewer: Cesium.Viewer, enabled: boolean) => {
  if (enabled) doubleClickOff.delete(viewer);
  else doubleClickOff.add(viewer);
};

/** 动态分辨率：拖动时帧太慢就临时降低出图分辨率，停下来 0.3 秒后恢复（Google Earth 的交互降级做法） */
const SLOW_FRAME_MS = 25;
const DRAFT_SCALE = 0.7;
const RESTORE_DELAY_MS = 300;

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const flightSec = (sec: number) => (reducedMotion() ? 0 : sec);

/** 屏幕上某点对准的地面点；对着太空时返回 undefined */
export const groundAt = (viewer: Cesium.Viewer, windowPos: Cesium.Cartesian2) => {
  const { scene, camera } = viewer;
  const ray = camera.getPickRay(windowPos);
  const onGlobe = ray ? scene.globe.pick(ray, scene) : undefined;
  return onGlobe ?? camera.pickEllipsoid(windowPos, scene.globe.ellipsoid) ?? undefined;
};

const screenCenter = (viewer: Cesium.Viewer) => {
  const canvas = viewer.scene.canvas as HTMLCanvasElement;
  return new Cesium.Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2);
};

const currentOrientation = (camera: Cesium.Camera) => ({
  heading: camera.heading,
  pitch: camera.pitch,
  roll: camera.roll,
});

/**
 * 朝某个屏幕点缩放：factor < 1 推近（0.5 = 距离减半），> 1 拉远。
 * 镜头沿「镜头 → 地面点」连线移动，朝向不变，所以鼠标下的地物留在原处。
 */
export const zoomToward = (viewer: Cesium.Viewer, factor: number, windowPos?: Cesium.Cartesian2) => {
  if (viewer.isDestroyed()) return;
  const { camera } = viewer;
  const target = groundAt(viewer, windowPos ?? screenCenter(viewer));
  const position = camera.positionWC;
  const height = camera.positionCartographic.height;
  // 对着太空（看地平线以上）时没有地面点：沿视线方向按高度推拉
  const anchor =
    target ??
    Cesium.Cartesian3.add(
      position,
      Cesium.Cartesian3.multiplyByScalar(camera.directionWC, height, new Cesium.Cartesian3()),
      new Cesium.Cartesian3(),
    );
  const toAnchor = Cesium.Cartesian3.subtract(anchor, position, new Cesium.Cartesian3());
  const distance = Cesium.Cartesian3.magnitude(toAnchor);
  if (!(distance > 0)) return;
  // 用高度换算上下限：推近后离地不低于 MIN_ZOOM_M，拉远后不高于 MAX_ZOOM_M
  const maxHeight = maxHeights.get(viewer) ?? MAX_ZOOM_M;
  const ratio = Math.min(Math.max(factor, MIN_ZOOM_M / Math.max(height, 1)), maxHeight / Math.max(height, 1));
  const move = distance * (1 - ratio);
  const destination = Cesium.Cartesian3.add(
    position,
    Cesium.Cartesian3.multiplyByScalar(Cesium.Cartesian3.normalize(toAnchor, toAnchor), move, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  camera.cancelFlight();
  camera.flyTo({
    destination,
    orientation: currentOrientation(camera),
    duration: flightSec(ZOOM_FLIGHT_SEC),
    easingFunction: Cesium.EasingFunction.QUADRATIC_OUT,
  });
};

/**
 * 回正北：绕屏幕中心对准的地面点转，地面点不动。已经朝北时再按一次则改成正俯视。
 */
export const resetNorth = (viewer: Cesium.Viewer) => {
  if (viewer.isDestroyed()) return;
  const { camera } = viewer;
  const target = groundAt(viewer, screenCenter(viewer));
  const north = Math.abs(Cesium.Math.negativePiToPi(camera.heading)) < Cesium.Math.toRadians(1);
  const pitch = north ? -Cesium.Math.PI_OVER_TWO : camera.pitch;
  camera.cancelFlight();
  if (!target) {
    camera.flyTo({
      destination: camera.positionWC.clone(),
      orientation: { heading: 0, pitch, roll: 0 },
      duration: flightSec(TURN_FLIGHT_SEC),
    });
    return;
  }
  const range = Cesium.Cartesian3.distance(camera.positionWC, target);
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 0), {
    offset: new Cesium.HeadingPitchRange(0, pitch, range),
    duration: flightSec(TURN_FLIGHT_SEC),
  });
};

/** 记住本页的定妆镜头，回初始视角时飞回这里（而不是 Cesium 默认的整个美洲） */
export const setHomePose = (viewer: Cesium.Viewer, pose: HomePose) => homes.set(viewer, pose);

export const flyHome = (viewer: Cesium.Viewer) => {
  if (viewer.isDestroyed()) return;
  const pose = homes.get(viewer);
  viewer.camera.cancelFlight();
  if (!pose) {
    viewer.camera.flyHome(flightSec(1));
    return;
  }
  viewer.camera.flyTo({
    destination: pose.destination,
    orientation: pose.orientation,
    duration: flightSec(1.2),
    easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
  });
};

/** 方向键平移：按当前高度走画面宽度的 1/6，沿地面的东西、前后方向（倾斜视角也不会钻进地里） */
export const panBy = (viewer: Cesium.Viewer, dx: number, dy: number) => {
  if (viewer.isDestroyed()) return;
  const { camera } = viewer;
  const height = Math.max(camera.positionCartographic.height, MIN_ZOOM_M);
  const step = height * 0.35;
  const up = viewer.scene.globe.ellipsoid.geodeticSurfaceNormal(camera.positionWC, new Cesium.Cartesian3());
  // 视线在地面上的投影 = 「前」；右方向本身就近似水平
  const forward = Cesium.Cartesian3.subtract(
    camera.directionWC,
    Cesium.Cartesian3.multiplyByScalar(up, Cesium.Cartesian3.dot(camera.directionWC, up), new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  // 正俯视时视线投影为零，改用镜头的「上」方向当作前
  if (Cesium.Cartesian3.magnitude(forward) < 1e-3) Cesium.Cartesian3.clone(camera.upWC, forward);
  Cesium.Cartesian3.normalize(forward, forward);
  const right = Cesium.Cartesian3.cross(forward, up, new Cesium.Cartesian3());
  Cesium.Cartesian3.normalize(right, right);
  const offset = Cesium.Cartesian3.add(
    Cesium.Cartesian3.multiplyByScalar(right, dx * step, new Cesium.Cartesian3()),
    Cesium.Cartesian3.multiplyByScalar(forward, dy * step, new Cesium.Cartesian3()),
    new Cesium.Cartesian3(),
  );
  camera.cancelFlight();
  camera.flyTo({
    destination: Cesium.Cartesian3.add(camera.positionWC, offset, new Cesium.Cartesian3()),
    orientation: currentOrientation(camera),
    duration: flightSec(0.25),
    easingFunction: Cesium.EasingFunction.QUADRATIC_OUT,
  });
};

/**
 * 键盘：+ / = 放大，- 缩小，方向键平移，N 回正北，0 或 Home 回初始视角。
 * 只在地图获得焦点时生效（点一下地图或用 Tab 切到它），不抢输入框里的按键。
 */
export const handleNavKey = (viewer: Cesium.Viewer, event: KeyboardEvent | React.KeyboardEvent) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  switch (event.key) {
    case '+':
    case '=':
      zoomToward(viewer, 0.5);
      return true;
    case '-':
    case '_':
      zoomToward(viewer, 2);
      return true;
    case 'ArrowLeft':
      panBy(viewer, -1, 0);
      return true;
    case 'ArrowRight':
      panBy(viewer, 1, 0);
      return true;
    case 'ArrowUp':
      panBy(viewer, 0, 1);
      return true;
    case 'ArrowDown':
      panBy(viewer, 0, -1);
      return true;
    case 'n':
    case 'N':
      resetNorth(viewer);
      return true;
    case '0':
    case 'Home':
      flyHome(viewer);
      return true;
    default:
      return false;
  }
};

/**
 * 给 Viewer 装上统一的镜头手感，返回解绑函数：
 * - 镜头高度上下限、惯性；
 * - 双击推近（Shift 拉远），替换 Cesium 默认的「双击跟踪实体」；
 * - 工具栏里的主页按钮改为飞回本页初始视角。
 */
export const installNavigation = (viewer: Cesium.Viewer, { maxHeight = MAX_ZOOM_M }: { maxHeight?: number } = {}) => {
  // 单测里的 Viewer 替身只有部分对象：缺什么就跳过什么
  const controller = viewer.scene?.screenSpaceCameraController as Cesium.ScreenSpaceCameraController | undefined;
  maxHeights.set(viewer, maxHeight);
  if (controller) {
    controller.minimumZoomDistance = MIN_ZOOM_M;
    // 区域场景（洛杉矶盆地、港区）按本页初始高度封顶：再往外拉只会把斜着的镜头拉到地平线以上，
    // 画面里只剩星空，鼠标拖不住任何地面，看起来像地图坏了
    controller.maximumZoomDistance = maxHeight;
    // 惯性略收：默认 0.8/0.9 松手后滑得太久，在小区域业务图上容易「飘」过目标
    controller.inertiaSpin = 0.85;
    controller.inertiaTranslate = 0.85;
    controller.inertiaZoom = 0.7;
  }

  const widgetHandler = viewer.cesiumWidget?.screenSpaceEventHandler;
  const onDoubleClick = (shift: boolean) => (event: Cesium.ScreenSpaceEventHandler.PositionedEvent) => {
    if (!doubleClickOff.has(viewer)) zoomToward(viewer, shift ? 2 : 0.5, event.position);
  };
  widgetHandler?.setInputAction(onDoubleClick(false), Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  widgetHandler?.setInputAction(
    onDoubleClick(true),
    Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK,
    Cesium.KeyboardEventModifier.SHIFT,
  );

  // 拖动与滚轮状态（悬停拾取据此暂停）+ 动态分辨率
  const state = { pressed: false, wheelUntil: 0 };
  navigating.set(viewer, state);
  const canvas = viewer.scene?.canvas as HTMLCanvasElement | undefined;
  let fullScale: number | undefined;
  let lastFrame = 0;
  let slowFrames = 0;
  let restoreTimer = 0;
  const draft = () => {
    window.clearTimeout(restoreTimer);
    if (fullScale !== undefined || viewer.isDestroyed()) return;
    fullScale = viewer.resolutionScale;
    viewer.resolutionScale = fullScale * DRAFT_SCALE;
  };
  const scheduleRestore = () => {
    window.clearTimeout(restoreTimer);
    restoreTimer = window.setTimeout(() => {
      if (isNavigating(viewer)) {
        scheduleRestore();
        return;
      }
      slowFrames = 0;
      if (fullScale === undefined || viewer.isDestroyed()) return;
      viewer.resolutionScale = fullScale;
      fullScale = undefined;
      viewer.scene.requestRender();
    }, RESTORE_DELAY_MS);
  };
  const onPostRender = () => {
    const now = performance.now();
    const gap = now - lastFrame;
    lastFrame = now;
    // 隔了很久的一帧是空闲后恢复渲染，不算慢帧
    if (!isNavigating(viewer) || gap > 1500) return;
    slowFrames = gap > SLOW_FRAME_MS ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames >= 4) draft();
  };
  const removePostRender = viewer.scene?.postRender?.addEventListener?.(onPostRender);
  const onDown = (event: PointerEvent) => {
    if (event.button === 0 || event.button === 1 || event.button === 2) state.pressed = true;
  };
  const onUp = () => {
    if (!state.pressed) return;
    state.pressed = false;
    scheduleRestore();
  };
  const onWheel = () => {
    state.wheelUntil = performance.now() + 250;
    scheduleRestore();
  };
  canvas?.addEventListener?.('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
  canvas?.addEventListener?.('wheel', onWheel, { capture: true, passive: true });

  // 兜底：一次操作结束后屏幕中心对着太空（倾斜视角拉远、或拖过了地平线），把镜头扶正成俯视同一处，
  // 而不是把用户留在一片星空里（Google Earth 拉远时也会自动减小倾角）
  const onMoveEnd = () => {
    if (viewer.isDestroyed() || isNavigating(viewer)) return;
    if (groundAt(viewer, screenCenter(viewer))) return;
    const carto = viewer.camera.positionCartographic;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, Math.min(carto.height, maxHeight)),
      orientation: { heading: viewer.camera.heading, pitch: -Cesium.Math.PI_OVER_TWO, roll: 0 },
      duration: flightSec(0.6),
      easingFunction: Cesium.EasingFunction.QUADRATIC_IN_OUT,
    });
  };
  const removeMoveEnd = viewer.camera?.moveEnd?.addEventListener?.(onMoveEnd);

  const homeCommand = viewer.homeButton?.viewModel?.command as
    { beforeExecute?: Cesium.Event; afterExecute?: Cesium.Event } | undefined;
  const removeHome = homeCommand?.beforeExecute?.addEventListener((info: { cancel: boolean }) => {
    info.cancel = true;
    flyHome(viewer);
  });

  return () => {
    removeHome?.();
    removeMoveEnd?.();
    window.clearTimeout(restoreTimer);
    canvas?.removeEventListener?.('pointerdown', onDown, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    canvas?.removeEventListener?.('wheel', onWheel, true);
    navigating.delete(viewer);
    if (viewer.isDestroyed()) return;
    removePostRender?.();
    widgetHandler?.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
    widgetHandler?.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK, Cesium.KeyboardEventModifier.SHIFT);
  };
};
