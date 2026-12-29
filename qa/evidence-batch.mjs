import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const digest = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
const head = () =>
  execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
  }).trim();
const read = async (file) => JSON.parse(await readFile(file, 'utf8'));
const candidates = async (root) =>
  (await readdir(root)).filter(
    (f) => /\.(tap|json|log)$/.test(f) && !['batch.json', 'manifest.json'].includes(f),
  );
export async function checkBatch(root, files) {
  try {
    const run = await read(join(root, 'batch.json')),
      final = await read(join(root, 'manifest.json'));
    if (
      !run.id ||
      !run.build ||
      run.id !== final.id ||
      final.commit !== run.commit ||
      run.commit !== head() ||
      run.build !== final.build
    )
      throw Error();
    for (const name of new Set([...files, ...Object.keys(final.files)])) {
      if (name === 'physical.json' && !final.files[name] && !(await candidates(root)).includes(name))
        continue;
      if (!/^[\w.-]+\.(tap|json|log)$/.test(name) || (await digest(join(root, name))) !== final.files[name])
        throw Error();
    }
    return {
      ok: true,
      message: run.commit.slice(0, 10) + ' · ' + run.build + ' · ' + run.id,
      build: run.build,
    };
  } catch {
    return { ok: false, message: '缺少本轮清单、输入被更换或构建不一致，不能作为验收结果' };
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , action, root, build] = process.argv;
  if (!root) throw Error('请提供全新批次目录');
  if (action === 'start' && build) {
    await mkdir(root, { recursive: true });
    if ((await readdir(root)).length) throw Error('测试批次目录必须为空');
    await writeFile(
      join(root, 'batch.json'),
      JSON.stringify({ commit: head(), build, id: randomUUID(), start: Date.now() }),
      { flag: 'wx' },
    );
  } else if (action === 'seal') {
    const info = await read(join(root, 'batch.json')),
      files = {};
    if (info.commit !== head() || !info.id || !info.build) throw Error('检查期间版本改变');
    for (const name of await candidates(root)) {
      const file = join(root, name);
      if ((await stat(file)).mtimeMs < info.start - 1000) throw Error('文件早于本轮开始时间 ' + name);
      files[name] = await digest(file);
    }
    if (!Object.keys(files).length) throw Error('无测试输入');
    await writeFile(join(root, 'manifest.json'), JSON.stringify({ ...info, files }, null, 2), { flag: 'wx' });
  } else throw Error('用法 start 目录 构建编号 或 seal 目录');
}
