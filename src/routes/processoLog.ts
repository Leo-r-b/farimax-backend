import { Router } from 'express';
import { queryAll, run, rowToProcessoLog } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import { emitProcessoLogUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/processo-log — optional filters: ?reator_num=r1&lot_id=LOT-101
router.get('/', (req, res) => {
  const { reator_num, lot_id } = req.query;
  let sql = 'SELECT * FROM processo_log WHERE 1=1';
  const params: any[] = [];

  if (reator_num) {
    sql += ' AND reator_num = ?';
    params.push(reator_num);
  }
  if (lot_id) {
    sql += ' AND lot_id = ?';
    params.push(lot_id);
  }

  sql += ' ORDER BY timestamp DESC';
  const rows = queryAll(sql, params);
  res.json(rows.map(rowToProcessoLog));
});

// POST /api/processo-log — create log entry
router.post('/', requireSectors('producao'), (req, res) => {
  const id = `pl_${uuid().slice(0, 8)}`;
  const nodeId = `npl_${uuid().slice(0, 8)}`;

  run(`INSERT INTO processo_log (id, node_id, reator_num, lot_id, fase, acao, valor_anterior, valor_novo, operador, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [id, nodeId, req.body.reatorNum || '', req.body.lotId || null, req.body.fase || '', req.body.acao || '', req.body.valorAnterior || null, req.body.valorNovo || null, req.body.operador || null]);

  const row = queryAll('SELECT * FROM processo_log WHERE id = ?', [id]);
  if (row.length > 0) {
    const io: Server = req.app.get('io');
    try { emitProcessoLogUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
    res.status(201).json(rowToProcessoLog(row[0]));
  } else {
    res.status(500).json({ error: 'Failed to create log entry' });
  }
});

export default router;
