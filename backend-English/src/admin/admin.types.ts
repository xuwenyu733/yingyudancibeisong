const adminRoles = ['ADMIN', 'SUPER_ADMIN', 'EDITOR', 'SUPPORT'] as const;
export type AdminRole = typeof adminRoles[number];
export function isAdminRole(value: unknown): value is AdminRole {
  return adminRoles.some(role => role === value);
}

export interface AdminUserRecord {
  id: string;
  username: string;
  role: AdminRole;
  enabled: boolean;
  createdAt: string;
}

export interface AdminTokenPayload {
  sub: string;
  typ: 'admin';
  role: AdminRole;
  exp: number;
  credentialTag: string;
  sessionRevision?: number;
}
