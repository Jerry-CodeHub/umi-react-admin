/**
 * OpenLayers 页底图（无需任何 Key）：三种外观共用 OSM 标准瓦片，浅色 / 暗色由 CSS 滤镜得到。
 * - light：降饱和、略提亮的 OSM，地物退到背景，状态色成为画面里唯一的彩色；
 * - dark：灰度后反色，得到中性深灰底图（此前直接反色，绿地变紫、水体变橙）；
 * - osm：原色 OSM，需要看地物颜色时用。
 * 没有用 CARTO Positron / Dark Matter：它们现在对未登记的站点返回「API KEY REQUIRED」水印瓦片（HTTP 200，
 * 加载失败检测也发现不了），三个部署环境都无法无 Key 使用。
 * 署名 © OpenStreetMap contributors 由瓦片源交给地图右下角的署名控件。
 */
import OSM from 'ol/source/OSM';

export const createBasemapSource = () => new OSM();
