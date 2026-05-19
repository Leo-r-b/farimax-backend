import { Router } from 'express';
import { queryOne, queryAll, run, logUserAction, safeJsonParse } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import bcrypt from 'bcryptjs';
import { requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { createCredentialSchema, updateUserSchema, resetPasswordSchema } from '../schemas.js';

const router = Router();

// ─── GET /api/admin/users ─ list all users (no password hash exposed) ─────────

router.get('/', requireAdmin, (_req, res) => {
  const rows = queryAll(
    `SELECT id, sector_id, username, label, display_name, created_at, active, must_change_password, is_admin, allowed_modules, permissions FROM credentials ORDER BY created_at DESC`
  );
  res.json(
    rows.map((r: any) => ({
      id: r.id,
      sectorId: r.sector_id,
      username: r.username,
      label: r.label,
      displayName: r.display_name || r.label,
      createdAt: r.created_at,
      active: !!r.active,
      mustChangePassword: !!r.must_change_password,
      isAdmin: !!r.is_admin,
      allowedModules: safeJsonParse(r.allowed_modules),
      permissions: safeJsonParse(r.permissions),
    }))
  );
});

// ─── POST /api/admin/users ─ create user ───────────────────────────────────────

router.post('/', requireAdmin, validate(createCredentialSchema), (req, res) => {
  const { sectorId, username, password, label } = req.body;

  const exists = queryOne('SELECT id FROM credentials WHERE username = ?', [username.toLowerCase()]);
  if (exists) return res.status(409).json({ error: 'Username já existe' });

  const hashedPassword = bcrypt.hashSync(password, 10);
  const id = `c_${uuid().slice(0, 8)}`;
  const isAdmin = sectorId === 'gerencia' ? 1 : 0;
  run(
    'INSERT INTO credentials (id, sector_id, username, password, label, active, must_change_password, is_admin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, sectorId, username.toLowerCase(), hashedPassword, label || sectorId, 1, 0, isAdmin]
  );

  logUserAction('create_user', username.toLowerCase(), req.user!.username, { sectorId, label });

  res.status(201).json({
    id,
    sectorId,
    username: username.toLowerCase(),
    label: label || sectorId,
    displayName: label || sectorId,
    active: true,
    mustChangePassword: false,
    isAdmin: !!isAdmin,
    allowedModules: null,
    permissions: null,
  });
});

// ─── PATCH /api/admin/users/:id ─ update user data ─────────────────────────────

router.patch('/:id', requireAdmin, validate(updateUserSchema), (req, res) => {
  const { id } = req.params;
  const { sectorId, label, displayName, active, isAdmin, allowedModules, permissions } = req.body;

  const existing = queryOne('SELECT * FROM credentials WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  // Prevent removing admin from the last admin
  if (existing.is_admin === 1 && isAdmin === 0) {
    const adminCount = queryOne('SELECT COUNT(*) as count FROM credentials WHERE is_admin = 1');
    if (adminCount && adminCount.count <= 1) {
      return res.status(403).json({ error: 'Não é possível remover o último administrador.' });
    }
  }

  const updates: string[] = [];
  const params: any[] = [];

  if (sectorId !== undefined) {
    updates.push('sector_id = ?');
    params.push(sectorId);
  }
  if (label !== undefined) {
    updates.push('label = ?');
    params.push(label);
  }
  if (displayName !== undefined) {
    updates.push('display_name = ?');
    params.push(displayName);
  }
  if (active !== undefined) {
    updates.push('active = ?');
    params.push(active);
  }
  if (isAdmin !== undefined) {
    updates.push('is_admin = ?');
    params.push(isAdmin ? 1 : 0);
  }
  if (allowedModules !== undefined) {
    updates.push('allowed_modules = ?');
    params.push(JSON.stringify(allowedModules));
  }
  if (permissions !== undefined) {
    updates.push('permissions = ?');
    params.push(JSON.stringify(permissions));
  }

  if (updates.length === 0) {
    return res.status(400).json({ error: 'Nenhum campo para atualizar' });
  }

  params.push(id);
  run(`UPDATE credentials SET ${updates.join(', ')} WHERE id = ?`, params);

  // Invalidate sessions if user was deactivated
  if (active === 0) {
    run('DELETE FROM sessions WHERE credential_id = ?', [id]);
  }

  logUserAction('update_user', existing.username, req.user!.username, { sectorId, label, displayName, active, isAdmin, allowedModules, permissions });

  res.json({ success: true });
});

// ─── DELETE /api/admin/users/:id ─ delete user ───────────────────────────────────

router.delete('/:id', requireAdmin, (req, res) => {
  const { id } = req.params;
  const existing = queryOne('SELECT username, is_admin FROM credentials WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  // Prevent deleting the last admin
  if (existing.is_admin === 1) {
    const adminCount = queryOne('SELECT COUNT(*) as count FROM credentials WHERE is_admin = 1');
    if (adminCount && adminCount.count <= 1) {
      return res.status(403).json({ error: 'Não é possível excluir o último administrador.' });
    }
  }

  run('DELETE FROM sessions WHERE credential_id = ?', [id]);
  run('DELETE FROM credentials WHERE id = ?', [id]);

  logUserAction('delete_user', existing.username, req.user!.username, {});

  res.json({ success: true });
});

// ─── PATCH /api/admin/users/:id/block ─ block user account ─────────────────────

router.patch('/:id/block', requireAdmin, (req, res) => {
  const { id } = req.params;
  const existing = queryOne('SELECT username, is_admin FROM credentials WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  // Prevent blocking the last admin
  if (existing.is_admin === 1) {
    const adminCount = queryOne('SELECT COUNT(*) as count FROM credentials WHERE is_admin = 1 AND active = 1');
    if (adminCount && adminCount.count <= 1) {
      return res.status(403).json({ error: 'Não é possível bloquear o último administrador ativo.' });
    }
  }

  // Set locked_until far future + deactivate
  run('UPDATE credentials SET active = 0, locked_until = ?, failed_login_attempts = ? WHERE id = ?', ['2099-12-31T23:59:59', 99, id]);
  // Invalidate all sessions
  run('DELETE FROM sessions WHERE credential_id = ?', [id]);

  logUserAction('block_user', existing.username, req.user!.username, {});

  res.json({ success: true });
});

// ─── PATCH /api/admin/users/:id/unblock ─ unblock user account ──────────────────

router.patch('/:id/unblock', requireAdmin, (req, res) => {
  const { id } = req.params;
  const existing = queryOne('SELECT username FROM credentials WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  run('UPDATE credentials SET active = 1, locked_until = NULL, failed_login_attempts = 0 WHERE id = ?', [id]);

  logUserAction('unblock_user', existing.username, req.user!.username, {});

  res.json({ success: true });
});

// ─── PATCH /api/admin/users/:id/force-password-change ──────────────────────────

router.patch('/:id/force-password-change', requireAdmin, (req, res) => {
  const { id } = req.params;
  const existing = queryOne('SELECT username FROM credentials WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  run('UPDATE credentials SET must_change_password = 1 WHERE id = ?', [id]);

  logUserAction('force_password_change', existing.username, req.user!.username, {});

  res.json({ success: true });
});

// ─── POST /api/admin/users/:id/reset-password ─ reset password ──────────────────

router.post('/:id/reset-password', requireAdmin, validate(resetPasswordSchema), (req, res) => {
  const { id } = req.params;
  const { newPassword } = req.body;

  if (!newPassword) {
    return res.status(400).json({ error: 'Nova senha é obrigatória.' });
  }

  const existing = queryOne('SELECT username FROM credentials WHERE id = ?', [id]);
  if (!existing) return res.status(404).json({ error: 'Usuário não encontrado' });

  const hashed = bcrypt.hashSync(newPassword, 10);
  run('UPDATE credentials SET password = ?, must_change_password = 1 WHERE id = ?', [hashed, id]);
  run('DELETE FROM sessions WHERE credential_id = ?', [id]);

  logUserAction('reset_password', existing.username, req.user!.username, {});

  res.json({ success: true });
});

// ─── GET /api/admin/users/audit ─ admin audit log for user actions ─────────────

router.get('/audit', requireAdmin, (_req, res) => {
  const rows = queryAll(
    `SELECT id, action, target_user, performed_by, details, created_at FROM user_audit_log ORDER BY created_at DESC LIMIT 500`
  );
  res.json(
    rows.map((r: any) => ({
      id: r.id,
      action: r.action,
      targetUser: r.target_user,
      performedBy: r.performed_by,
      details: safeJsonParse(r.details),
      createdAt: r.created_at,
    }))
  );
});

export default router;