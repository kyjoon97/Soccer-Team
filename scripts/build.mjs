import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';

const names = ['index.html', 'app.js', 'style.css', 'club.js', 'branding.js', 'community.js', 'roster-bulk.js', 'team-settings.js', 'sw.js', 'manifest.webmanifest', 'icon.svg'];
const assets = Object.fromEntries(await Promise.all(names.map(async name => [
  name, await readFile(new URL('../web/' + name, import.meta.url), 'utf8'),
])));
const assetVersions = Object.fromEntries(names
  .filter(name => name === 'style.css' || (name.endsWith('.js') && name !== 'sw.js'))
  .map(name => [name, createHash('sha256').update(assets[name]).digest('hex').slice(0, 16)]));
assets['index.html'] = assets['index.html'].replace(/(src|href)="([^"]+)"/g, (tag, attribute, name) =>
  Object.hasOwn(assetVersions, name) ? `${attribute}="${name}?v=${assetVersions[name]}"` : tag);
const appVersion = createHash('sha256').update(assets['index.html']).digest('hex').slice(0, 16);
assets['index.html'] = assets['index.html'].replace('</head>', `<meta name="touchline-version" content="${appVersion}"></head>`);
assets['roster-template.xlsx'] = await readFile(new URL('../web/roster-template.xlsx', import.meta.url), 'base64');
const worker = await readFile(new URL('../worker/index.js', import.meta.url), 'utf8');
const push = await readFile(new URL('../worker/push.js', import.meta.url), 'utf8');
const reminders = await readFile(new URL('../worker/reminders.js', import.meta.url), 'utf8');
const auth = await readFile(new URL('../worker/auth.js', import.meta.url), 'utf8');
await mkdir('dist/server', { recursive: true });
await mkdir('dist/.openai', { recursive: true });
await copyFile('.openai/hosting.json', 'dist/.openai/hosting.json');
await writeFile('dist/server/index.js', `const assets = ${JSON.stringify(assets)};\nconst assetVersions = ${JSON.stringify(assetVersions)};\nconst appVersion = ${JSON.stringify(appVersion)};\n${push}\n${auth}\n${reminders}\n${worker}`);
