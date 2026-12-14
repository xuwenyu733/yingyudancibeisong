import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

// Both local players use exactly the same verified source as the learning API.
export function* recordings(directory) {
  const index = JSON.parse(readFileSync(join(directory, 'index.json'), 'utf8'));
  for (const [pack, rows] of Object.entries(index)) {
    if (!/^[ws][0-9a-f]{2}$/.test(pack)) throw Error('Invalid audio block');
    const data = readFileSync(join(directory, pack + '.mp3'));
    for (const [id, offset, size] of rows) {
      const bytes = data.subarray(offset, offset + size);
      if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex').slice(0,24) !== id) {
        throw Error('Recording mismatch ' + id);
      }
      yield [id, bytes];
    }
  }
}
