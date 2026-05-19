import { Router } from 'express';
import { queryAll, queryOne, run, rowToLaudo } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import { emitLaudosUpdate } from '../socket.js';
import { sendNotification } from '../services/notifications.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/laudos
router.get('/', (_req, res) => {
  const rows = queryAll('SELECT * FROM laudos ORDER BY created_at DESC');
  res.json(rows.map(rowToLaudo));
});

// GET /api/laudos/:nodeId — fetch a single laudo
router.get('/:nodeId', (req, res) => {
  const row = queryOne('SELECT * FROM laudos WHERE node_id = ?', [req.params.nodeId]);
  if (!row) return res.status(404).json({ error: 'Laudo not found' });
  res.json(rowToLaudo(row));
});

// POST /api/laudos
router.post('/', requireSectors('laboratorio'), (req, res) => {
  const id = `ld_${uuid().slice(0, 8)}`;
  const nodeId = `nld_${uuid().slice(0, 8)}`;

  run(`INSERT INTO laudos (id, node_id, lot_id, umidade_impureza, cor, agt, ph_produto, sabao, claridade, rendimento, peso_final, resultado, observacao, foto, data_laudo, analista, nr_laudo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, nodeId, req.body.lotId || '', req.body.umidadeImpureza ?? '', req.body.cor ?? '',
     req.body.agt ?? 0, req.body.phProduto || null,
     req.body.sabao || 0, req.body.claridade || 'cristalino', req.body.rendimento || 0,
     req.body.pesoFinal || 0, req.body.resultado || 'pendente',
     req.body.observacao ?? '', req.body.foto ?? '',
     req.body.dataLaudo || new Date().toISOString().split('T')[0],
     req.body.analista || null, req.body.nrLaudo || null]);

  const row = queryOne('SELECT * FROM laudos WHERE id = ?', [id]);
  const laudo = rowToLaudo(row);

  // Emit socket update and ticket_generated notification
  const io: Server = req.app.get('io');
  try { emitLaudosUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  try {
    sendNotification(io, {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'ticket_generated',
      sector: 'laboratorio',
      title: 'Laudo Gerado',
      message: `Laudo ${laudo.nrLaudo || laudo.nodeId} gerado para lote ${laudo.lotId || ''}`,
      lotId: laudo.lotId,
      changedBy: req.body._changedBy || 'operator',
      timestamp: new Date().toISOString(),
    });
  } catch (e) { console.error('Notification emit error:', e); }

  res.status(201).json(laudo);
});

// PATCH /api/laudos/:nodeId
router.patch('/:nodeId', requireSectors('laboratorio'), (req, res) => {
  const { nodeId } = req.params;
  const fields = req.body;

  const camelToSnake: Record<string, string> = {
    umidadeImpureza: 'umidade_impureza', cor: 'cor', agt: 'agt', phProduto: 'ph_produto',
    sabao: 'sabao', claridade: 'claridade', rendimento: 'rendimento', pesoFinal: 'peso_final',
    resultado: 'resultado', observacao: 'observacao', foto: 'foto',
    dataLaudo: 'data_laudo', analista: 'analista', nrLaudo: 'nr_laudo',
  };

  const allowedFields = new Set(['umidade_impureza', 'cor', 'agt', 'ph_produto', 'sabao', 'claridade', 'rendimento', 'peso_final', 'resultado', 'observacao', 'foto', 'data_laudo', 'analista', 'nr_laudo']);
  const updates: string[] = [];
  const values: any[] = [];

  for (const [key, value] of Object.entries(fields)) {
    const col = camelToSnake[key] || key;
    if (allowedFields.has(col)) {
      updates.push(`${col} = ?`);
      values.push(value);
    }
  }

  if (updates.length === 0) {
    const row = queryOne('SELECT * FROM laudos WHERE node_id = ?', [nodeId]);
    return row ? res.json(rowToLaudo(row)) : res.status(404).json({ error: 'Laudo not found' });
  }

  updates.push("updated_at = datetime('now')");
  values.push(nodeId);

  run(`UPDATE laudos SET ${updates.join(', ')} WHERE node_id = ?`, values);

  const row = queryOne('SELECT * FROM laudos WHERE node_id = ?', [nodeId]);
  if (!row) return res.status(404).json({ error: 'Laudo not found' });

  // Emit socket update
  const io: Server = req.app.get('io');
  try { emitLaudosUpdate(io); } catch (e) { console.error('Socket emit error:', e); }

  res.json(rowToLaudo(row));
});

export default router;
