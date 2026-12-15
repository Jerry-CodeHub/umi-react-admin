/**
 * 高德地图：全部监测站按状态着色，点击查看详情。
 * Key 经 AMAP_KEY / AMAP_SECURITY_CODE 环境变量注入（见 config/config.ts define）。
 * 未配置时不加载 SDK；正式部署请申请受来源与配额限制的公开 Web 端 Key。
 * 直接调用 JS API 2.0（不经 @pansy/react-amap：其 Marker 依赖 React 19 已删除的 unmountComponentAtNode）。
 */
import DemoPage from '@/components/DemoPage';
import { markMapRender, perfEnabled } from '@/components/MapPerf/perfStore';
import { DEVICE_STATUS_CSS } from '@/constants/semantic';
import { useApi } from '@/hooks/useApi';
import { useChartTheme } from '@/hooks/useChartTheme';
import { listAllDevices } from '@/services/ops';
import type { Device } from '@/services/types';
import { readBuildGlobal } from '@/utils/buildGlobals';
import { AimOutlined, CloseOutlined } from '@ant-design/icons';
import { load } from '@pansy/amap-api-loader';
import { history, useIntl } from '@umijs/max';
import { Button, Card, Result } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { StationList } from '../components/StationList';
import {
  CoordinatePrecisionNotice,
  StationCard,
  StatusFilterBar,
  StatusLegend,
  type StatusFilter,
} from '../components/StationUi';
import { stepAnomaly } from '../components/stationGeo';

// AMap JS API 2.0 的安全密钥必须在脚本加载前挂到 window（官方约定；未配置时为空串，跳过）
const amapSecurityCode = readBuildGlobal('AMAP_SECURITY_CODE');
if (typeof window !== 'undefined' && amapSecurityCode && !window._AMapSecurityConfig) {
  window._AMapSecurityConfig = { securityJsCode: amapSecurityCode };
}

const CHINA_CENTER: [number, number] = [108.5, 34.5];
const CHINA_ZOOM = 4.6;

export default function Amap() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);
  const { dark } = useChartTheme();
  const { data: devices } = useApi(listAllDevices);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<AMap.Map>(undefined);
  const markersRef = useRef<{ device: Device; marker: AMap.CircleMarker }[]>([]);
  /** 当前画成悬停态的点（只重画它和新悬停的点） */
  const hoverPaintedRef = useRef<{ device: Device; marker: AMap.CircleMarker }>(undefined);
  const [filter, setFilter] = useState<StatusFilter>('all');
  // 地图（含 marker）是异步重建的：重建后必须重放当前过滤，并把 filter effect 的依赖指向
  // 新一代 marker（否则暗色切换重建地图后，已有的状态过滤被静默丢弃）
  const [mapEpoch, setMapEpoch] = useState(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const applyFilter = () => {
    const current = filterRef.current;
    markersRef.current.forEach(({ device, marker }) =>
      current === 'all' || device.status === current ? marker.show() : marker.hide(),
    );
  };
  const [loadError, setLoadError] = useState<string>();
  const [selected, setSelected] = useState<Device>();
  const [hoveredId, setHoveredId] = useState<string>();
  const infoWindowRef = useRef<AMap.InfoWindow>(undefined);
  const missingKeyMessage = t('map.keyRequired');
  // 弹窗 DOM 交给高德定位，内容经 React portal 渲染：留在本组件树里，主题、语言上下文自然继承
  // （此前用 createRoot 单独渲染：脱离 antd 主题，暗色下白底弹窗里是白字，内容看不见）
  const [popupElement] = useState(() => document.createElement('div'));

  useEffect(() => {
    if (!devices || !containerRef.current) return undefined;
    const amapKey = readBuildGlobal('AMAP_KEY');
    if (!amapKey) {
      setLoadError(missingKeyMessage);
      return undefined;
    }
    let disposed = false;
    load({ key: amapKey, version: '2.0' })
      .then((AMapApi) => {
        if (disposed || !containerRef.current) return;
        const map = new AMapApi.Map(containerRef.current, {
          center: CHINA_CENTER,
          zoom: CHINA_ZOOM,
          // 浅色用 whitesmoke（远山黛）：低饱和底图上状态色更醒目，与 OpenLayers 页的 CARTO 浅色底图同一思路
          mapStyle: dark ? 'amap://styles/dark' : 'amap://styles/whitesmoke',
        } as AMap.Map.Options);
        mapRef.current = map;
        // 高德没有逐帧事件：只记首帧（底图加载完成），供 ?perf=1 面板算首屏时间
        if (perfEnabled()) map.on('complete', () => markMapRender('amap', performance.now()));
        // 比例尺与缩放条：高德官方插件，异步加载，失败不影响主图
        AMapApi.plugin(['AMap.Scale', 'AMap.ToolBar'], () => {
          if (disposed) return;
          const { Scale, ToolBar } = AMapApi as unknown as {
            Scale: new (options?: object) => AMap.Control;
            ToolBar: new (options?: object) => AMap.Control;
          };
          map.addControl(new Scale());
          map.addControl(new ToolBar({ position: { left: '12px', top: '12px' } }));
        });
        // isCustom：不要高德自带的白色外框，卡片外观由 antd Card 决定（与 OpenLayers 页一致）
        const infoWindow = new AMapApi.InfoWindow({
          isCustom: true,
          content: popupElement,
          anchor: 'bottom-center',
          offset: new AMapApi.Pixel(0, -10),
        });
        infoWindowRef.current = infoWindow;
        map.on('click', () => {
          infoWindow.close();
          setSelected(undefined);
        });
        markersRef.current = devices.map((device) => {
          const marker = new AMapApi.CircleMarker({
            center: new AMapApi.LngLat(device.lng, device.lat),
            radius: device.status === 'online' ? 5 : 6,
            // 异常站叠在正常站上面（与 OpenLayers 页一致），密集处不被绿点盖住
            zIndex: { online: 10, offline: 11, fault: 12 }[device.status],
            fillColor: DEVICE_STATUS_CSS[device.status],
            fillOpacity: 0.9,
            strokeColor: '#ffffff',
            strokeWeight: 1,
            cursor: 'pointer',
          });
          marker.on('click', () => {
            setSelected(device);
            infoWindow.open(map, [device.lng, device.lat]);
          });
          marker.on('mouseover', () => setHoveredId(device.id));
          marker.on('mouseout', () => setHoveredId(undefined));
          return { device, marker };
        });
        // 一次性批量入图：逐个 map.add 会让 800+ 个覆盖物各触发一次重排与重绘
        map.add(markersRef.current.map(({ marker }) => marker));
        // marker 是异步创建的：filter effect 首轮跑在它之前，这里补一次当前过滤的落地
        applyFilter();
        setMapEpoch((n) => n + 1);
      })
      .catch((error: unknown) => !disposed && setLoadError(error instanceof Error ? error.message : String(error)));
    return () => {
      disposed = true;
      markersRef.current = [];
      hoverPaintedRef.current = undefined;
      infoWindowRef.current = undefined;
      setSelected(undefined);
      mapRef.current?.destroy();
      mapRef.current = undefined;
    };
  }, [devices, dark, popupElement, missingKeyMessage]);

  const closePopup = () => {
    infoWindowRef.current?.close();
    setSelected(undefined);
  };

  // 列表点选 / J、K 巡检：地图飞到站点并打开信息窗（与点 marker 同一条路径）
  const focusDevice = (device: Device) => {
    const map = mapRef.current;
    if (!map) return;
    setSelected(device);
    map.setZoomAndCenter(Math.max(map.getZoom(), 11), [device.lng, device.lat]);
    infoWindowRef.current?.open(map, [device.lng, device.lat]);
  };
  const focusRef = useRef(focusDevice);
  focusRef.current = focusDevice;

  // 记忆化：悬停只改 hoveredId，不能连带重建数组，否则列表会把已滚出视野的选中行又滚回来
  const filtered = useMemo(
    () => (devices ?? []).filter((device) => filter === 'all' || device.status === filter),
    [devices, filter],
  );
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.metaKey || event.ctrlKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? ''))
        return;
      const key = event.key.toLowerCase();
      if (key === 'escape') return closePopup();
      if (key !== 'j' && key !== 'k') return undefined;
      const next = stepAnomaly(filteredRef.current, selectedRef.current?.id, key === 'j' ? 1 : -1);
      if (next) focusRef.current(next);
      return undefined;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 列表悬停：对应 marker 放大描边（高德 CircleMarker 直接改选项，不重建）。
  // 只改「上一个」和「这一个」两个点：此前每次悬停都给全部 800+ 个点 setOptions，
  // 每个都触发一次重绘，鼠标扫过列表或密集点位时整页卡顿
  useEffect(() => {
    const paint = (entry: { device: Device; marker: AMap.CircleMarker } | undefined, on: boolean) =>
      entry?.marker.setOptions({
        radius: on ? 9 : entry.device.status === 'online' ? 5 : 6,
        strokeWeight: on ? 3 : 1,
        strokeColor: on ? '#1677ff' : '#ffffff',
      });
    const next = hoveredId ? markersRef.current.find(({ device }) => device.id === hoveredId) : undefined;
    if (hoverPaintedRef.current !== next) paint(hoverPaintedRef.current, false);
    paint(next, true);
    hoverPaintedRef.current = next;
  }, [hoveredId, mapEpoch]);

  useEffect(() => {
    markersRef.current.forEach(({ device, marker }) =>
      filter === 'all' || device.status === filter ? marker.show() : marker.hide(),
    );
  }, [filter, mapEpoch]);

  // 当前打开的站点被筛掉了：信息窗还悬在空处，一并关掉
  useEffect(() => {
    if (selected && filter !== 'all' && selected.status !== filter) {
      infoWindowRef.current?.close();
      setSelected(undefined);
    }
  }, [filter, selected]);

  return (
    <DemoPage
      descriptionId="page.amap.desc"
      source="src/pages/Map/Amap/index.tsx"
      extra={
        // 地图没加载出来时，过滤和复位都无处生效：不显示，避免「点了没反应」
        loadError ? undefined : (
          <>
            {devices && <StatusFilterBar devices={devices} value={filter} onChange={setFilter} />}
            <Button
              icon={<AimOutlined />}
              disabled={!mapRef.current}
              onClick={() => mapRef.current?.setZoomAndCenter(CHINA_ZOOM, CHINA_CENTER)}
            >
              {t('map.reset')}
            </Button>
          </>
        )
      }
    >
      {/* F12：没有精确坐标权限时明确降级说明，避免粗化后的位置被当成真实定位 */}
      <CoordinatePrecisionNotice devices={devices} />
      <Card styles={{ body: { padding: 0 } }}>
        <div className="flex h-[calc(100vh-280px)] min-h-[480px] overflow-hidden rounded-lg">
          {!loadError && devices && (
            <aside className="hidden w-72 shrink-0 border-r border-[var(--ant-color-split)] md:block">
              <StationList
                devices={filtered}
                selectedId={selected?.id}
                hoveredId={hoveredId}
                onHover={setHoveredId}
                onSelect={focusDevice}
              />
            </aside>
          )}
          <div className="relative min-w-0 flex-1">
            <div ref={containerRef} className="absolute inset-0" />
            {loadError ? (
              // 加载失败时地图区只剩空白画布：原地给出原因和可用的替代地图，而不是页面顶部一条红条 + 下方一大块白
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--ant-color-bg-container)]">
                <Result
                  status="warning"
                  title={t('map.loadFailed', { reason: loadError })}
                  subTitle={t('map.fallbackHint')}
                  extra={
                    <Button type="primary" onClick={() => history.push('/map/openlayers')}>
                      {t('map.gotoOpenlayers')}
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="absolute top-3 right-3 z-10">
                <StatusLegend />
              </div>
            )}
          </div>
        </div>
      </Card>
      {selected &&
        createPortal(
          <Card size="small" className="shadow-lg">
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              className="float-right -mt-1 -mr-1"
              onClick={closePopup}
              aria-label={t('common.close')}
            />
            <StationCard device={selected} />
          </Card>,
          popupElement,
        )}
    </DemoPage>
  );
}
