import { Router } from 'express';
import {
  queryAll, queryOne, run,
  rowToRestTankBatch,
} from '../db/index.js';
import { emitProducaoUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/descanso/bateladas
router.get('/bateladas', (_req, res) => {
  const rows = queryAll("SELECT * FROM rest_tank_batches WHERE status = 'em_descanso' ORDER BY started_at ASC");
  res.json(rows.map(rowToRestTankBatch));
});

// GET /api/descanso/bateladas/todas
router.get('/bateladas/todas', (_req, res) => {
  const rows = queryAll('SELECT * FROM rest_tank_batches ORDER BY started_at DESC');
  res.json(rows.map(rowToRestTankBatch));
});

// POST /api/descanso/:id/finalizar
router.post('/:id/finalizar', requireSectors('descanso', 'producao', 'gerencia'), (req, res) => {
  const { id } = req.params;
  const batch = queryOne('SELECT * FROM rest_tank_batches WHERE id = ?', [id]);
  if (!batch) return res.status(404).json({ error: 'Batelada de descanso não encontrada' });
  if (batch.status !== 'em_descanso') return res.status(400).json({ error: 'Batelada não está em descanso' });

  run(`UPDATE rest_tank_batches SET status = 'concluido', finished_at = datetime('now') WHERE id = ?`, [id]);

  // Also update the source reactor batch to concluido
  run(`UPDATE reactor_batches SET status = 'concluido' WHERE id = ?`, [batch.source_batch_id]);

  // Update the reactor to inicio phase
  const reator = queryOne('SELECT * FROM reatores WHERE num = ?', [batch.source_reactor_id]);
  if (reator) {
    run("UPDATE reatores SET fase = 'inicio', lot_id = NULL WHERE num = ?", [batch.source_reactor_id]);
  }

  const updated = queryOne('SELECT * FROM rest_tank_batches WHERE id = ?', [id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToRestTankBatch(updated));
});

export default router;