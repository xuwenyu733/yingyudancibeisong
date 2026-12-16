const code = /^(?:\d{4}|s[0-9a-f]{24})$/;
export function designReference(value: unknown): string {
  return typeof value === 'string' && code.test(value) && value.length <= 25 ? value : '';
}

// A public layout reference only. It grants neither a login nor room access.
// Keep it for the current page through hash-based sign-in, never in a child's archive.
export function incomingDesign(): string {
  // #ifdef H5
  if (import.meta.env.VITE_PAIRED_LAN === '1') {
    return designReference(new URLSearchParams(location.search).get('design'));
  }
  // #endif
  return '';
}

export function dismissDesign() {
  // #ifdef H5
  const url = new URL(location.href);
  url.searchParams.delete('design');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  // #endif
}
