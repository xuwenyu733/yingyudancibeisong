import { readFile } from 'node:fs/promises';
import { stopGateway } from './control.mjs';

const config=JSON.parse(await readFile(process.argv[2],'utf8'));
console.log(await stopGateway(config)?'已停止向手机提供联调服务。电脑端仍可正常使用。':'联调入口当前没有运行。');
