import { Router } from 'express';
import { queryAll, queryOne, run, rowToLote, getLoteHistory, deleteLoteAndRelated, insertLoteHistory } from '../db/index.js';
import { v4 as uuid } from 'uuid';
import { emitAnalisesUpdate, emitLotesUpdate } from '../socket.js';
import { sendNotification } from '../services/notifications.js';
import { requireAdmin, requireSectors } from '../middleware/auth.js';
import type { Server } from 'socket.io';

const router = Router();

// Audit-logged fields — changes to these are recorded in audit_log
const STATUS_LABELS: Record<string, string> = {
  portaria: 'Portaria',
  balanca: 'Balança',
  laboratorio: 'Laboratório',
  comercial: 'Comercial',
  pesagem_final: 'Pesagem Final',
  producao: 'Produção',
  descanso: 'Descanso',
  tridecanter: 'Tridecanter',
  estoque: 'Estoque',
  concluido: 'Concluído',
  reprovado: 'Reprovado',
};

// GET /api/lotes — optional ?date=YYYY-MM-DD filter
// No date param = return all lotes (for other modules)
// ?date=today = return today's lotes only
// ?date=YYYY-MM-DD = return lotes from that specific date
router.get('/', (req, res) => {
  const dateParam = req.query.date as string | undefined;

  let sql: string;
  let params: any[] = [];

  if (!dateParam) {
    sql = 'SELECT * FROM lotes ORDER BY created_at DESC';
  } else if (dateParam === 'today') {
    sql = "SELECT * FROM lotes WHERE DATE(created_at) = DATE('now', 'localtime') ORDER BY created_at DESC";
  } else {
    sql = 'SELECT * FROM lotes WHERE DATE(created_at) = ? ORDER BY created_at DESC';
    params = [dateParam];
  }

  const rows = queryAll(sql, params);
  res.json(rows.map(rowToLote));
});

// POST /api/lotes
router.post('/', requireSectors('portaria'), (req, res) => {
  const id = `l_${uuid().slice(0, 8)}`;
  const nodeId = `n_${uuid().slice(0, 8)}`;
  const countRow = queryOne('SELECT COUNT(*) as c FROM lotes');
  const lotId = req.body.lotId || `LOT-2026-${100 + (countRow?.c || 0) + 1}`;
  const status = req.body.status || 'portaria';

  run(`INSERT INTO lotes (id, node_id, lot_id, status, placa, motorista, fornecedor, produto, peso_entrada, decisao_comercial, data_entrada)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    [id, nodeId, lotId, status, req.body.placa || '', req.body.motorista || '', req.body.fornecedor || '', req.body.produto || '', req.body.pesoEntrada || 0, req.body.decisaoComercial || 'pendente']);

  const row = queryOne('SELECT * FROM lotes WHERE id = ?', [id]);
  const lote = rowToLote(row);
  const io: Server = req.app.get('io');
  try { emitLotesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  try {
    sendNotification(io, {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'truck_arrived',
      sector: 'portaria',
      title: 'Caminhão Registrado',
      message: `Novo caminhão: ${lote.lotId || ''} — ${lote.placa || ''} (${lote.produto || ''})`,
      lotId: lote.lotId,
      changedBy: req.user?.username || 'operator',
      timestamp: new Date().toISOString(),
    });
  } catch (e) { console.error('Notification emit error:', e); }

  res.status(201).json(lote);
});

// PATCH /api/lotes/:nodeId
router.patch('/:nodeId', requireSectors('portaria', 'balanca', 'laboratorio', 'comercial', 'producao', 'pesagem_final', 'descanso', 'tridecanter', 'estoque'), (req, res) => {
  const { nodeId } = req.params;
  const fields = req.body;

  const camelToSnake: Record<string, string> = {
    status: 'status', placa: 'placa', placaCarreta: 'placa_carreta', motorista: 'motorista', fornecedor: 'fornecedor', produto: 'produto',
    pesoEntrada: 'peso_entrada', pesoSaida: 'peso_saida', pesoBruto: 'peso_bruto', pesoTara: 'peso_tara', pesoLiquido: 'peso_liquido',
    rendimento: 'rendimento', dataEntrada: 'data_entrada', dataPesagem1: 'data_pesagem1', dataPesagem2: 'data_pesagem2',
    horaSaida: 'hora_saida', decisaoComercial: 'decisao_comercial', reator: 'reator', obsGeral: 'obs_geral',
    cargaConcluida: 'carga_concluida',
    dataFimDescanso: 'data_fim_descanso', dataInicioDescanso: 'data_inicio_descanso',
    agtEstimado: 'agt_estimado', agtReal: 'agt_real', eficiencia: 'eficiencia',
    volumeTanqueLimpo: 'volume_tanque_limpo',
  };

  const allowedFields = new Set([
    'status', 'placa', 'placa_carreta', 'motorista', 'fornecedor', 'produto',
    'peso_entrada', 'peso_saida', 'peso_bruto', 'peso_tara', 'peso_liquido',
    'rendimento', 'data_entrada', 'data_pesagem1', 'data_pesagem2',
    'hora_saida', 'decisao_comercial', 'reator', 'obs_geral',
    'carga_concluida',
    'data_fim_descanso', 'data_inicio_descanso',
    'agt_estimado', 'agt_real', 'eficiencia', 'volume_tanque_limpo',
  ]);

  const updates: string[] = [];
  const values: any[] = [];

  for (const [key, value] of Object.entries(fields)) {
    const col = camelToSnake[key] || key;
    if (allowedFields.has(col)) {
      updates.push(`${col} = ?`);
      values.push(value);
    }
  }

  // Auto-calculate peso_liquido when both peso_bruto and peso_tara are present
  // Check if we're setting either peso_bruto or peso_tara
  const currentRow = queryOne('SELECT lot_id, status, placa, produto, peso_bruto, peso_tara FROM lotes WHERE node_id = ?', [nodeId]);
  if (!currentRow) return res.status(404).json({ error: 'Lote not found' });

  // Capture previous status for notification logic
  const prevStatus = currentRow.status;

  const finalBruto = fields.pesoBruto !== undefined ? Number(fields.pesoBruto) : currentRow.peso_bruto;
  const finalTara = fields.pesoTara !== undefined ? Number(fields.pesoTara) : currentRow.peso_tara;

  if (finalBruto && finalTara && finalBruto > 0 && finalTara > 0) {
    const pesoLiquido = Math.max(0, finalBruto - finalTara);
    // Only add peso_liquido if not already in updates
    if (!updates.some(u => u.startsWith('peso_liquido'))) {
      updates.push('peso_liquido = ?');
      values.push(pesoLiquido);
    }
  }

  if (updates.length === 0) {
    const row = queryOne('SELECT * FROM lotes WHERE node_id = ?', [nodeId]);
    return row ? res.json(rowToLote(row)) : res.status(404).json({ error: 'Lote not found' });
  }

  updates.push("updated_at = datetime('now')");
  values.push(nodeId);

  run(`UPDATE lotes SET ${updates.join(', ')} WHERE node_id = ?`, values);

  // Audit log: record changes to weighing fields
  const auditableFields = new Set(['peso_bruto', 'peso_tara']);
  const camelToAuditField: Record<string, string> = { pesoBruto: 'peso_bruto', pesoTara: 'peso_tara' };
  for (const [camelKey, snakeCol] of Object.entries(camelToAuditField)) {
    if (fields[camelKey] !== undefined && auditableFields.has(snakeCol)) {
      const oldValue = currentRow[snakeCol];
      const newValue = fields[camelKey];
      if (String(oldValue ?? '') !== String(newValue)) {
        run(`INSERT INTO audit_log (id, lot_id, field, old_value, new_value, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
          [`audit_${uuid().slice(0, 12)}`, currentRow.lot_id || nodeId, snakeCol, String(oldValue ?? ''), String(newValue), req.user?.username || fields._changedBy || 'operator']);
      }
    }
  }

  const row = queryOne('SELECT * FROM lotes WHERE node_id = ?', [nodeId]);
  if (!row) return res.status(404).json({ error: 'Lote not found' });
  const result: any = rowToLote(row);
  // Attach _prevStatus so the post-middleware can detect status changes
  result._prevStatus = prevStatus;

  const io: Server = req.app.get('io');

  // Auto-create analysis record when lote moves to laboratorio
  if (fields.status === 'laboratorio' && row.lot_id) {
    const existing = queryOne('SELECT id FROM analises WHERE lot_id = ?', [row.lot_id]);
    if (!existing) {
      const aId = `a_${uuid().slice(0, 8)}`;
      const aNodeId = `na_${uuid().slice(0, 8)}`;
      run(`INSERT INTO analises (id, node_id, lot_id, umidade_impureza, cor_text, agt, resultado)
           VALUES (?, ?, ?, '', '', 0, 'aguardando')`,
        [aId, aNodeId, row.lot_id]);
      try { emitAnalisesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
    }
  }

  try { emitLotesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }

  const changedBy = req.user?.username || fields._changedBy || 'operator';
  if (prevStatus !== row.status && row.status) {
    try { insertLoteHistory(row.lot_id || nodeId, prevStatus, row.status, changedBy); } catch (e) { console.error('Lote history error:', e); }

    const labelFrom = STATUS_LABELS[prevStatus] || prevStatus;
    const labelTo = STATUS_LABELS[row.status] || row.status;
    try {
      sendNotification(io, {
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        type: 'status_changed',
        sector: row.status,
        title: `Lote ${row.lot_id || ''}: ${labelFrom} → ${labelTo}`,
        message: `${row.placa || currentRow.placa || ''} — ${row.produto || currentRow.produto || ''} movido para ${labelTo}`,
        lotId: row.lot_id,
        changedBy,
        timestamp: new Date().toISOString(),
      });

      if (row.status === 'pesagem_final') {
        sendNotification(io, {
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          type: 'return_to_scale',
          sector: 'balanca',
          title: 'Lote Liberado para Pesagem Final',
          message: `${row.lot_id || ''} — ${row.placa || ''} retornou para 2ª pesagem`,
          lotId: row.lot_id,
          changedBy,
          timestamp: new Date().toISOString(),
        });
      }
    } catch (e) { console.error('Notification emit error:', e); }
  }

  res.json(result);
});

// DELETE /api/lotes/:nodeId
router.delete('/:nodeId', requireAdmin, (req, res) => {
  const { nodeId } = req.params;
  // Check if exists first
  const existing = queryOne('SELECT id FROM lotes WHERE node_id = ?', [nodeId]);
  if (!existing) return res.status(404).json({ error: 'Lote not found' });
  deleteLoteAndRelated(nodeId);
  const io: Server = req.app.get('io');
  try { emitLotesUpdate(io); } catch (e) { console.error('Socket emit error:', e); }
  res.json({ success: true });
});

// GET /api/lotes/:nodeId/audit — get audit log for a lote
router.get('/:nodeId/audit', (req, res) => {
  const { nodeId } = req.params;
  const lote = queryOne('SELECT lot_id, node_id FROM lotes WHERE node_id = ?', [nodeId]);
  if (!lote) return res.status(404).json({ error: 'Lote not found' });

  const logs = queryAll(
    `SELECT id, lot_id, field, old_value, new_value, changed_by, changed_at FROM audit_log WHERE lot_id = ? ORDER BY changed_at DESC`,
    [lote.lot_id || nodeId]
  );
  res.json(logs);
});

// GET /api/lotes/:nodeId/history — get status change history for a lote
router.get('/:nodeId/history', (req, res) => {
  const { nodeId } = req.params;
  const lote = queryOne('SELECT lot_id, node_id FROM lotes WHERE node_id = ?', [nodeId]);
  if (!lote) return res.status(404).json({ error: 'Lote not found' });

  const history = getLoteHistory(lote.lot_id || nodeId);
  res.json(history);
});

export default router;
