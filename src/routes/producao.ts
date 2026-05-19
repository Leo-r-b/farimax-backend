import { Router } from 'express';
import { v4 as uuid } from 'uuid';
import {
  queryAll, queryOne, run,
  rowToReactorBatch, rowToReactorBatchSource, rowToAcidificationCycle, rowToRestTankBatch,
  rowToReator, getTankPulmaoComposition,
} from '../db/index.js';
import { emitReatoresUpdate, emitProducaoUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

const MAX_REACTOR_CAPACITY = 16000; // kg — configurable

// ─── Bateladas ────────────────────────────────────────────────────────────────

// GET /api/producao/bateladas
router.get('/bateladas', (_req, res) => {
  const rows = queryAll('SELECT * FROM reactor_batches ORDER BY created_at DESC');
  const bateladas = rows.map(rowToReactorBatch);
  // Attach sources for each batch
  for (const b of bateladas) {
    const srcs = queryAll('SELECT * FROM reactor_batch_sources WHERE batch_id = ?', [b.id]);
    b.sources = srcs.map(rowToReactorBatchSource);
  }
  res.json(bateladas);
});

// GET /api/producao/reatores/:id/batelada-ativa
router.get('/reatores/:id/batelada-ativa', (req, res) => {
  const { id } = req.params;
  const row = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [id, 'concluido', 'vazio']);
  if (!row) return res.json(null);
  const batch = rowToReactorBatch(row);
  const srcs = queryAll('SELECT * FROM reactor_batch_sources WHERE batch_id = ?', [batch.id]);
  batch.sources = srcs.map(rowToReactorBatchSource);
  res.json(batch);
});

// POST /api/producao/reatores/:id/criar-batelada
router.post('/reatores/:id/criar-batelada', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const reator = queryOne('SELECT * FROM reatores WHERE num = ?', [reactorId]);
  if (!reator) return res.status(404).json({ error: 'Reator não encontrado' });

  const existing = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (existing) return res.status(400).json({ error: 'Reator já possui batelada ativa' });

  const id = `rb_${uuid().slice(0, 8)}`;
  const createdBy = req.user?.username || '';
  run(
    `INSERT INTO reactor_batches (id, reactor_id, status, total_quantity, theoretical_agt, current_ph, ph_target, acidification_status, current_temperature, created_by)
     VALUES (?, ?, 'vazio', 0, 0, NULL, 2.0, 'none', 25, ?)`,
    [id, reactorId, createdBy]
  );

  const row = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.status(201).json(rowToReactorBatch(row));
});

// POST /api/producao/reatores/:id/adicionar-tanque-pulmao
router.post('/reatores/:id/adicionar-tanque-pulmao', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const { quantity } = req.body;
  const qty = Number(quantity);

  if (!qty || qty <= 0) return res.status(400).json({ error: 'Quantidade deve ser positiva' });

  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.status(400).json({ error: 'Reator não possui batelada ativa' });
  if (batch.status !== 'vazio' && batch.status !== 'carregando') {
    return res.status(400).json({ error: `Batelada está em status '${batch.status}', não pode receber mais carga` });
  }

  if ((batch.total_quantity || 0) + qty > MAX_REACTOR_CAPACITY) {
    return res.status(400).json({ error: `Quantidade excede limite de ${MAX_REACTOR_CAPACITY} kg. Atual: ${batch.total_quantity || 0} kg, solicitado: ${qty} kg` });
  }

  // Get tank composition for AGT
  const comp = getTankPulmaoComposition();
  if (comp.totalQuantity < qty) {
    return res.status(400).json({ error: `Estoque insuficiente no tanque pulmão. Disponível: ${comp.totalQuantity} kg, Solicitado: ${qty} kg` });
  }

  const agtUsed = comp.agtAverage;
  const potentialAcidUsed = comp.entries.length > 0
    ? comp.entries.reduce((sum: number, e: any) => sum + e.potentialAcid * (e.quantity / comp.totalQuantity), 0)
    : 0;

  // Create movement record (exit from tank)
  const movId = `tpm_${uuid().slice(0, 8)}`;
  const beforeStock = comp.totalQuantity;
  const afterStock = beforeStock - qty;
  const beforeAgt = comp.agtAverage;
  // After removing qty, recalculate average from remaining entries
  let afterAgt = 0;
  if (afterStock > 0) {
    const remainingWeightedAgt = comp.entries.reduce((sum: number, e: any) => {
      const entryRemaining = Math.max(0, e.quantity - Math.min(qty, e.quantity)); // simplified
      return sum + e.agtPercentual * entryRemaining;
    }, 0);
    const remainingQty = Math.max(0, comp.totalQuantity - qty);
    afterAgt = remainingQty > 0 ? remainingWeightedAgt / remainingQty : 0;
  }

  run(
    `INSERT INTO tank_pulmao_movements (id, type, quantity, agt_average_used, potential_acid, destination_reactor_id, destination_batch_id, before_stock, after_stock, before_agt_average, after_agt_average, created_by)
     VALUES (?, 'exit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [movId, qty, agtUsed, potentialAcidUsed, reactorId, batch.id, beforeStock, afterStock, beforeAgt, afterAgt, req.user?.username || '']
  );

  // Subtract from tank entries (FIFO from oldest confirmed entry)
  let remaining = qty;
  const entries = queryAll("SELECT * FROM tank_pulmao_entries WHERE status = 'confirmada' ORDER BY created_at ASC");
  for (const entry of entries) {
    if (remaining <= 0) break;
    const avail = entry.quantity;
    if (avail <= 0) continue;
    if (avail <= remaining) {
      run('DELETE FROM tank_pulmao_entries WHERE id = ?', [entry.id]);
      remaining -= avail;
    } else {
      run('UPDATE tank_pulmao_entries SET quantity = quantity - ? WHERE id = ?', [remaining, entry.id]);
      remaining = 0;
    }
  }

  // Create source record for the batch
  const srcId = `rbs_${uuid().slice(0, 8)}`;
  run(
    `INSERT INTO reactor_batch_sources (id, batch_id, source_type, tanque_pulmao_movement_id, quantity, agt_percentual, potential_acid)
     VALUES (?, ?, 'tanque_pulmao', ?, ?, ?, ?)`,
    [srcId, batch.id, movId, qty, agtUsed, potentialAcidUsed]
  );

  // Update batch totals
  const newTotalQty = (batch.total_quantity || 0) + qty;
  // Recalculate theoretical AGT as weighted average
  const allSources = queryAll('SELECT * FROM reactor_batch_sources WHERE batch_id = ?', [batch.id]);
  let weightedAgtSum = 0;
  let totalSourceQty = 0;
  for (const s of allSources) {
    weightedAgtSum += s.quantity * s.agt_percentual;
    totalSourceQty += s.quantity;
  }
  const newAgt = totalSourceQty > 0 ? weightedAgtSum / totalSourceQty : 0;

  const newStatus = newTotalQty >= MAX_REACTOR_CAPACITY ? 'carregando' : 'carregando';
  run(
    `UPDATE reactor_batches SET total_quantity = ?, theoretical_agt = ?, status = ? WHERE id = ?`,
    [newTotalQty, newAgt, 'carregando', batch.id]
  );

  const updatedBatch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [batch.id]);
  const result = rowToReactorBatch(updatedBatch);
  result.sources = queryAll('SELECT * FROM reactor_batch_sources WHERE batch_id = ?', [batch.id]).map(rowToReactorBatchSource);

  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(result);
});

// POST /api/producao/reatores/:id/marcar-completo
router.post('/reatores/:id/marcar-completo', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.status(400).json({ error: 'Reator não possui batelada ativa' });
  if (batch.status !== 'carregando') return res.status(400).json({ error: 'Batelada deve estar em status carregando' });

  run(`UPDATE reactor_batches SET status = 'completo', completed_at = datetime('now') WHERE id = ?`, [batch.id]);

  const updatedBatch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [batch.id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReactorBatch(updatedBatch));
});

// PATCH /api/producao/reatores/:id/temperatura
router.patch('/reatores/:id/temperatura', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const { temperature } = req.body;
  if (typeof temperature !== 'number') return res.status(400).json({ error: 'Temperatura inválida' });

  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.status(400).json({ error: 'Reator não possui batelada ativa' });

  run('UPDATE reactor_batches SET current_temperature = ? WHERE id = ?', [temperature, batch.id]);
  // Also update the legacy reator table
  run('UPDATE reatores SET temp = ? WHERE num = ?', [temperature, reactorId]);

  const updatedBatch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [batch.id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); emitReatoresUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReactorBatch(updatedBatch));
});

// POST /api/producao/reatores/:id/iniciar-aquecimento
router.post('/reatores/:id/iniciar-aquecimento', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.status(400).json({ error: 'Reator não possui batelada ativa' });
  if (batch.status !== 'completo') return res.status(400).json({ error: 'Batelada deve estar completa para iniciar aquecimento' });

  run(`UPDATE reactor_batches SET status = 'aquecendo', acidification_status = 'pending' WHERE id = ?`, [batch.id]);
  run("UPDATE reatores SET fase = 'aquecimento', data_inicio_fase = datetime('now') WHERE num = ?", [reactorId]);

  const updatedBatch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [batch.id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); emitReatoresUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReactorBatch(updatedBatch));
});

// POST /api/producao/reatores/:id/iniciar-acidificacao
router.post('/reatores/:id/iniciar-acidificacao', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.status(400).json({ error: 'Reator não possui batelada ativa' });
  if (batch.current_temperature < 80) return res.status(400).json({ error: 'Temperatura deve ser ≥ 80°C para iniciar acidificação' });

  // Find the latest cycle for this batch
  const latestCycle = queryOne('SELECT * FROM acidification_cycles WHERE batch_id = ? ORDER BY cycle_number DESC LIMIT 1', [batch.id]);
  if (!latestCycle) return res.status(400).json({ error: 'Nenhum ciclo de acidificação definido pelo laboratório' });
  if (latestCycle.status !== 'pronto_para_iniciar' && latestCycle.status !== 'aguardando_80_graus') {
    return res.status(400).json({ error: `Ciclo não está pronto para iniciar (status: ${latestCycle.status})` });
  }

  run(`UPDATE acidification_cycles SET status = 'em_andamento', started_at = datetime('now'), temperature_at_start = ?, started_by = ? WHERE id = ?`,
    [batch.current_temperature, req.user?.username || '', latestCycle.id]);

  run(`UPDATE reactor_batches SET status = 'acidificando', acidification_status = 'in_progress' WHERE id = ?`, [batch.id]);
  run("UPDATE reatores SET fase = 'acidificacao', data_inicio_fase = datetime('now') WHERE num = ?", [reactorId]);

  const updatedBatch = queryOne('SELECT * FROM reactor_batches WHERE id = ?', [batch.id]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); emitReatoresUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReactorBatch(updatedBatch));
});

// POST /api/producao/reatores/:id/enviar-descanso
router.post('/reatores/:id/enviar-descanso', requireSectors('producao', 'gerencia'), (req, res) => {
  const reactorId = req.params.id;
  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.status(400).json({ error: 'Reator não possui batelada ativa' });
  if (batch.status !== 'aprovado') return res.status(400).json({ error: 'Batelada deve ter pH aprovado para enviar ao descanso' });

  const { quantity, phFinal, agtPercentual } = req.body;
  const qty = Number(quantity) || batch.total_quantity;
  const ph = Number(phFinal) || batch.current_ph;
  const agt = Number(agtPercentual) || batch.theoretical_agt;

  // Create rest tank batch
  const restId = `rtb_${uuid().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const expectedFinishAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  run(
    `INSERT INTO rest_tank_batches (id, source_reactor_id, source_batch_id, quantity, agt_percentual, ph_final, started_at, expected_finish_at, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'em_descanso', ?)`,
    [restId, reactorId, batch.id, qty, agt, ph, startedAt, expectedFinishAt, req.user?.username || '']
  );

  run(`UPDATE reactor_batches SET status = 'descanso', sent_to_rest_at = datetime('now') WHERE id = ?`, [batch.id]);
  run("UPDATE reatores SET fase = 'transferencia' WHERE num = ?", [reactorId]);

  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); emitReatoresUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToRestTankBatch(queryOne('SELECT * FROM rest_tank_batches WHERE id = ?', [restId])));
});

// ─── Acidification Cycles ─────────────────────────────────────────────────────

// GET /api/producao/reatores/:id/ciclos
router.get('/reatores/:id/ciclos', (req, res) => {
  const reactorId = req.params.id;
  const batch = queryOne('SELECT * FROM reactor_batches WHERE reactor_id = ? AND status NOT IN (?,?,?,?,?)', [reactorId, 'concluido', 'vazio']);
  if (!batch) return res.json([]);
  const cycles = queryAll('SELECT * FROM acidification_cycles WHERE batch_id = ? ORDER BY cycle_number ASC', [batch.id]);
  res.json(cycles.map(rowToAcidificationCycle));
});

// POST /api/producao/reatores/:id/ciclos/:cycleId/finalizar
router.post('/reatores/:id/ciclos/:cycleId/finalizar', requireSectors('producao', 'gerencia'), (req, res) => {
  const { cycleId } = req.params;
  const { phAfter, observation } = req.body;

  const cycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [cycleId]);
  if (!cycle) return res.status(404).json({ error: 'Ciclo não encontrado' });
  if (cycle.status !== 'em_andamento') return res.status(400).json({ error: 'Ciclo não está em andamento' });

  run(
    `UPDATE acidification_cycles SET ph_after = ?, status = 'finalizado_aguardando_reanalise', finished_at = datetime('now'), observation = ? WHERE id = ?`,
    [phAfter, observation || '', cycleId]
  );

  // Update batch current pH
  run('UPDATE reactor_batches SET current_ph = ? WHERE id = ?', [phAfter, cycle.batch_id]);

  const updatedCycle = queryOne('SELECT * FROM acidification_cycles WHERE id = ?', [cycleId]);
  const io: Server = req.app.get('io');
  try { emitProducaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToAcidificationCycle(updatedCycle));
});

export default router;