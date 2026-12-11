import { resolveCorsOptions } from './cors';

describe('learning API cross-origin settings', () => {
  it('omits cross-origin permissions by default in production', () => {
    expect(resolveCorsOptions({ NODE_ENV: 'production' })).toEqual({ origin: false, credentials: false });
  });

  it('normalizes explicit production sites and does not expand allowed subdomains', () => {
    expect(resolveCorsOptions({
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://study.example/, https://staff.example, https://staff.example/',
    })).toEqual({ origin: ['https://study.example', 'https://staff.example'], credentials: true });
  });

  it.each(['*', 'https://*.example.com', 'https://study.example/private', 'https://study.example/?token=x', 'null'])(
    'rejects invalid or expansive production origins %s',
    CORS_ORIGINS => expect(() => resolveCorsOptions({ NODE_ENV: 'production', CORS_ORIGINS })).toThrow(/CORS_ORIGINS/),
  );

  it('keeps device previews reachable on explicit local network origins in development', () => {
    const { origin } = resolveCorsOptions({ NODE_ENV: 'development' });
    if (typeof origin !== 'function') throw new Error('Development must use the local origin predicate');
    const allow = jest.fn();
    origin('http://192.168.1.100:5173', allow);
    expect(allow).toHaveBeenLastCalledWith(null, true);
    origin('https://unrelated.example', allow);
    expect(allow).toHaveBeenLastCalledWith(null, false);
    expect(resolveCorsOptions({ NODE_ENV: 'development', CORS_ORIGINS: '*' }).credentials).toBe(false);
  });
});
