import { Router } from 'express';
import { queryAll, queryOne, run, rowToAnalise } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import { emitAnalisesUpdate } from '../socket.js';
import { sendNotification } from '../services/notifications.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/analises
router.get('/', (_req, res) => {
  const rows = queryAll('SELECT * FROM analises ORDER BY created_at DESC');
  res.json(rows.map(rowToAnalise));
});

// POST /api/analises
router.post('/', requireSectors('laboratorio'), (req, res) => {
  const id = `a_${uuid().slice(0, 8)}`;
  const nodeId = `na_${uuid().slice(0, 8)}`;

  run(`INSERT INTO analises (id, node_id, lot_id, umidade_impureza, cor_text, agt, resultado, analista, ph_produto, data_coleta, motivo_reprovacao, observacao, foto)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, nodeId, req.body.lotId || '', req.body.umidadeImpureza ?? '', req.body.cor ?? '',
     req.body.agt ?? 0, req.body.resultado || 'aguardando', req.body.analista || null,
     req.body.phProduto || null,
     req.body.dataColeta || null, req.body.motivoReprovacao || null,
     req.body.observacao || '', req.body.foto || '']);

  const row = queryOne('SELECT * FROM analises WHERE id = ?', [id]);

  // Emit socket update
  const io: Server = req.app.get('io');
  try { emitAnalisesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }

  // Notify that analysis was created
  try {
    const analise = rowToAnalise(row);
    sendNotification(io, {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'analysis_ready',
      sector: 'laboratorio',
      title: 'Análise Criada',
      message: `Análise para lote ${analise.lotId || ''} criada`,
      lotId: analise.lotId,
      changedBy: req.body._changedBy || 'operator',
      timestamp: new Date().toISOString(),
    });
  } catch (e) { console.error('Notification emit error:', e); }

  res.status(201).json(rowToAnalise(row));
});

// PATCH /api/analises/:nodeId
router.patch('/:nodeId', requireSectors('laboratorio'), (req, res) => {
  const { nodeId } = req.params;
  const fields = req.body;

  const camelToSnake: Record<string, string> = {
    umidadeImpureza: 'umidade_impureza', cor: 'cor_text', agt: 'agt',
    resultado: 'resultado', analista: 'analista', phProduto: 'ph_produto', phFinal: 'ph_final',
    dataColeta: 'data_coleta', motivoReprovacao: 'motivo_reprovacao', observacao: 'observacao',
    foto: 'foto',
  };

  const allowedFields = new Set(['umidade_impureza', 'cor_text', 'cor', 'agt', 'resultado', 'analista', 'ph_produto', 'ph_final', 'data_coleta', 'motivo_reprovacao', 'observacao', 'foto']);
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
    const row = queryOne('SELECT * FROM analises WHERE node_id = ?', [nodeId]);
    return row ? res.json(rowToAnalise(row)) : res.status(404).json({ error: 'Analise not found' });
  }

  updates.push("updated_at = datetime('now')");
  values.push(nodeId);

  run(`UPDATE analises SET ${updates.join(', ')} WHERE node_id = ?`, values);

  const row = queryOne('SELECT * FROM analises WHERE node_id = ?', [nodeId]);
  if (!row) return res.status(404).json({ error: 'Analise not found' });

  // Emit socket update
  const io: Server = req.app.get('io');
  try { emitAnalisesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }

  // Notify when analysis result is set to aguardando (ready for comercial review)
  const analise = rowToAnalise(row);
  if (fields.resultado === 'aguardando') {
    try {
      sendNotification(io, {
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'analysis_ready',
        sector: 'laboratorio',
        title: 'Análise Concluída',
        message: `Análise do lote ${analise.lotId || ''} pronta para revisão comercial`,
        lotId: analise.lotId,
        changedBy: fields._changedBy || 'operator',
        timestamp: new Date().toISOString(),
      });
    } catch (e) { console.error('Notification emit error:', e); }
  }

  res.json(rowToAnalise(row));
});

export default router;
