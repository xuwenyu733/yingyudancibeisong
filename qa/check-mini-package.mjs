import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

const packagePath = resolve(process.argv[2] || 'uniapp-English/dist/build/mp-weixin');
const app = JSON.parse(await readFile(join(packagePath, 'app.json'), 'utf8'));
const subpackages = (app.subPackages || app.subpackages || []).map(item => item.root);
const sizeByPackage = new Map([['主包', 0], ...subpackages.map(root => [root, 0])]);

async function countFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await countFiles(path);
    if (!entry.isFile()) continue;
    const name = relative(packagePath, path).split(sep).join('/');
    const root = subpackages.find(item => name.startsWith(item + '/')) || '主包';
    sizeByPackage.set(root, sizeByPackage.get(root) + (await stat(path)).size);
  }
}

await countFiles(packagePath);
let total = 0;
for (const [name, bytes] of sizeByPackage) {
  total += bytes;
  console.log(name + ' ' + bytes + ' bytes');
  if (bytes > 2 * 1024 * 1024) process.exitCode = 1;
}
console.log('小程序总大小 ' + total + ' bytes');
if (total > 20 * 1024 * 1024) process.exitCode = 1;
if (process.exitCode) console.error('微信小程序构建产物超过包体积限制。');
else console.log('WeChat Mini Program package size passed.');
