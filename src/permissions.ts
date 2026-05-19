/**
 * RBAC — Default permissions per sector.
 *
 * Each key is a module, and the value is a list of actions allowed.
 * Actions: view, create, edit, delete, approve
 *
 * Users with is_admin = true bypass all permission checks.
 * If a user's `permissions` column is null/empty, defaults from their sector are used.
 */

export type Action = 'view' | 'create' | 'edit' | 'delete' | 'approve';

export const DEFAULT_PERMISSIONS: Record<string, string[]> = {
  portaria:    ['lotes:view', 'lotes:create', 'lotes:edit'],
  balanca:     ['lotes:view', 'lotes:edit', 'lotes:approve'],
  laboratorio: ['lotes:view', 'analises:view', 'analises:create', 'analises:edit', 'analises:approve',
                'reanalises:view', 'reanalises:create', 'reanalises:edit'],
  comercial:   ['lotes:view', 'lotes:edit', 'lotes:approve'],
  producao:    ['lotes:view', 'reatores:view', 'reatores:edit', 'tanque_pulmao:view',
                'bateladas:view', 'bateladas:create', 'bateladas:edit',
                'ciclos:view', 'ciclos:create', 'ciclos:edit',
                'descanso:view', 'descanso:edit'],
  descanso:    ['lotes:view', 'tanque_pulmao:view', 'descanso:view', 'descanso:edit'],
  tridecanter: ['lotes:view', 'reatores:view', 'reatores:edit'],
  estoque:     ['lotes:view', 'tanque_pulmao:view'],
  gerencia:    ['lotes:view', 'lotes:create', 'lotes:edit', 'lotes:delete', 'lotes:approve',
                'analises:view', 'analises:create', 'analises:edit', 'analises:approve',
                'reatores:view', 'reatores:edit',
                'laudos:view', 'laudos:create', 'laudos:edit',
                'tanque_pulmao:view',
                'bateladas:view', 'bateladas:create', 'bateladas:edit',
                'ciclos:view', 'ciclos:create', 'ciclos:edit',
                'reanalises:view', 'reanalises:create', 'reanalises:edit',
                'descanso:view', 'descanso:edit',
                'admin:view', 'admin:manage_users'],
};

export function getDefaultPermissionsForSector(sectorId: string): Record<string, string[]> {
  const flat = DEFAULT_PERMISSIONS[sectorId] || [];
  const result: Record<string, string[]> = {};
  for (const entry of flat) {
    const [module, action] = entry.split(':');
    if (!result[module]) result[module] = [];
    result[module].push(action);
  }
  return result;
}

/**
 * Check if a user has a specific permission.
 * Admin users always have permission.
 * If user has custom permissions, those are checked.
 * Otherwise, defaults for their sector are used.
 */
export function hasPermission(
  userPermissions: Record<string, string[]> | null,
  sectorId: string,
  module: string,
  action: string,
  isAdmin: boolean
): boolean {
  if (isAdmin) return true;

  let perms: Record<string, string[]>;
  if (userPermissions && Object.keys(userPermissions).length > 0) {
    perms = userPermissions;
  } else {
    perms = getDefaultPermissionsForSector(sectorId);
  }

  const modulePerms = perms[module];
  if (!modulePerms) return false;
  return modulePerms.includes(action);
}