import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import shp from 'shpjs';
import { fromUrl } from 'geotiff';
import './style.css';

const map = L.map('map', { zoomControl: false, attributionControl: false, worldCopyJump: true, preferCanvas: true, minZoom: 2, maxZoom: 10 });
L.control.zoom({ position: 'bottomright' }).addTo(map);

const CHINA_BOUNDS = [[17, 73], [54, 135]];
const WORLD_BOUNDS = [[-58, -180], [82, 180]];
const LATITUDE_BAND_DEGREES = 5;
const LATITUDE_BAND_COUNT = 180 / LATITUDE_BAND_DEGREES;
let currentExtent = 'china';
let reliefLayer;
let plainLayer;
const layers = {};
const labelLayers = {};
const climateLayers = {};
const searchable = [];
const loadingLayers = new Map();

const layerConfig = {
  countries: { file: '/data/world-countries.zip', style: { color: '#8f6d3c', weight: 0.7, fillColor: '#dfc89a', fillOpacity: 0.08 }, type: '国家或地区' },
  admin1: { file: '/data/world-admin1.zip', style: { color: '#ae9a78', weight: 0.45, fillOpacity: 0 }, type: '一级行政区' },
  chinaProvinces: { file: '/data/china-provinces-cn.geojson', style: { color: '#bf4636', weight: 1.2, fillColor: '#e8a17b', fillOpacity: 0.11 }, type: '中国省级行政区' },
  chinaPrefectures: { file: '/data/china-subdivisions-cn.geojson', style: { color: '#be7169', weight: 0.45, fillOpacity: 0 }, type: '中国下级行政区' },
  rivers: { file: '/data/world-rivers.zip', style: { color: '#287f9d', weight: 1.05 }, type: '河流' },
  lakes: { file: '/data/world-lakes.zip', style: { color: '#4d9ab9', weight: 0.7, fillColor: '#70b8d1', fillOpacity: 0.42 }, type: '湖泊或内海' },
  marine: { file: '/data/world-marine.zip', style: { color: '#6d9caf', weight: 0, fillOpacity: 0 }, type: '海洋或海域' },
  cities: { file: '/data/world-cities.zip', pointToLayer: (feature, latlng) => L.circleMarker(latlng, { radius: 2.8, color: '#3f3025', weight: 0.8, fillColor: '#fff5dc', fillOpacity: 1 }), type: '城市' }
};

const climateConfig = {
  temperature: { file: '/data/wc2.1_10m_bio_1.tif', label: '年均温', min: -25, max: 35, unit: ' C', scale: 1, colors: [[44, 83, 132], [92, 164, 205], [244, 230, 112], [209, 83, 52]] },
  precipitation: { file: '/data/wc2.1_10m_bio_12.tif', label: '年降水', min: 0, max: 3500, unit: ' mm', scale: 1, colors: [[239, 215, 132], [152, 192, 111], [58, 139, 141], [40, 83, 132]] }
};

const labelZoom = { countries: 2, admin1: 4, chinaProvinces: 3, chinaPrefectures: 6, rivers: 5, lakes: 4, marine: 2, cities: 5 };

function makePlainBase() {
  return L.layerGroup([
    L.rectangle([[-90, -180], [90, 180]], { stroke: false, fillColor: '#e5edf0', fillOpacity: 1, interactive: false }),
    L.rectangle([[-90, -180], [90, 180]], { color: '#b9cbd0', weight: 0.45, fill: false, interactive: false })
  ]);
}

function setBasemap(kind) {
  if (reliefLayer) map.removeLayer(reliefLayer);
  if (plainLayer) map.removeLayer(plainLayer);
  map.addLayer(kind === 'relief' ? reliefLayer : plainLayer);
}

function latitudeBandBounds(index) {
  const north = 90 - index * LATITUDE_BAND_DEGREES;
  return [[north - LATITUDE_BAND_DEGREES, -180], [north, 180]];
}

function makeReliefBase() {
  const bands = Array.from({ length: LATITUDE_BAND_COUNT }, (_, index) => L.imageOverlay(
    `/data/relief-strips/relief-${String(index).padStart(2, '0')}.jpg`,
    latitudeBandBounds(index),
    { opacity: 0.95, interactive: false }
  ));
  return L.layerGroup(bands);
}

function englishName(properties = {}) {
  return properties.NAME_EN || properties.name_en || properties.NAME || properties.name || properties.shapeName || properties.NAME_LONG || properties.NAMEASCII || properties.NAMEPAR || properties.SOVEREIGNT || properties.ADM0NAME || 'Unnamed feature';
}

function chineseName(properties = {}) {
  return properties.NAME_ZH || properties.name_zh || properties.name || properties.shapeName || '暂无中文名';
}

function featureName(properties = {}, key = '') {
  return ['chinaProvinces', 'chinaPrefectures'].includes(key) ? chineseName(properties) : englishName(properties);
}

function isChinaCoordinate(position) {
  return position.lat >= 17 && position.lat <= 54 && position.lng >= 73 && position.lng <= 135;
}

function labelName(feature, key, position) {
  const properties = feature.properties || {};
  if (key === 'cities' && isChinaCoordinate(position)) return '';
  return ['chinaProvinces', 'chinaPrefectures'].includes(key) || (['rivers', 'lakes', 'marine'].includes(key) && isChinaCoordinate(position))
    ? chineseName(properties)
    : englishName(properties);
}

function isMajorWater(feature, key) {
  if (!['rivers', 'lakes', 'marine'].includes(key)) return true;
  const name = feature.properties.name_zh || feature.properties.name || feature.properties.label;
  const rank = Number(feature.properties.scalerank ?? 99);
  return Boolean(name) && rank <= 5;
}

function labelMarker(feature, layer, key) {
  if (key === 'admin1' && Number(feature.properties.scalerank ?? 99) > 3) return;
  if (key === 'cities' && Number(feature.properties.SCALERANK ?? 99) > 2) return;
  const [longitude, latitude] = feature.properties.centroid || feature.properties.center || [feature.properties.LABEL_X, feature.properties.LABEL_Y];
  const position = Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
    ? L.latLng(Number(latitude), Number(longitude))
    : (layer.getLatLng ? layer.getLatLng() : layer.getBounds().getCenter());
  const text = labelName(feature, key, position);
  if (!text || text === '暂无中文名' || text === 'Unnamed feature') return;
  if (!isMajorWater(feature, key)) return;
  const className = `map-label map-label-${key}`;
  L.marker(position, {
    interactive: false,
    keyboard: false,
    icon: L.divIcon({ className, html: `<span>${text}</span>`, iconSize: null })
  }).addTo(labelLayers[key]);
}

function updateLabelVisibility() {
  const zoom = map.getZoom();
  Object.entries(labelLayers).forEach(([key, group]) => {
    const checkbox = document.querySelector(`[data-layer="${key}"]`);
    const shouldShow = checkbox?.checked && zoom >= labelZoom[key];
    if (shouldShow && !map.hasLayer(group)) group.addTo(map);
    if (!shouldShow && map.hasLayer(group)) map.removeLayer(group);
  });
}

function infoEntries(properties = {}) {
  const fields = [
    ['行政区划代码', properties.shapeISO || properties.iso_a2 || properties.ADM0_A3 || properties.adm1_code],
    ['所属国家', properties.shapeGroup || properties.ADM0NAME || properties.SOVEREIGNT],
    ['首府', properties.admin || properties.CAPITAL],
    ['人口', properties.POP_MAX || properties.POP_EST],
    ['经纬度', properties.LATITUDE && properties.LONGITUDE ? `${Number(properties.LATITUDE).toFixed(2)}, ${Number(properties.LONGITUDE).toFixed(2)}` : null]
  ];
  return fields.filter(([, value]) => value !== undefined && value !== null && value !== '' && value !== -99);
}

function showFeature(feature, type, key = '') {
  const card = document.querySelector('#feature-card');
  document.querySelector('#feature-type').textContent = type;
  const zh = chineseName(feature.properties);
  const en = englishName(feature.properties);
  document.querySelector('#feature-name').textContent = zh !== '暂无中文名' ? zh : en;
  const english = document.querySelector('#feature-english');
  english.textContent = en !== zh ? `English: ${en}` : '';
  english.classList.toggle('hidden', en === zh);
  document.querySelector('#feature-details').replaceChildren(...infoEntries(feature.properties).flatMap(([key, value]) => {
    const dt = document.createElement('dt'); dt.textContent = key;
    const dd = document.createElement('dd'); dd.textContent = Number.isFinite(value) ? Intl.NumberFormat('zh-CN').format(value) : value;
    return [dt, dd];
  }));
  card.classList.remove('hidden');
}

function addToSearch(feature, layer, type) {
  const name = featureName(feature.properties, layer.options?.mapKey || '');
  if (name !== 'Unnamed feature' && name !== '暂无中文名') searchable.push({ name, layer, type, key: layer.options?.mapKey || '', properties: feature.properties });
}

function interpolateColor(stops, value) {
  const position = Math.max(0, Math.min(1, value)) * (stops.length - 1);
  const index = Math.min(stops.length - 2, Math.floor(position));
  const weight = position - index;
  return stops[index].map((channel, channelIndex) => Math.round(channel + (stops[index + 1][channelIndex] - channel) * weight));
}

function updateClimateLegend(key) {
  const config = climateConfig[key];
  const legend = document.querySelector('#climate-legend');
  legend.querySelector('strong').textContent = config.label;
  legend.querySelector('.gradient').style.background = `linear-gradient(to right, ${config.colors.map(color => `rgb(${color.join(',')})`).join(', ')})`;
  legend.querySelector('.legend-min').textContent = `${config.min}${config.unit}`;
  legend.querySelector('.legend-max').textContent = `${config.max}${config.unit}`;
  legend.classList.remove('hidden');
}

function makeClimateBands(canvas, width, height) {
  const rowsPerBand = height / LATITUDE_BAND_COUNT;
  const bands = [];
  for (let index = 0; index < LATITUDE_BAND_COUNT; index += 1) {
    const bandCanvas = document.createElement('canvas');
    bandCanvas.width = width;
    bandCanvas.height = rowsPerBand;
    bandCanvas.getContext('2d').drawImage(canvas, 0, index * rowsPerBand, width, rowsPerBand, 0, 0, width, rowsPerBand);
    bands.push(L.imageOverlay(bandCanvas.toDataURL('image/png'), latitudeBandBounds(index), { opacity: 0.72, interactive: false }));
  }
  return L.layerGroup(bands);
}

async function loadClimateLayer(key) {
  if (climateLayers[key]) return climateLayers[key];
  const config = climateConfig[key];
  document.querySelector('#status').textContent = `正在渲染${config.label}...`;
  const tiff = await fromUrl(config.file);
  const image = await tiff.getImage();
  const width = 1080;
  const height = 540;
  const [raster] = await image.readRasters({ width, height });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(width, height);
  const nodata = image.getGDALNoData();
  for (let index = 0; index < raster.length; index += 1) {
    const raw = raster[index];
    const offset = index * 4;
    if (!Number.isFinite(raw) || raw === nodata || raw < -1000000) continue;
    const actual = raw * config.scale;
    const color = interpolateColor(config.colors, (actual - config.min) / (config.max - config.min));
    pixels.data[offset] = color[0];
    pixels.data[offset + 1] = color[1];
    pixels.data[offset + 2] = color[2];
    pixels.data[offset + 3] = 178;
  }
  context.putImageData(pixels, 0, 0);
  climateLayers[key] = makeClimateBands(canvas, width, height);
  document.querySelector('#status').textContent = `${config.label}已加载 (${config.min} 至 ${config.max}${config.unit})`;
  return climateLayers[key];
}

async function loadLayer(key) {
  if (layers[key]) return layers[key];
  if (loadingLayers.has(key)) return loadingLayers.get(key);
  const promise = loadLayerData(key);
  loadingLayers.set(key, promise);
  try {
    return await promise;
  } finally {
    loadingLayers.delete(key);
  }
}

async function loadLayerData(key) {
  const config = layerConfig[key];
  document.querySelector('#status').textContent = `正在加载 ${key}...`;
  const response = await fetch(config.file);
  if (!response.ok) throw new Error(`${config.file}: ${response.status}`);
  const geojson = config.file.endsWith('.zip') ? await shp(await response.arrayBuffer()) : await response.json();
  const data = Array.isArray(geojson) ? geojson[0] : geojson;
  labelLayers[key] = L.layerGroup();
  layers[key] = L.geoJSON(data, {
    style: config.style,
    pointToLayer: config.pointToLayer,
    onEachFeature(feature, layer) {
      layer.options.mapKey = key;
      layer.on('click', () => showFeature(feature, config.type, key));
      if (['countries', 'admin1', 'chinaProvinces', 'chinaPrefectures', 'rivers', 'lakes', 'marine', 'cities'].includes(key)) labelMarker(feature, layer, key);
      if (['countries', 'chinaProvinces', 'chinaPrefectures', 'cities'].includes(key)) addToSearch(feature, layer, config.type);
    }
  });
  if (document.querySelector(`[data-layer="${key}"]`).checked) layers[key].addTo(map);
  updateLabelVisibility();
  return layers[key];
}

async function ensureCheckedLayers() {
  const checked = Object.keys(layerConfig).filter(key => document.querySelector(`[data-layer="${key}"]`)?.checked);
  await Promise.allSettled(checked.map(key => loadLayer(key)));
}

function setExtent(extent) {
  currentExtent = extent;
  map.fitBounds(extent === 'china' ? CHINA_BOUNDS : WORLD_BOUNDS, { padding: [22, 22] });
  document.querySelector('#map-title').textContent = extent === 'china' ? '中国 · 自然地理与行政区划' : '世界 · 自然地理与行政区划';
  document.querySelectorAll('.extent-button').forEach(button => button.classList.toggle('active', button.dataset.extent === extent));
  if (extent === 'world') {
    ['countries', 'rivers', 'lakes', 'marine'].forEach(key => { document.querySelector(`[data-layer="${key}"]`).checked = true; });
    ensureCheckedLayers();
  }
}

function renderSearchResults(query) {
  const results = document.querySelector('#search-results');
  results.replaceChildren();
  if (!query.trim()) return;
  const normalized = query.trim().toLocaleLowerCase();
  const matches = searchable.filter(entry => [entry.name, chineseName(entry.properties), englishName(entry.properties)].some(name => name.toLocaleLowerCase().includes(normalized))).slice(0, 12);
  matches.forEach(entry => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'option');
    button.innerHTML = `<strong>${entry.name}</strong><span>${entry.type}</span>`;
    button.addEventListener('click', () => {
      if (entry.layer.getBounds?.().isValid()) map.fitBounds(entry.layer.getBounds(), { maxZoom: 7, padding: [32, 32] });
      else if (entry.layer.getLatLng) map.setView(entry.layer.getLatLng(), 7);
      showFeature({ properties: entry.properties }, entry.type, entry.key);
      results.replaceChildren();
      document.querySelector('#place-search').value = entry.name;
    });
    results.append(button);
  });
  if (!matches.length) {
    const empty = document.createElement('p'); empty.textContent = '未找到本地图层中的地点'; results.append(empty);
  }
}

async function initialize() {
  reliefLayer = makeReliefBase();
  plainLayer = makePlainBase();
  setBasemap('relief');
  setExtent('china');
  const keys = ['chinaProvinces', 'chinaPrefectures'];
  const results = await Promise.allSettled(keys.map(loadLayer));
  const failures = results.filter(item => item.status === 'rejected');
  document.querySelector('#status').textContent = failures.length ? `部分中国行政区数据无法加载，请参阅 README 获取本地图层` : '中国中文图层已加载';
  const defer = window.requestIdleCallback || (callback => window.setTimeout(callback, 1200));
  defer(() => Promise.allSettled(['rivers', 'lakes'].map(key => loadLayer(key))));
}

document.querySelectorAll('[name="basemap"]').forEach(input => input.addEventListener('change', event => setBasemap(event.target.value)));
document.querySelectorAll('[data-layer]').forEach(input => input.addEventListener('change', event => {
  const key = event.target.dataset.layer;
  if (climateConfig[key]) {
    if (event.target.checked) {
      loadClimateLayer(key).then(layer => { layer.addTo(map); updateClimateLegend(key); }).catch(error => {
        console.error(error); event.target.checked = false; document.querySelector('#status').textContent = `${climateConfig[key].label}加载失败`;
      });
    } else if (climateLayers[key]) {
      map.removeLayer(climateLayers[key]);
      const remaining = Object.keys(climateConfig).find(name => document.querySelector(`[data-layer="${name}"]`).checked);
      if (remaining) updateClimateLegend(remaining);
      else document.querySelector('#climate-legend').classList.add('hidden');
    }
    return;
  }
  if (event.target.checked) {
    loadLayer(key).then(layer => {
      if (event.target.checked) layer.addTo(map);
      updateLabelVisibility();
    }).catch(error => {
      console.error(error);
      event.target.checked = false;
      document.querySelector('#status').textContent = `${layerConfig[key].type}加载失败`;
    });
  } else if (layers[key]) {
    map.removeLayer(layers[key]);
    updateLabelVisibility();
  }
}));
document.querySelectorAll('.extent-button').forEach(button => button.addEventListener('click', () => setExtent(button.dataset.extent)));
document.querySelector('#home-button').addEventListener('click', () => setExtent(currentExtent));
document.querySelector('#info-button').addEventListener('click', () => document.querySelector('#source-card').classList.remove('hidden'));
document.querySelector('#close-feature').addEventListener('click', () => document.querySelector('#feature-card').classList.add('hidden'));
document.querySelector('#close-source').addEventListener('click', () => document.querySelector('#source-card').classList.add('hidden'));
document.querySelector('#place-search').addEventListener('input', event => renderSearchResults(event.target.value));
map.on('zoomend', updateLabelVisibility);
document.addEventListener('click', event => {
  if (!event.target.closest('.search-wrap')) document.querySelector('#search-results').replaceChildren();
});

initialize().catch(error => {
  console.error(error);
  document.querySelector('#status').textContent = '图层初始化失败，请通过启动脚本打开';
});
