/**
 * 二维地图的缩放控件：放大、缩小、回到初始视角，竖排深色玻璃按钮。
 * 外观直接复用三维页 MapNav 的 .map-nav / .map-nav-btn（workbench.css），两种地图手感和长相一致；
 * 二维地图不能旋转倾斜，所以没有指北针。
 */
import { HomeOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Tooltip } from 'antd';
import { memo, type RefObject } from 'react';

export interface MapActions {
  zoomBy: (delta: number) => void;
  home: () => void;
}

export const TacMapNav = memo(function TacMapNav({ actions }: { actions: { current?: MapActions } }) {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  return (
    <div className="map-nav" role="group" aria-label={t('mapNav.group')}>
      <Tooltip placement="left" title={t('mapNav.zoomIn')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.zoomIn')}
          onClick={() => actions.current?.zoomBy(1)}
        >
          <PlusOutlined />
        </button>
      </Tooltip>
      <Tooltip placement="left" title={t('mapNav.zoomOut')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.zoomOut')}
          onClick={() => actions.current?.zoomBy(-1)}
        >
          <MinusOutlined />
        </button>
      </Tooltip>
      <span className="map-nav-sep" aria-hidden />
      <Tooltip placement="left" title={t('mapNav.home')}>
        <button
          type="button"
          className="map-nav-btn"
          aria-label={t('mapNav.home')}
          onClick={() => actions.current?.home()}
        >
          <HomeOutlined />
        </button>
      </Tooltip>
    </div>
  );
});

/** 地图获得焦点时的键盘缩放：+ / = 放大，- / _ 缩小，0 回到初始视角（与三维页一致）。返回 true 表示已处理 */
export const handleZoomKey = (event: KeyboardEvent, actions: MapActions) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.key === '+' || event.key === '=') actions.zoomBy(1);
  else if (event.key === '-' || event.key === '_') actions.zoomBy(-1);
  else if (event.key === '0') actions.home();
  else return false;
  event.preventDefault();
  return true;
};

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** 地图容器 + 缩放按钮：容器可获得焦点（键盘操作地图），说明文字给读屏 */
export function TacMapFrame({
  elRef,
  actions,
}: {
  elRef: RefObject<HTMLDivElement | null>;
  actions: { current?: MapActions };
}) {
  const intl = useIntl();
  return (
    <>
      <div
        ref={elRef}
        className="tac-map absolute inset-0"
        tabIndex={0}
        role="application"
        aria-label={intl.formatMessage({ id: 'tac.map.keys' })}
      />
      <TacMapNav actions={actions} />
    </>
  );
}
