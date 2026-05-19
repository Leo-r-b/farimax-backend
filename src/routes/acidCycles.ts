import { Router } from 'express';
import { v4 as uuid } from 'uuid';
import {
  queryAll, queryOne, run,
  rowToAcidificationCycle,
} from '../db/index.js';
import { emitProducaoUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/ciclos/:batchId — list cycles for a batch
router.get('/:batchId', (req, res) => {
  const { batchId } = req.params;
  const cycles = queryAll('SELECT * FROM acidification_cycles WHERE batch_id = ? ORDER BY cycle_number ASC', [batchId]);
  res.json(cycles.map(rowToAcidificationCycle));
});

// POST /api/ciclos/:batchId/criar — create a new cycle (Lab defines acidification time)
router.post('/:batchId/criar', requireSectors('laboratorio', 'gerencia'), (req, res) => {
  const { batchId } = req.params;
  const { acidificationMinutes, phBefore } = req.body;

  const batch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [batchId]);
  if (!batch) return res.status(404).json({ error: 'Batelada não encontrada' });

  // Determine next cycle number
  const existingCycles = queryAll('SELECT * FROM acidification_cycles WHERE batch_id = ?', [batchId]);
  const nextCycleNum = existingCycles.length + 1;

  const id = `ac_${uuid().slice(0, 8)}`;
  const status = acidificationMinutes ? 'tempo_definido' : 'aguardando_pH';

  run(
    `INSERT INTO acidification_cycles (id, batch_id, cycle_number, ph_before, acidification_minutes, min_temperature_required, status, analyst_id)
     VALUES (?, ?, ?, ?, ?, 80, ?, ?)`,
    [id, batchId, nextCycleNum, phBefore || batch.current_ph, acidificationMinutes || null, status, req.user?.username || '']
  );

  // Update batch status
  if (batch.status === 'aquecendo') {
    run(`UPDATE reactor_batches SET status = 'acidificando', acidification_status = 'pending' WHERE id = ?`, [batchId]);
  }

  const cycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.status(201).json(rowToAcidificationCycle(cycle));
});

// POST /api/ciclos/:cycleId/iniciar — Production starts the acidification timer
router.post('/:cycleId/iniciar', requireSectors('producao', 'gerencia'), (req, res) => {
  const { cycleId } = req.params;
  const cycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [cycleId]);
  if (!cycle) return res.status(404).json({ error: 'Ciclo não encontrado' });

  if (cycle.status !== 'pronto_para_iniciar' && cycle.status !== 'aguardando_80_graus' && cycle.status !== 'tempo_definido') {
    return res.status(400).json({ error: `Ciclo não está pronto para iniciar (status: ${cycle.status})` });
  }

  // Check temperature
  const batch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [cycle.batch_id]);
  if (batch && batch.current_temperature < 80) {
    return res.status(400).json({ error: `Temperatura do reator (${batch.current_temperature}°C) abaixo de 80°C` });
  }

  run(
    `UPDATE acidification_cycles SET status = 'em_andamento', started_at = datetime('now'), temperature_at_start = ?, started_by = ? WHERE id = ?`,
    [batch?.current_temperature || 80, req.user?.username || '', cycleId]
  );

  run(`UPDATE reactor_batches SET status = 'acidificando', acidification_status = 'in_progress' WHERE id = ?`, [cycle.batch_id]);

  const updatedCycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [cycleId]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToAcidificationCycle(updatedCycle));
});

// POST /api/ciclos/:cycleId/finalizar — Production finishes the acidification
router.post('/:cycleId/finalizar', requireSectors('producao', 'gerencia'), (req, res) => {
  const { cycleId } = req.params;
  const { phAfter, observation } = req.body;

  const cycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [cycleId]);
  if (!cycle) return res.status(404).json({ error: 'Ciclo não encontrado' });
  if (cycle.status !== 'em_andamento') return res.status(400).json({ error: 'Ciclo não está em andamento' });

  run(
    `UPDATE acidification_cycles SET ph_after = ?, status = 'finalizado_aguardando_reanalise', finished_at = datetime('now'), observation = ? WHERE id = ?`,
    [phAfter, observation || '', cycleId]
  );

  // Create reanalysis request for lab
  const batch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [cycle.batch_id]);
  if (batch) {
    run('UPDATE reactor_batches SET current_ph = ?, status = \'ph_check\', acidification_status = \'pending\' WHERE id = ?',
      [phAfter, cycle.batch_id]);

    const requestId = `rr_${uuid().slice(0, 8)}`;
    run(
      `INSERT INTO reactor_reanalysis_requests (id, batch_id, reactor_id, status, requested_by, requested_at)
       VALUES (?, ?, ?, 'pendente', ?, datetime('now'))`,
      [requestId, cycle.batch_id, batch.reactor_id, req.user?.username || '']
    );
  }

  const updatedCycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [cycleId]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToAcidificationCycle(updatedCycle));
});

export default router;