# 离线地图图集

中国和世界的可交互离线地图网页。仓库附带全球国家、一级行政区、主要河湖、城市、海域和自然地形底图。中国详细行政区与全球气候图层可在本地补齐。

## 启动

```sh
npm ci
npm run dev
```

打开终端显示的本地地址（通常为 `http://127.0.0.1:5173`）。地图从 `public/data` 读取数据，安装依赖并准备好所需图层后即可断网浏览。网页需要通过本地 HTTP 服务器打开。

## 地图数据

- [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) 的公共领域数据已随仓库提供，包括 1:10M 全球矢量图层和从 Natural Earth II 50M Shaded Relief 生成的地形切片。
- [DataV 中国行政区划](https://datav.aliyun.com/portal/school/atlas/atlas_publish) 可按来源方的使用说明在本地获取。在项目根目录运行 `node scripts/download-china-boundaries.mjs`，脚本会在 `public/data` 生成中国省级和下级行政区所需的两个 GeoJSON 文件。
- [WorldClim 2.1](https://worldclim.org/data/worldclim21.html) 的 `bio 10m` 压缩包可从官网下载。将其中的 `wc2.1_10m_bio_1.tif`（年均温）和 `wc2.1_10m_bio_12.tif`（年降水）解压到 `public/data`。使用须遵守 [WorldClim 数据许可](https://worldclim.org/about.html)。

如需道路、建筑物和兴趣点，可从 [Geofabrik](https://download.geofabrik.de/asia/china.html) 获取中国 OSM PBF，并在 QGIS 等支持 PBF 的软件中打开。

行政边界用于地图浏览。不同数据源的覆盖和表述可能不同。
