import { Router, Request, Response } from 'express';
import { run, queryOne, queryAll, getDb, deleteLoteAndRelated } from '../db/index.js';
import { seed } from '../db/seed.js';
import { emitLotesUpdate, emitReatoresUpdate, emitAnalisesUpdate, emitLaudosUpdate } from '../socket.js';
import { requireAdmin } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// Auth is applied globally. requireAdmin is imported from middleware/auth.ts
// for admin-only routes.

// Helper to emit socket updates after mutations
function emitAllUpdates(req: Request) {
  const io: Server = req.app.get('io');
  try { emitLotesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  try { emitReatoresUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  try { emitAnalisesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  try { emitLaudosUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
}

// Data tables only — NEVER include credentials (would lock everyone out)
const DATA_TABLES = ['audit_log', 'sessions', 'processo_log', 'tanque_pulmao', 'lotes', 'reatores', 'analises', 'laudos'];

// ── DELETE /api/admin/clear — clear all DATA rows, keep structure and credentials ──
router.delete('/clear', requireAdmin, (req, res) => {
  for (const table of DATA_TABLES) {
    run(`DELETE FROM ${table}`);
  }

  emitAllUpdates(req);
  console.log('[Admin] Database cleared (structure preserved, no seed)');
  res.json({ success: true, message: 'Dados limpos. Estrutura e logins preservados.' });
});

// ── DELETE /api/admin/reset — clear data then re-seed with examples ──
router.delete('/reset', requireAdmin, (req, res) => {
  for (const table of DATA_TABLES) {
    run(`DELETE FROM ${table}`);
  }

  seed();
  emitAllUpdates(req);
  console.log('[Admin] Database reset and re-seeded');
  res.json({ success: true, message: 'Dados limpos e restaurados com exemplos.' });
});

// ── POST /api/admin/seed — add example data without clearing existing ──
router.post('/seed', requireAdmin, (req, res) => {
  seed(true);
  emitAllUpdates(req);
  console.log('[Admin] Database seeded with example data');
  res.json({ success: true, message: 'Dados de exemplo adicionados.' });
});

// ── GET /api/admin/stats — database stats ──
router.get('/stats', requireAdmin, (_req, res) => {
  const lotes = queryOne('SELECT COUNT(*) as count FROM lotes');
  const reatores = queryOne('SELECT COUNT(*) as count FROM reatores');
  const analises = queryOne('SELECT COUNT(*) as count FROM analises');
  const laudos = queryOne('SELECT COUNT(*) as count FROM laudos');

  res.json({
    lotes: lotes?.count ?? 0,
    reatores: reatores?.count ?? 0,
    analises: analises?.count ?? 0,
    laudos: laudos?.count ?? 0,
  });
});

// ── GET /api/admin/tables — dump all data with optional search/filter ──
router.get('/tables', requireAdmin, (req, res) => {
  const search = ((req.query.search as string) || '').trim().toLowerCase();
  const date = req.query.date as string | undefined;

  let lotes = queryAll('SELECT * FROM lotes ORDER BY created_at DESC');
  let reatores = queryAll('SELECT * FROM reatores ORDER BY num ASC');
  let analises = queryAll('SELECT * FROM analises ORDER BY created_at DESC');
  let laudos = queryAll('SELECT * FROM laudos ORDER BY created_at DESC');
  const auditLog = queryAll('SELECT * FROM audit_log ORDER BY changed_at DESC');

  if (search) {
    lotes = lotes.filter((r: any) =>
      (r.lot_id || '').toLowerCase().includes(search) ||
      (r.placa || '').toLowerCase().includes(search) ||
      (r.placa_carreta || '').toLowerCase().includes(search) ||
      (r.motorista || '').toLowerCase().includes(search) ||
      (r.fornecedor || '').toLowerCase().includes(search) ||
      (r.produto || '').toLowerCase().includes(search) ||
      (r.status || '').toLowerCase().includes(search)
    );
    reatores = reatores.filter((r: any) =>
      (r.lot_id || '').toLowerCase().includes(search) ||
      (r.operador || '').toLowerCase().includes(search) ||
      (r.num || '').toLowerCase().includes(search) ||
      (r.fase || '').toLowerCase().includes(search)
    );
    analises = analises.filter((r: any) =>
      (r.lot_id || '').toLowerCase().includes(search) ||
      (r.analista || '').toLowerCase().includes(search) ||
      (r.resultado || '').toLowerCase().includes(search)
    );
    laudos = laudos.filter((r: any) =>
      (r.lot_id || '').toLowerCase().includes(search) ||
      (r.analista || '').toLowerCase().includes(search) ||
      (r.nr_laudo || '').toLowerCase().includes(search) ||
      (r.resultado || '').toLowerCase().includes(search)
    );
  }

  if (date) {
    lotes = lotes.filter((r: any) => {
      const created = (r.created_at || '').split('T')[0].split(' ')[0];
      return created === date;
    });
  }

  res.json({ lotes, reatores, analises, laudos, auditLog });
});

// ── GET /api/admin/export — download the .db file ──
router.get('/export', requireAdmin, (_req, res) => {
  const database = getDb();
  const data = database.export();
  const buffer = Buffer.from(data);

  res.setHeader('Content-Type', 'application/x-sqlite3');
  res.setHeader('Content-Disposition', 'attachment; filename="farimax_backup.db"');
  res.send(buffer);
});

// ── DELETE /api/admin/lotes/:nodeId ──
router.delete('/lotes/:nodeId', requireAdmin, (req, res) => {
  const { nodeId } = req.params;
  const existing = queryOne('SELECT id, lot_id FROM lotes WHERE node_id = ?', [nodeId]);
  if (!existing) return res.status(404).json({ error: 'Lote not found' });

  deleteLoteAndRelated(nodeId);
  emitAllUpdates(req);
  res.json({ success: true, deleted: existing.lot_id || nodeId });
});

// ── DELETE /api/admin/reatores/:nodeId ──
router.delete('/reatores/:nodeId', requireAdmin, (req, res) => {
  const { nodeId } = req.params;
  const existing = queryOne('SELECT id, num FROM reatores WHERE node_id = ?', [nodeId]);
  if (!existing) return res.status(404).json({ error: 'Reator not found' });

  run('DELETE FROM reatores WHERE node_id = ?', [nodeId]);
  emitAllUpdates(req);
  res.json({ success: true, deleted: `Reator ${existing.num}` });
});

// ── DELETE /api/admin/analises/:nodeId ──
router.delete('/analises/:nodeId', requireAdmin, (req, res) => {
  const { nodeId } = req.params;
  const existing = queryOne('SELECT id, lot_id FROM analises WHERE node_id = ?', [nodeId]);
  if (!existing) return res.status(404).json({ error: 'Analise not found' });

  run('DELETE FROM analises WHERE node_id = ?', [nodeId]);
  emitAllUpdates(req);
  res.json({ success: true, deleted: existing.lot_id || nodeId });
});

// ── DELETE /api/admin/laudos/:nodeId ──
router.delete('/laudos/:nodeId', requireAdmin, (req, res) => {
  const { nodeId } = req.params;
  const existing = queryOne('SELECT id, lot_id FROM laudos WHERE node_id = ?', [nodeId]);
  if (!existing) return res.status(404).json({ error: 'Laudo not found' });

  run('DELETE FROM laudos WHERE node_id = ?', [nodeId]);
  emitAllUpdates(req);
  res.json({ success: true, deleted: existing.lot_id || nodeId });
});

export default router;