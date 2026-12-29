import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(process.argv[2]);
const included = ['assets/', 'static/illustrations/', 'illustrations/'];
// Uni swaps the icon URL on selection. The inactive image can be the first
// request made after losing the connection, even for a tab visited online.
const pages = JSON.parse(await readFile(new URL('../src/pages.json', import.meta.url), 'utf8'));
const tabIcons = new Set(pages.tabBar.list.flatMap(item => [item.iconPath, item.selectedIconPath]));
const illustrations = new Set([
  'fox.png', 'xiaoyu-avatar.png', 'xiaoyu-avatar-sq.png', 'home-primary.png',
  'home-junior.png', 'parent-tip.png', 'study-card.png', 'study-play.png',
  'child-create.png','login-hero.png','shop-coats.jpg','shop-lights.jpg',
].map(name => 'static/illustrations/' + name));
const files = (await readdir(root, { recursive: true }))
  .map(path => path.replaceAll('\\', '/'))
  .filter(path => path === 'index.html' || path === 'icons.svg' || path === 'favicon.svg'
    || illustrations.has(path) || tabIcons.has(path)
    || (included.some(prefix => path.startsWith(prefix)) && /\.(?:js|css|webp|svg|woff2?)$/.test(path)))
  .sort();
if (!files.includes('index.html')) throw new Error('学习网页离线缓存缺少构建入口');
for (const icon of tabIcons) {
  if (!/^static\/tab\/[\w-]+\.png$/.test(icon) || !files.includes(icon)) {
    throw new Error('学习网页缺少有效的导航图标 ' + icon);
  }
}
// Only the local trial explicitly opts in. Never probe local ports from a public release.
const port = process.env.WQ_LOCAL_VOICE_PORT;
if (port && (!/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535)) throw Error('Invalid local voice port');
const html = resolve(root, 'index.html');
const previous = await readFile(html, 'utf8');
const clean = previous.replace(/<meta name="wq-local-voice" content="\d+">/g, '');
const next = port ? clean.replace('</head>', '<meta name="wq-local-voice" content="' + port + '"></head>') : clean;
const paired = process.env.VITE_PAIRED_LAN === '1' && !next.includes('name="wq-family-paired"')
  ? next.replace('</head>', '<meta name="wq-family-paired" content="1"></head>') : next;
if (previous !== paired) await writeFile(html, paired);
const digest = createHash('sha256');
for (const file of files) {
  digest.update(file).update('\0');
  digest.update(createHash('sha256').update(await readFile(resolve(root, file))).digest());
}
const worker = await readFile(new URL('../../packages/learning-core/course-worker.js', import.meta.url), 'utf8');
const tag = digest.update(worker).digest('hex').slice(0, 18);
await writeFile(resolve(root, 'course-worker.js'), 'const VERSION = ' + JSON.stringify(tag) + ';\nconst FILES = ' + JSON.stringify(files) + ';\n' + worker);
