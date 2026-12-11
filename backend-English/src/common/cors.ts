type OriginCallback = (origin: string | undefined, done: (error: Error | null, allow?: boolean) => void) => void;

const LAN_ORIGIN =
  /^https?:\/\/(?:localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d+)?$/i;

function parseOrigin(value: string) {
  try {
    const url = new URL(value);
    if (/^https?:\/\//i.test(value) && !value.includes('*') && /^https?:$/.test(url.protocol) && !url.username && !url.password &&
        url.pathname === '/' && url.href === url.origin + '/') return url.origin;
  } catch {
    // Fall through to the same short configuration error.
  }
  throw new Error('CORS_ORIGINS 必须填写完整、明确的站点来源，不支持通配或路径。');
}

export function resolveCorsOptions(env: NodeJS.ProcessEnv): { origin: string[] | boolean | OriginCallback; credentials: boolean } {
  const production = env.NODE_ENV === 'production';
  const setting = env.CORS_ORIGINS?.trim();
  if (setting === '*' && !production) return { origin: true, credentials: false };
  if (setting) {
    const origins = setting.split(',').map(value => value.trim()).filter(Boolean).map(parseOrigin);
    return { origin: [...new Set(origins)], credentials: true };
  }
  // An unconfigured production server can still serve a same-origin website
  // and native clients, but emits no cross-origin permission headers.
  if (production) return { origin: false, credentials: false };
  return {
    origin: (origin, done) => done(null, !origin || LAN_ORIGIN.test(origin)),
    credentials: true,
  };
}
