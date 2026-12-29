// Inspect the first-party scripts, including the canonical room, instead of
// checking generated copies of the same source. Uses the repository's ESLint.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const { ESLint } = createRequire(new URL('../backend-English/package.json', import.meta.url))('eslint');
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
}).split('\0').filter(file =>
  /^(?:packages|pet-house\/(?:backend|deploy|source-connected)|tools|uniapp-English\/scripts|frontend-English\/scripts|qa)\//.test(file)
  && /\.(?:js|mjs|cjs)$/.test(file)
  && !/\/(?:vendor|validation|node_modules|dist|third-party|generated)\//.test(file)
);
const rules = Object.fromEntries([
  'no-dupe-else-if','no-dupe-keys','no-dupe-args','no-duplicate-case','no-empty-pattern',
  'no-self-compare','no-unreachable','no-constant-binary-expression','no-unsafe-optional-chaining',
  'no-self-assign','no-async-promise-executor','no-unsafe-finally','no-unreachable-loop',
  'no-useless-backreference','no-useless-catch','no-compare-neg-zero','no-fallthrough',
].map(key=>[key,'error']));
rules['no-unused-vars'] = ['error', {args:'none',caughtErrors:'none',ignoreRestSiblings:true}];
const lint = new ESLint({
  cwd:root, overrideConfigFile:true, globInputPaths:false,
  overrideConfig:[{files:['**/*.js','**/*.mjs','**/*.cjs'],rules}],
});
const results = await lint.lintFiles(files);
if (!files.length || results.length !== files.length) throw new Error('Script inventory is incomplete');
const report = (await lint.loadFormatter('stylish')).format(results);
if (report) process.stdout.write(report);
if (results.some(r=>r.errorCount || r.warningCount)) process.exitCode=1;
else console.log('Checked '+files.length+' first-party scripts.');
