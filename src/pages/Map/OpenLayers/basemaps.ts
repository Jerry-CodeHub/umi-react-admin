/**
 * OpenLayers 页底图（无需任何 Key）：
 * - light / dark：CARTO Positron / Dark Matter，OSM 数据、为数据叠加设计的低饱和底图——业务点位才是主角。
 *   此前用原色 OSM 瓦片，暗色主题靠 CSS 反色滤镜，绿地变紫、水体变橙，状态色在杂色底上很难分辨。
 * - osm：OSM 标准样式，保留作为「需要看路名、地物」时的切换项，也是 CARTO 不可达时的兜底。
 * 两家均要求署名（© OpenStreetMap contributors / © CARTO），由瓦片源 attributions 交给地图右下角的署名控件。
 */
import OSM from 'ol/source/OSM';
import XYZ from 'ol/source/XYZ';
import type { Basemap } from './viewState';

const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const CARTO_ATTRIBUTION = '© <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>';

export const createBasemapSource = (basemap: Basemap) => {
  if (basemap === 'osm') return new OSM({ attributions: OSM_ATTRIBUTION });
  // 高清屏取 @2x 瓦片（512px 图块、256px 显示），文字与海岸线不再发虚
  const retina = typeof window !== 'undefined' && window.devicePixelRatio > 1;
  const style = basemap === 'dark' ? 'dark_all' : 'light_all';
  return new XYZ({
    url: `https://{a-d}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}${retina ? '@2x' : ''}.png`,
    tilePixelRatio: retina ? 2 : 1,
    attributions: [OSM_ATTRIBUTION, CARTO_ATTRIBUTION],
    maxZoom: 20,
  });
};
