import { Router } from 'express';
import { queryOne, run, getChatUsersForDirectory, logUserAction, safeJsonParse } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import bcrypt from 'bcryptjs';
import { validate } from '../middleware/validate.js';
import { loginSchema } from '../schemas.js';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 30;

const router = Router();

// POST /api/auth/login — Public (whitelisted in global authMiddleware)
router.post('/login', validate(loginSchema), (req, res) => {
  const { username, password } = req.body;
  const usernameLower = username.toLowerCase();

  const cred = queryOne('SELECT * FROM credentials WHERE username = ?', [usernameLower]);

  if (!cred) {
    // Generic error — don't reveal whether user exists
    return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
  }

  // Check if user is active
  if (cred.active === 0) {
    return res.status(403).json({ error: 'Usuário desativado. Contate o administrador.' });
  }

  // Check if user is locked
  if (cred.locked_until) {
    const lockedUntil = new Date(cred.locked_until);
    if (lockedUntil > new Date()) {
      const minutesLeft = Math.ceil((lockedUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({ error: `Conta bloqueada. Tente novamente em ${minutesLeft} minutos.` });
    }
    // Lock period expired — reset
    run('UPDATE credentials SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', [cred.id]);
  }

  // Validate password — bcrypt only, no plaintext fallback
  if (!bcrypt.compareSync(password, cred.password)) {
    // Increment failed attempts
    const newAttempts = (cred.failed_login_attempts || 0) + 1;

    if (newAttempts >= MAX_FAILED_ATTEMPTS) {
      const lockedUntil = new Date(Date.now() + LOCK_MINUTES * 60000).toISOString();
      run('UPDATE credentials SET failed_login_attempts = ?, locked_until = ? WHERE id = ?', [newAttempts, lockedUntil, cred.id]);
      logUserAction('login_locked', usernameLower, 'system', { attempts: newAttempts });
      return res.status(423).json({ error: `Conta bloqueada por ${LOCK_MINUTES} minutos após ${MAX_FAILED_ATTEMPTS} tentativas falhas.` });
    }

    run('UPDATE credentials SET failed_login_attempts = ? WHERE id = ?', [newAttempts, cred.id]);
    logUserAction('login_failed', usernameLower, 'system', { attempts: newAttempts });
    return res.status(401).json({ error: 'Usuário ou senha inválidos.' });
  }

  // Successful login — reset failed attempts and lock
  run('UPDATE credentials SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', [cred.id]);

  // Create session
  const token = uuid();
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const sessId = `sess_${uuid().slice(0, 8)}`;

  run('INSERT INTO sessions (id, credential_id, sector_id, token, expires_at) VALUES (?, ?, ?, ?, ?)',
    [sessId, cred.id, cred.sector_id, token, expiresAt]);

  logUserAction('login_success', usernameLower, usernameLower, {});

  res.json({
    token,
    sectorId: cred.sector_id,
    label: cred.label,
    displayName: cred.display_name || cred.label,
    username: cred.username,
    mustChangePassword: !!cred.must_change_password,
    isAdmin: !!cred.is_admin,
    allowedModules: safeJsonParse(cred.allowed_modules),
    permissions: safeJsonParse(cred.permissions),
  });
});

// POST /api/auth/logout — Requires auth (global middleware)
router.post('/logout', (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (token) {
    run('DELETE FROM sessions WHERE token = ?', [token]);
  }
  res.json({ success: true });
});

// GET /api/auth/me — Requires auth (global middleware)
router.get('/me', (req, res) => {
  const cred = queryOne('SELECT must_change_password, allowed_modules, is_admin, display_name, permissions FROM credentials WHERE id = ?', [req.user!.credentialId]);
  res.json({
    sectorId: req.user!.sectorId,
    label: req.user!.label,
    displayName: req.user!.displayName || req.user!.label,
    username: req.user!.username,
    mustChangePassword: !!cred?.must_change_password,
    isAdmin: !!req.user!.isAdmin,
    allowedModules: safeJsonParse(cred?.allowed_modules),
    permissions: safeJsonParse(cred?.permissions),
  });
});

// GET /api/auth/users — authenticated directory for internal chat
router.get('/users', (req, res) => {
  const users = getChatUsersForDirectory()
    .filter((u: any) => u.username !== req.user?.username)
    .map((u: any) => ({
      username: u.username,
      sector_id: u.sector_id,
      sectorId: u.sector_id,
      label: u.label,
    }));
  res.json(users);
});

// POST /api/auth/change-password — change own password
// When mustChangePassword is true, currentPassword is optional (forced change)
router.post('/change-password', (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const userId = req.user!.credentialId;

  if (!newPassword || newPassword.length < 8) {
    return res.status(400).json({ error: 'Nova senha deve ter pelo menos 8 caracteres.' });
  }

  const cred = queryOne('SELECT password, must_change_password FROM credentials WHERE id = ?', [userId]);
  if (!cred) return res.status(404).json({ error: 'Usuário não encontrado.' });

  const forcedChange = !!cred.must_change_password;

  // If NOT a forced change, require and validate current password
  if (!forcedChange) {
    if (!currentPassword) {
      return res.status(400).json({ error: 'Senha atual é obrigatória.' });
    }
    if (!bcrypt.compareSync(currentPassword, cred.password)) {
      return res.status(401).json({ error: 'Senha atual incorreta.' });
    }
  } else if (currentPassword) {
    // Forced change but user provided current password — validate it too
    if (!bcrypt.compareSync(currentPassword, cred.password)) {
      return res.status(401).json({ error: 'Senha atual incorreta.' });
    }
  }

  const hashed = bcrypt.hashSync(newPassword, 10);
  run('UPDATE credentials SET password = ?, must_change_password = 0 WHERE id = ?', [hashed, userId]);

  // Invalidate other sessions (keep current)
  const currentToken = req.headers.authorization?.replace('Bearer ', '');
  run('DELETE FROM sessions WHERE credential_id = ? AND token != ?', [userId, currentToken]);

  logUserAction('change_password', req.user!.username, req.user!.username, { forced: forcedChange });

  res.json({
    success: true,
    mustChangePassword: false,
  });
});

export default router;