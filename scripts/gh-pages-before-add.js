import { copyFile, writeFile } from 'node:fs/promises';

await copyFile('dist/timer/index.html', 'dist/timer/404.html');
console.log('404 created');

const ngswConfig = (await import('../dist/timer/ngsw.json', { with: { type: 'json' } })).default;
const indexHtmlAt = ngswConfig.assetGroups.at(0).urls.indexOf(`/timer/index.html`);
ngswConfig.assetGroups.at(0).urls.splice(indexHtmlAt, 0, '/timer/404.html');
const indexHtmlHash = ngswConfig.hashTable['/timer/index.html'];
ngswConfig.hashTable['/timer/404.html'] = indexHtmlHash;
await writeFile('dist/timer/ngsw.json', JSON.stringify(ngswConfig, null, '  '));
console.log('ngsw.json updated');
