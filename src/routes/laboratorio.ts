import { Router } from 'express';
import { v4 as uuid } from 'uuid';
import {
  queryAll, queryOne, run,
  rowToReanalysisRequest, rowToAcidificationCycle, rowToReactorBatch,
} from '../db/index.js';
import { emitProducaoUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/laboratorio/reanalises-pendentes
router.get('/reanalises-pendentes', (_req, res) => {
  const rows = queryAll("SELECT * FROM reactor_reanalysis_requests WHERE status = 'pendente' ORDER BY requested_at ASC");
  res.json(rows.map(rowToReanalysisRequest));
});

// POST /api/laboratorio/reanalises/:id/responder — Lab defines pH and acidification time
router.post('/reanalises/:id/responder', requireSectors('laboratorio', 'gerencia'), (req, res) => {
  const { id } = req.params;
  const { phMeasured, acidificationMinutes, observation } = req.body;

  const request = queryOne('SELECT * FROM reactor_reanalysis_requests WHERE id = ?', [id]);
  if (!request) return res.status(404).json({ error: 'Reanálise não encontrada' });
  if (request.status !== 'pendente') return res.status(400).json({ error: 'Reanálise já foi respondida' });

  run(
    `UPDATE reactor_reanalysis_requests SET status = 'respondida', answered_by = ?, answered_at = datetime('now'), ph_measured = ?, acidification_minutes = ?, observation = ? WHERE id = ?`,
    [req.user?.username || '', phMeasured, acidificationMinutes || null, observation || '', id]
  );

  // Create a new acidification cycle with the provided time
  const batch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [request.batch_id]);
  if (batch && acidificationMinutes) {
    // Determine next cycle number
    const existingCycles = queryAll('SELECT * FROM acidification_cycles WHERE batch_id = ?', [batch.id]);
    const nextCycleNum = existingCycles.length + 1;

    const cycleId = `ac_${uuid().slice(0, 8)}`;
    run(
      `INSERT INTO acidification_cycles (id, batch_id, cycle_number, ph_before, acidification_minutes, status, analyst_id)
       VALUES (?, ?, ?, ?, ?, 'tempo_definido', ?)`,
      [cycleId, batch.id, nextCycleNum, phMeasured, acidificationMinutes, req.user?.username || '']
    );

    // Update batch pH
    run('UPDATE reactor_batches SET current_ph = ? WHERE id = ?', [phMeasured, batch.id]);
  }

  const updated = queryOne('SELECT * FROM reactor_reanalysis_requests WHERE id = ?', [id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReanalysisRequest(updated));
});

// POST /api/laboratorio/reanalises/:id/ph-pos-ciclo — Lab provides pH after a cycle completes
router.post('/reanalises/:id/ph-pos-ciclo', requireSectors('laboratorio', 'gerencia'), (req, res) => {
  const { id } = req.params;
  const { phAfter, observation } = req.body;

  const request = queryOne('SELECT * FROM reactor_reanalysis_requests WHERE id = ?', [id]);
  if (!request) return res.status(404).json({ error: 'Reanálise não encontrada' });

  const PH_TARGET = 2.0; // configurable target

  if (phAfter <= PH_TARGET) {
    // pH approved — batch can go to descanso
    run(`UPDATE reactor_reanalysis_requests SET status = 'aprovada', answered_by = ?, answered_at = datetime('now'), ph_measured = ?, observation = ? WHERE id = ?`,
      [req.user?.username || '', phAfter, observation || '', id]);
    run(`UPDATE reactor_batches SET status = 'aprovado', current_ph = ?, acidification_status = 'complete' WHERE id = ?`,
      [phAfter, request.batch_id]);
  } else {
    // pH not approved — needs another cycle
    run(`UPDATE reactor_reanalysis_requests SET status = 'necessita_novo_ciclo', answered_by = ?, answered_at = datetime('now'), ph_measured = ?, observation = ? WHERE id = ?`,
      [req.user?.username || '', phAfter, observation || '', id]);

    // Create a new reanalysis request for the next cycle
    const newRequestId = `rr_${uuid().slice(0, 8)}`;
    run(
      `INSERT INTO reactor_reanalysis_requests (id, batch_id, reactor_id, status, requested_by, requested_at)
       VALUES (?, ?, ?, 'pendente', ?, datetime('now'))`,
      [newRequestId, request.batch_id, request.reactor_id, req.user?.username || '']
    );
  }

  const updated = queryOne('SELECT * FROM reactor_reanalysis_requests WHERE id = ?', [id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReanalysisRequest(updated));
});

export default router;