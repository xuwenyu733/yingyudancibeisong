import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(process.argv[2]);
const included = ['assets/', 'static/illustrations/', 'illustrations/'];
const files = (await readdir(root, { recursive: true }))
  .map(path => path.replaceAll('\\', '/'))
  .filter(path => path === 'index.html' || path === 'icons.svg' || path === 'favicon.svg'
    || path === 'illustrations/fox.png' || path === 'static/illustrations/xiaoyu-avatar-sq.png'
    || (included.some(prefix => path.startsWith(prefix)) && /\.(?:js|css|webp|svg|woff2?)$/.test(path))
    || /^(?:static\/)?illustrations\/study-(?:card|play)\.png$/.test(path))
  .sort();
if (!files.includes('index.html')) throw new Error('学习网页离线缓存缺少构建入口');
// Only the local trial explicitly opts in. Never probe local ports from a public release.
const port = process.env.WQ_LOCAL_VOICE_PORT;
if (port && (!/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535)) throw Error('Invalid local voice port');
const html = resolve(root, 'index.html');
const previous = await readFile(html, 'utf8');
const clean = previous.replace(/<meta name="wq-local-voice" content="\d+">/g, '');
const next = port ? clean.replace('</head>', '<meta name="wq-local-voice" content="' + port + '"></head>') : clean;
if (previous !== next) await writeFile(html, next);
const digest = createHash('sha256');
for (const file of files) {
  digest.update(file).update('\0');
  digest.update(createHash('sha256').update(await readFile(resolve(root, file))).digest());
}
const worker = await readFile(new URL('../../packages/learning-core/course-worker.js', import.meta.url), 'utf8');
const tag = digest.update(worker).digest('hex').slice(0, 18);
await writeFile(resolve(root, 'course-worker.js'), 'const VERSION = ' + JSON.stringify(tag) + ';\nconst FILES = ' + JSON.stringify(files) + ';\n' + worker);
