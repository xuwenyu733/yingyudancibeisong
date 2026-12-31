// Audit rows may predate the compact summary format. Return only the bits of
// history that operators can actually use in the review table.
const knownRoute =
  /^(?:api|admin|auth|login|end-sessions|me|dashboard|audit-retention|audits|textbooks|units|words|import|latest|preview|rollback|publish|catalog-snapshot|parents|children|orders|shop|tasks|admins|wallets|manual|privacy-reviews|acknowledge|credit|:unitId|:id|:childId|:ticket)$/;
export function auditRoute(value: string): string {
  const parts = value.split(/[?#]/, 1)[0].split('/');
  return parts
    .map((part, index) => {
      if (!part) return '';
      const parent = parts[index - 1];
      if (part === 'lookup' && ['audits', 'orders', 'parents', 'children', 'privacy-reviews'].includes(parent)) return part;
      if (parent === 'wallets' && (part === 'credit' || part === 'manual') && index === parts.length - 1) return part;
      if (parent === 'privacy-reviews' && part === 'acknowledge' && index === parts.length - 1) return part;
      if (parent === 'wallets') return ':childId';
      if (parent === 'privacy-reviews') return ':ticket';
      if (parent === 'rollback' || parent === 'latest') return ':unitId';
      if (['admins', 'shop', 'tasks', 'textbooks', 'units'].includes(parent))
        return ':id';
      if (parent === 'words' && part !== 'import') return ':id';
      return knownRoute.test(part) ? part : ':id';
    })
    .join('/')
    .slice(0, 200);
}

export function auditDetail(text: string): string {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return '{}';
    const summary: Record<string, string | number | boolean> = {};
    if (
      typeof value.outcome === 'string' &&
      /^(?:成功|拒绝(?: [1-5][0-9]{2})?)$/.test(value.outcome)
    )
      summary.outcome = value.outcome;
    if (
      typeof value.target === 'string' &&
      /^…[A-Za-z0-9_-]{1,6}$/.test(value.target)
    )
      summary.target = value.target;
    if (value.mode === 'edit' || value.mode === 'create')
      summary.mode = value.mode;
    if (
      typeof value.role === 'string' &&
      ['ADMIN', 'SUPER_ADMIN', 'EDITOR', 'SUPPORT'].includes(value.role)
    )
      summary.role = value.role;
    for (const key of [
      'amount',
      'reward',
      'price',
      'grade',
      'revision',
      'count',
      'updated',
    ]) {
      const item = value[key];
      if (typeof item === 'number' && Number.isSafeInteger(item))
        summary[key] = item;
    }
    for (const key of ['active', 'enabled']) {
      const item = value[key];
      if (typeof item === 'boolean') summary[key] = item;
    }
    return JSON.stringify(summary);
  } catch {
    return '{}';
  }
}
export const retentionThreshold = (days: number) =>
  Number.isSafeInteger(days) && days > 0 && days < 36501
    ? new Date(Date.now() - days * 86400000)
    : null;
