import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleRoom } from './room-assets.mjs';
const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const verify=process.argv.includes('--verify');
const target=resolve(app,verify?'dist/build/app/hybrid/html/room':'hybrid/html/room');
console.log(verify?'Verified packaged files':'Updated compatibility mirror',bundleRoom(target,verify));
