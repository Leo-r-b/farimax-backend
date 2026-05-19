import { Router } from 'express';
import { queryAll, queryOne, run, rowToTanquePulmao } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import { emitTanquePulmaoUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/tanque-pulmao
router.get('/', (_req, res) => {
  const rows = queryAll('SELECT * FROM tanque_pulmao ORDER BY data_entrada DESC');
  res.json(rows.map(rowToTanquePulmao));
});

// GET /api/tanque-pulmao/resumo — AGT medio ponderado + volume total + oleo disponivel
router.get('/resumo', (_req, res) => {
  const rows = queryAll("SELECT volume, agt_entrada, temperatura FROM tanque_pulmao WHERE status IN ('no_tanque', 'em_processo')");

  let volumeTotal = 0;
  let agtWeightedSum = 0;
  let tempSum = 0;

  for (const r of rows) {
    const vol = r.volume || 0;
    const agt = r.agt_entrada || 0;
    volumeTotal += vol;
    agtWeightedSum += vol * agt;
    tempSum += r.temperatura || 0;
  }

  const agtMedioPonderado = volumeTotal > 0 ? agtWeightedSum / volumeTotal : 0;
  const temperaturaMedia = rows.length > 0 ? tempSum / rows.length : 0;
  const oleoDisponivel = volumeTotal * (agtMedioPonderado / 100);

  res.json({
    volumeTotal,
    agtMedioPonderado: Math.round(agtMedioPonderado * 100) / 100,
    oleoDisponivel: Math.round(oleoDisponivel * 100) / 100,
    temperaturaMedia: Math.round(temperaturaMedia * 10) / 10,
    totalEntradas: rows.length,
  });
});

// POST /api/tanque-pulmao — add entry from reactor transfer
router.post('/', requireSectors('producao', 'tridecanter', 'estoque'), (req, res) => {
  const id = `tp_${uuid().slice(0, 8)}`;
  const nodeId = `ntp_${uuid().slice(0, 8)}`;

  run(`INSERT INTO tanque_pulmao (id, node_id, reator_num, lot_id, volume, agt_entrada, temperatura, ph_saida, data_entrada, status, observacoes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?)`,
    [id, nodeId, req.body.reatorNum || '', req.body.lotId || '', req.body.volume || 0, req.body.agtEntrada || 0, req.body.temperatura || 0, req.body.phSaida || 0, req.body.status || 'no_tanque', req.body.observacoes || '']);

  const row = queryOne('SELECT * FROM tanque_pulmao WHERE id = ?', [id]);
  const io: Server = req.app.get('io');
  try { emitTanquePulmaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.status(201).json(rowToTanquePulmao(row));
});

// PATCH /api/tanque-pulmao/:nodeId
router.patch('/:nodeId', requireSectors('producao', 'tridecanter', 'estoque'), (req, res) => {
  const { nodeId } = req.params;
  const fields = req.body;

  const allowedFields = new Set(['volume', 'agt_entrada', 'temperatura', 'ph_saida', 'data_saida', 'status', 'observacoes']);
  const updates: string[] = [];
  const values: any[] = [];

  for (const [key, value] of Object.entries(fields)) {
    if (allowedFields.has(key)) {
      updates.push(`${key} = ?`);
      values.push(value);
    }
  }

  if (updates.length === 0) {
    const row = queryOne('SELECT * FROM tanque_pulmao WHERE node_id = ?', [nodeId]);
    return row ? res.json(rowToTanquePulmao(row)) : res.status(404).json({ error: 'Tanque Pulmão entry not found' });
  }

  updates.push("updated_at = datetime('now')");
  values.push(nodeId);

  run(`UPDATE tanque_pulmao SET ${updates.join(', ')} WHERE node_id = ?`, values);

  const row = queryOne('SELECT * FROM tanque_pulmao WHERE node_id = ?', [nodeId]);
  if (!row) return res.status(404).json({ error: 'Tanque Pulmão entry not found' });
  const io: Server = req.app.get('io');
  try { emitTanquePulmaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToTanquePulmao(row));
});

// POST /api/tanque-pulmao/consumir — subtract volume when reactor starts
router.post('/consumir', requireSectors('producao', 'tridecanter'), (req, res) => {
  const { volume } = req.body;
  if (!volume || volume <= 0) return res.status(400).json({ error: 'Volume must be positive' });

  // Get current active entries ordered by data_entrada (FIFO)
  const rows = queryAll("SELECT * FROM tanque_pulmao WHERE status IN ('no_tanque', 'em_processo') ORDER BY data_entrada ASC");

  let remaining = Number(volume);
  const consumed: any[] = [];
  let agtWeightedSum = 0;
  let totalVolumeConsumed = 0;

  for (const row of rows) {
    if (remaining <= 0) break;
    const available = row.volume || 0;
    if (available <= 0) continue;

    if (available <= remaining) {
      // Consume entire entry
      run("UPDATE tanque_pulmao SET volume = 0, status = 'transferido', data_saida = datetime('now'), updated_at = datetime('now') WHERE id = ?", [row.id]);
      consumed.push({ ...row, volumeConsumed: available });
      agtWeightedSum += available * (row.agt_entrada || 0);
      totalVolumeConsumed += available;
      remaining -= available;
    } else {
      // Partially consume
      const newVol = available - remaining;
      run("UPDATE tanque_pulmao SET volume = ?, updated_at = datetime('now') WHERE id = ?", [newVol, row.id]);
      consumed.push({ ...row, volumeConsumed: remaining });
      agtWeightedSum += remaining * (row.agt_entrada || 0);
      totalVolumeConsumed += remaining;
      remaining = 0;
    }
  }

  const agtMedioConsumido = totalVolumeConsumed > 0 ? Math.round((agtWeightedSum / totalVolumeConsumed) * 100) / 100 : 0;

  const io: Server = req.app.get('io');
  try { emitTanquePulmaoUpdate(io); } catch (e) { console.error('Socket emit error:', e); }

  res.json({
    consumed: consumed.length,
    volumeRequested: Number(volume),
    volumeRemaining: remaining,
    agtMedioConsumido,
    totalVolumeConsumed,
  });
});

export default router;
