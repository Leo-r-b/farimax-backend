import { Request, Response, NextFunction } from 'express';
import { getSessionByToken, run, safeJsonParse } from '../db/index.js';
import { hasPermission } from '../permissions.js';

// Extend Express Request type
declare module 'express-serve-static-core' {
  interface Request {
    user?: {
      credentialId: string;
      sectorId: string;
      username: string;
      label: string;
      displayName: string;
      isAdmin: boolean;
      allowedModules: string[] | null;
      permissions: Record<string, string[]> | null;
    };
  }
}

// Routes that do NOT require authentication
const PUBLIC_PATHS: Set<string> = new Set([
  'POST:/api/auth/login',
  'GET:/api/health',
]);

// Paths that start with these prefixes are public
const PUBLIC_PREFIXES = [
  '/api/auth/login',
];

/**
 * Global authentication middleware.
 * Validates Bearer token against the sessions table.
 * Checks that the user's credential is still active.
 * Sets req.user with full session info including isAdmin and displayName.
 */
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const method = req.method;
  const path = req.path;

  // Check exact match
  const key = `${method}:${path}`;
  if (PUBLIC_PATHS.has(key)) {
    return next();
  }

  // Check prefix match
  for (const prefix of PUBLIC_PREFIXES) {
    if (path.startsWith(prefix)) {
      return next();
    }
  }

  // Extract token
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  // Validate session against the exact credential that created it.
  const session = getSessionByToken(token);

  if (!session) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  // Check if credential is still active
  if (session.active === 0) {
    // Invalidate session for deactivated user
    run('DELETE FROM sessions WHERE credential_id = ?', [session.credential_id]);
    return res.status(403).json({ error: 'Conta desativada. Contate o administrador.' });
  }

  req.user = {
    credentialId: session.credential_id,
    sectorId: session.sector_id,
    username: session.username,
    label: session.label || session.sector_id,
    displayName: session.display_name || session.label || session.sector_id,
    isAdmin: !!session.is_admin,
    allowedModules: safeJsonParse(session.allowed_modules),
    permissions: safeJsonParse(session.permissions),
  };

  next();
}

/**
 * Admin-only middleware.
 * Requires authentication AND is_admin = true.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ error: 'Not authenticated' });
  }

  if (!req.user.isAdmin) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  next();
}

export function requireSectors(...sectorIds: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    if (req.user.isAdmin || sectorIds.includes(req.user.sectorId)) {
      return next();
    }
    return res.status(403).json({ error: 'Access denied for this sector' });
  };
}

/**
 * Permission middleware.
 * Requires authentication and checks that the user has the specified module:action permission.
 * Admin users always pass.
 */
export function requirePermission(module: string, action: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });

    if (hasPermission(req.user.permissions, req.user.sectorId, module, action, req.user.isAdmin)) {
      return next();
    }

    return res.status(403).json({ error: `Permission denied: ${module}:${action}` });
  };
}
