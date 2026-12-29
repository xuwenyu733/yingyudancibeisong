function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function roomResponseMessage(value: unknown, fallback: string) {
  const message = record(value).message;
  return typeof message === 'string' && message.trim() ? message.trim().slice(0, 240) : fallback;
}

export function readRoomTicket(status: number, value: unknown) {
  const { ticket, childId } = record(value);
  return status === 200 && typeof ticket === 'string' && /^[a-f0-9]{64}$/.test(ticket)
    && typeof childId === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(childId)
    ? { ticket, childId } : undefined;
}

export function readGuardianPreference(status: number, value: unknown) {
  const { enabled, visitsEnabled, sharingEnabled, chatCleared } = record(value);
  if (status !== 200 || typeof enabled !== 'boolean') return;
  return { enabled, ...(typeof visitsEnabled === 'boolean' ? { visitsEnabled } : {}),
    ...(typeof sharingEnabled === 'boolean' ? { sharingEnabled } : {}), ...(chatCleared === true ? {chatCleared:true} : {}) };
}

export function roomSessionStillSelected(
  original: { token: string; childId: string },
  current: { token: unknown; childId: string },
  verifiedChild: string,
) {
  return original.token === current.token && original.childId === current.childId &&
    (!original.childId || original.childId === verifiedChild);
}

export function publicMiniRoomAddress(address: string) {
  const trimmed = address.trim();
  const parts = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#]|$)/i.exec(trimmed);
  const host = parts?.[1].toLowerCase();
  if (!host || /^\d+\.\d+\.\d+\.\d+$/.test(host) || !host.includes('.')
    || /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(host)
    || /[\s\\\u0000-\u001f\u007f]/.test(trimmed) || trimmed.includes('#')) return '';
  if (host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
  return trimmed;
}

export function roomApiOrigin(address: string) {
  const trimmed = address.trim();
  if (/[\s\\\u0000-\u001f\u007f]/.test(trimmed)) return '';
  const parts = /^(https?):\/\/(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#]|$)/i.exec(trimmed);
  if (!parts || (parts[3] && (Number(parts[3]) === 0 || Number(parts[3]) > 65535))) return '';
  const [, protocol, host, port] = parts;
  return protocol.toLowerCase() + '://' + host.toLowerCase() + (port ? ':' + port : '');
}

export function acknowledgedRoomRewards(pending: readonly string[], value: unknown) {
  const { eventIds } = record(value);
  if (!Array.isArray(eventIds)) return [];
  const returned = new Set(eventIds.slice(0,20).filter(id => typeof id === 'string'));
  return pending.filter(id => returned.has(id));
}

export function readRoomHostMessage(hostId: string, value: unknown) {
  const message = record(value);
  if (!hostId || message.hostId !== hostId) return undefined;
  const { event, detail } = message;
  if (event === 'room-surface-ready' || event === 'room-lesson-completed' || event === 'host-credits-applied' || event === 'room-recovery-shown' ||
      event === 'room-access-exit' || event === 'host-exit') {
    return { event, detail };
  }
  return undefined;
}
