import { Router } from 'express';
import { queryAll, queryOne, run, rowToReator } from '../db/index.js';
import { emitReatoresUpdate } from '../socket.js';
import { requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// GET /api/reatores
router.get('/', (_req, res) => {
  const rows = queryAll('SELECT * FROM reatores ORDER BY num ASC');
  res.json(rows.map(rowToReator));
});

// PATCH /api/reatores/:nodeId
router.patch('/:nodeId', requireSectors('producao'), (req, res) => {
  const { nodeId } = req.params;
  const fields = req.body;

  const camelToSnake: Record<string, string> = {
    fase: 'fase', temp: 'temp', ph: 'ph', minAcido: 'min_acido',
    tentativas: 'tentativas', lotId: 'lot_id', operador: 'operador',
    dataFimAcidificacao: 'data_fim_acidificacao', dataFimCozimento: 'data_fim_cozimento',
    dataInicioFase: 'data_inicio_fase', tempoAcidificacaoMin: 'tempo_acidificacao_min',
    tentativasPh: 'tentativas_ph', volumeTransferido: 'volume_transferido',
    agtReator: 'agt_reator', observacoesProcesso: 'observacoes_processo',
  };

  const allowedFields = new Set(['fase', 'temp', 'ph', 'min_acido', 'tentativas', 'lot_id', 'operador',
    'data_fim_acidificacao', 'data_fim_cozimento', 'data_inicio_fase',
    'tempo_acidificacao_min', 'tentativas_ph', 'volume_transferido',
    'agt_reator', 'observacoes_processo']);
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
    const row = queryOne('SELECT * FROM reatores WHERE node_id = ?', [nodeId]);
    return row ? res.json(rowToReator(row)) : res.status(404).json({ error: 'Reator not found' });
  }

  updates.push("updated_at = datetime('now')");
  values.push(nodeId);

  run(`UPDATE reatores SET ${updates.join(', ')} WHERE node_id = ?`, values);

  const row = queryOne('SELECT * FROM reatores WHERE node_id = ?', [nodeId]);
  if (!row) return res.status(404).json({ error: 'Reator not found' });
  const io: Server = req.app.get('io');
  try { emitReatoresUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json(rowToReator(row));
});

export default router;
