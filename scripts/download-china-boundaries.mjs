import { mkdir, writeFile } from 'node:fs/promises';

const baseUrl = 'https://geo.datav.aliyun.com/areas_v3/bound';
const outputDir = new URL('../public/data/', import.meta.url);

async function getBoundary(code) {
  const url = `${baseUrl}/${code}_full.json`;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) return response.json();
    if (attempt === 3) throw new Error(`${url}: HTTP ${response.status}`);
    await new Promise(resolve => setTimeout(resolve, attempt * 800));
  }
}

await mkdir(outputDir, { recursive: true });
const provinces = await getBoundary('100000');
provinces.features = provinces.features.filter(feature => /^\d{6}$/.test(String(feature.properties.adcode)) && feature.properties.name);
const subdivisions = [];
for (const province of provinces.features) {
  const { adcode, name } = province.properties;
  process.stdout.write(`Downloading ${name} (${adcode})\n`);
  try {
    const children = await getBoundary(adcode);
    subdivisions.push(...children.features.map(feature => ({
      ...feature,
      properties: { ...feature.properties, provinceName: name }
    })));
  } catch (error) {
    console.warn(`Skipping lower-level boundary for ${name}: ${error.message}`);
  }
}
await writeFile(new URL('china-provinces-cn.geojson', outputDir), JSON.stringify(provinces));
await writeFile(new URL('china-subdivisions-cn.geojson', outputDir), JSON.stringify({ type: 'FeatureCollection', features: subdivisions }));
console.log(`Wrote ${provinces.features.length} province features and ${subdivisions.length} lower-level features.`);
