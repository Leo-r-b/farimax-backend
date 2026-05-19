import { run, queryOne, ensureDefaultSectorChats } from './index.js';
import bcrypt from 'bcryptjs';

// Fixed, documented default passwords.
// Override via environment variables (FARIMAX_PASSWORD_*) for production.
const DEFAULT_PASSWORDS: Record<string, string> = {
  portaria:    process.env.FARIMAX_PASSWORD_PORTARIA    || '1234',
  balanca:     process.env.FARIMAX_PASSWORD_BALANCA     || '1234',
  laboratorio: process.env.FARIMAX_PASSWORD_LABORATORIO || '1234',
  comercial:   process.env.FARIMAX_PASSWORD_COMERCIAL   || '1234',
  producao:    process.env.FARIMAX_PASSWORD_PRODUCAO    || '1234',
  descanso:    process.env.FARIMAX_PASSWORD_DESCANSO    || '1234',
  tridecanter: process.env.FARIMAX_PASSWORD_TRIDECANTER || '1234',
  estoque:     process.env.FARIMAX_PASSWORD_ESTOQUE    || '1234',
  admin:       process.env.FARIMAX_PASSWORD_ADMIN       || 'Farimax@2024',
};

function ensureDefaultCredentials() {
  const credentials = [
    { id: 'c1',  sectorId: 'portaria',    username: 'portaria',    password: bcrypt.hashSync(DEFAULT_PASSWORDS.portaria, 10),    label: 'Portaria',    is_admin: 0, must_change_password: 0 },
    { id: 'c2',  sectorId: 'balanca',     username: 'balanca',     password: bcrypt.hashSync(DEFAULT_PASSWORDS.balanca, 10),     label: 'Balança',     is_admin: 0, must_change_password: 0 },
    { id: 'c3',  sectorId: 'laboratorio', username: 'laboratorio', password: bcrypt.hashSync(DEFAULT_PASSWORDS.laboratorio, 10), label: 'Laboratório', is_admin: 0, must_change_password: 0 },
    { id: 'c4',  sectorId: 'comercial',   username: 'comercial',   password: bcrypt.hashSync(DEFAULT_PASSWORDS.comercial, 10),   label: 'Comercial',   is_admin: 0, must_change_password: 0 },
    { id: 'c5',  sectorId: 'producao',    username: 'producao',    password: bcrypt.hashSync(DEFAULT_PASSWORDS.producao, 10),    label: 'Produção',    is_admin: 0, must_change_password: 0 },
    { id: 'c5d', sectorId: 'descanso',    username: 'descanso',    password: bcrypt.hashSync(DEFAULT_PASSWORDS.descanso, 10),    label: 'Descanso',    is_admin: 0, must_change_password: 0 },
    { id: 'c6',  sectorId: 'tridecanter', username: 'tridecanter', password: bcrypt.hashSync(DEFAULT_PASSWORDS.tridecanter, 10), label: 'Tridecanter', is_admin: 0, must_change_password: 0 },
    { id: 'c7',  sectorId: 'estoque',     username: 'estoque',     password: bcrypt.hashSync(DEFAULT_PASSWORDS.estoque, 10),     label: 'Estoque',     is_admin: 0, must_change_password: 0 },
    { id: 'c8',  sectorId: 'gerencia',    username: 'admin',       password: bcrypt.hashSync(DEFAULT_PASSWORDS.admin, 10),       label: 'Gerência',    is_admin: 1, must_change_password: 1 },
  ];

  for (const c of credentials) {
    const existing = queryOne('SELECT id FROM credentials WHERE username = ?', [c.username]);
    if (existing) continue;
    run(
      `INSERT INTO credentials (id, sector_id, username, password, label, is_admin, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [c.id, c.sectorId, c.username, c.password, c.label, c.is_admin, c.must_change_password]
    );
  }
}

export function seed(force = false) {
  // Skip lotes/reatores/analises/laudos if already populated (unless forced)
  if (!force) {
    const result = queryOne('SELECT COUNT(*) as count FROM lotes');
    if (result && result.count > 0) {
      ensureDefaultCredentials();
      ensureDefaultSectorChats();
      return;
    }
  }

  const lotes: any[] = [
    { id: 'l1', nodeId: 'n1', lotId: 'LOT-2026-101', status: 'portaria', placa: 'ABC-1D23', placaCarreta: 'EFG-5H67', motorista: 'João Silva', fornecedor: 'Farinha Sul LTDA', produto: 'Farinha de Trigo', pesoEntrada: 28000, decisaoComercial: 'pendente' },
    { id: 'l2', nodeId: 'n2', lotId: 'LOT-2026-102', status: 'balanca', placa: 'DEF-4G56', placaCarreta: 'HIJ-8J90', motorista: 'Pedro Souza', fornecedor: 'Grãos do Brasil', produto: 'Farinha de Milho', pesoEntrada: 25000, pesoBruto: 25000, dataPesagem1: '2026-05-14T08:30:00', decisaoComercial: 'pendente' },
    { id: 'l3', nodeId: 'n3', lotId: 'LOT-2026-103', status: 'laboratorio', placa: 'GHI-7H89', placaCarreta: 'KLM-1L23', motorista: 'Maria Oliveira', fornecedor: 'Cereal Premium', produto: 'Farinha de Arroz', pesoEntrada: 22000, pesoBruto: 22000, dataPesagem1: '2026-05-14T07:15:00', decisaoComercial: 'pendente' },
    { id: 'l4', nodeId: 'n4', lotId: 'LOT-2026-104', status: 'comercial', placa: 'JKL-0J12', placaCarreta: 'MNO-4M56', motorista: 'Carlos Lima', fornecedor: 'Agro Indaiá', produto: 'Farinha de Soja', pesoEntrada: 30000, pesoBruto: 30000, dataPesagem1: '2026-05-13T06:30:00', decisaoComercial: 'pendente' },
    { id: 'l11', nodeId: 'n11', lotId: 'LOT-2026-111', status: 'pesagem_final', placa: 'QRS-3T45', placaCarreta: '', motorista: 'Thiago Martins', fornecedor: 'Oleo Forte LTDA', produto: 'Oleo de Soja', pesoEntrada: 31000, pesoBruto: 31000, dataPesagem1: '2026-05-14T10:00:00', decisaoComercial: 'aprovado', cargaConcluida: 1 },
    { id: 'l5', nodeId: 'n5', lotId: 'LOT-2026-105', status: 'producao', placa: 'MNO-3K45', placaCarreta: '', motorista: 'Ana Costa', fornecedor: 'Moinho Central', produto: 'Farinha Integral', pesoEntrada: 26000, pesoBruto: 26000, pesoTara: 11000, pesoLiquido: 15000, dataPesagem1: '2026-05-13T08:00:00', dataPesagem2: '2026-05-13T13:00:00', decisaoComercial: 'aprovado' },
    { id: 'l6', nodeId: 'n6', lotId: 'LOT-2026-106', status: 'tridecanter', placa: 'PQR-6L78', placaCarreta: 'STU-9P01', motorista: 'Roberto Santos', fornecedor: 'Farimax Filial SP', produto: 'Farinha de Trigo Especial', pesoEntrada: 32000, pesoBruto: 32000, pesoTara: 11800, pesoLiquido: 20200, dataPesagem1: '2026-05-12T07:00:00', dataPesagem2: '2026-05-12T12:30:00', decisaoComercial: 'aprovado' },
    { id: 'l7', nodeId: 'n7', lotId: 'LOT-2026-107', status: 'estoque', placa: 'STU-9M01', placaCarreta: 'VWX-2Q34', motorista: 'Fernanda Dias', fornecedor: 'Grãos Paranaense', produto: 'Farinha de Trigo', pesoEntrada: 27500, pesoBruto: 27500, pesoTara: 10500, pesoLiquido: 17000, dataPesagem1: '2026-05-12T06:45:00', dataPesagem2: '2026-05-12T11:15:00', decisaoComercial: 'aprovado' },
    { id: 'l8', nodeId: 'n8', lotId: 'LOT-2026-108', status: 'concluido', placa: 'VWX-2N34', placaCarreta: 'YZA-5R67', motorista: 'Lucas Ferreira', fornecedor: 'Cereal Premium', produto: 'Farinha de Milho', pesoEntrada: 24000, pesoBruto: 24000, pesoTara: 10200, pesoLiquido: 13800, pesoSaida: 20400, rendimento: 85.0, dataPesagem1: '2026-05-11T07:30:00', dataPesagem2: '2026-05-11T12:00:00', decisaoComercial: 'aprovado' },
    { id: 'l9', nodeId: 'n9', lotId: 'LOT-2026-109', status: 'reprovado', placa: 'YZA-5O67', placaCarreta: '', motorista: 'Mariana Alves', fornecedor: 'Farinha Sul LTDA', produto: 'Farinha de Arroz', pesoEntrada: 18000, pesoBruto: 18000, pesoTara: 9800, pesoLiquido: 8200, dataPesagem1: '2026-05-10T08:00:00', dataPesagem2: '2026-05-10T13:00:00', decisaoComercial: 'recusado' },
    { id: 'l10', nodeId: 'n10', lotId: 'LOT-2026-110', status: 'descanso', placa: 'KLM-8P90', placaCarreta: 'PQR-3Q12', motorista: 'Ricardo Mendes', fornecedor: 'Agro Norte', produto: 'Farinha de Trigo Premium', pesoEntrada: 29000, pesoBruto: 29000, pesoTara: 11200, pesoLiquido: 17800, dataPesagem1: '2026-05-13T09:00:00', dataPesagem2: '2026-05-13T14:00:00', decisaoComercial: 'aprovado', dataInicioDescanso: '2026-05-14T10:00:00', dataFimDescanso: '2026-05-15T10:00:00', agtEstimado: 98.5 },
  ];

  for (const l of lotes) {
    run(`INSERT INTO lotes (id, node_id, lot_id, status, placa, placa_carreta, motorista, fornecedor, produto, peso_entrada, peso_saida, peso_bruto, peso_tara, peso_liquido, rendimento, data_entrada, data_pesagem1, data_pesagem2, decisao_comercial, carga_concluida, data_fim_descanso, data_inicio_descanso, agt_estimado, agt_real, eficiencia, volume_tanque_limpo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [l.id, l.nodeId, l.lotId, l.status, l.placa, l.placaCarreta, l.motorista, l.fornecedor, l.produto, l.pesoEntrada, l.pesoSaida ?? null, l.pesoBruto ?? null, l.pesoTara ?? null, l.pesoLiquido ?? null, l.rendimento ?? null, l.dataPesagem1 ?? null, l.dataPesagem2 ?? null, l.decisaoComercial, l.cargaConcluida ?? 0, l.dataFimDescanso ?? null, l.dataInicioDescanso ?? null, l.agtEstimado ?? null, l.agtReal ?? null, l.eficiencia ?? null, l.volumeTanqueLimpo ?? null]);
  }

  const reatores: any[] = [
    { id: 'r1', nodeId: 'nr1', lotId: 'LOT-2026-105', num: 'r1', fase: 'aquecimento', temp: 78, ph: 1.75, minAcido: 15, tentativas: 1, operador: 'Operador A', tempoAcidificacaoMin: 20, tentativasPh: 0, volumeTransferido: 5000, agtReator: 99.5, dataInicioFase: '2026-05-14T09:00:00' },
    { id: 'r2', nodeId: 'nr2', lotId: 'LOT-2026-106', num: 'r2', fase: 'ph_check', temp: 82, ph: 1.85, minAcido: 22, tentativas: 0, operador: 'Operador B', tempoAcidificacaoMin: 25, tentativasPh: 1, volumeTransferido: 7500, agtReator: 98.0, dataFimAcidificacao: '2026-05-14T10:30:00', dataInicioFase: '2026-05-14T10:30:00' },
    { id: 'r3', nodeId: 'nr3', lotId: null, num: 'r3', fase: 'inicio', temp: 25, ph: 7.0, minAcido: null, tentativas: null, operador: null },
    { id: 'r4', nodeId: 'nr4', lotId: 'LOT-2026-105', num: 'r4', fase: 'acidificacao', temp: 80, ph: 1.60, minAcido: 5, tentativas: 2, operador: 'Operador A', tempoAcidificacaoMin: 18, tentativasPh: 0, volumeTransferido: 5000, agtReator: 99.5, dataFimAcidificacao: '2026-05-14T11:20:00', dataInicioFase: '2026-05-14T11:05:00' },
  ];

  for (const r of reatores) {
    run(`INSERT INTO reatores (id, node_id, lot_id, num, fase, temp, ph, min_acido, tentativas, operador, data_fim_acidificacao, data_fim_cozimento, data_inicio_fase, tempo_acidificacao_min, tentativas_ph, volume_transferido, agt_reator)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [r.id, r.nodeId, r.lotId, r.num, r.fase, r.temp, r.ph, r.minAcido, r.tentativas, r.operador, r.dataFimAcidificacao ?? null, r.dataFimCozimento ?? null, r.dataInicioFase ?? null, r.tempoAcidificacaoMin ?? 0, r.tentativasPh ?? 0, r.volumeTransferido ?? 0, r.agtReator ?? 0]);
  }

  const tanquePulmao = [
    { id: 'tp1', nodeId: 'ntp1', reatorNum: 'r1', lotId: 'LOT-2026-108', volume: 5000, agtEntrada: 99, temperatura: 82, phSaida: 1.8, dataEntrada: '2026-05-11T14:00:00', status: 'em_processo' },
    { id: 'tp2', nodeId: 'ntp2', reatorNum: 'r2', lotId: 'LOT-2026-108', volume: 7500, agtEntrada: 97, temperatura: 80, phSaida: 1.9, dataEntrada: '2026-05-11T16:00:00', status: 'em_processo' },
  ];

  for (const tp of tanquePulmao) {
    run(`INSERT INTO tanque_pulmao (id, node_id, reator_num, lot_id, volume, agt_entrada, temperatura, ph_saida, data_entrada, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tp.id, tp.nodeId, tp.reatorNum, tp.lotId, tp.volume, tp.agtEntrada, tp.temperatura, tp.phSaida, tp.dataEntrada, tp.status]);
  }

  const analises = [
    { id: 'a1', nodeId: 'na1', lotId: 'LOT-2026-103', umidadeImpureza: '10 / 0,8', corText: '5', agt: 99, resultado: 'aprovado', analista: 'Dr. Ribeiro', phProduto: 1.8, dataColeta: '2026-05-14T07:30:00', observacao: '' },
    { id: 'a2', nodeId: 'na2', lotId: 'LOT-2026-104', umidadeImpureza: '15 / 2,5', corText: 'Escuro', agt: 92, resultado: 'reprovado', analista: 'Dra. Santos', phProduto: null, dataColeta: '2026-05-13T09:00:00', motivoReprovacao: 'Impureza acima do limite aceitável', observacao: 'Amostra com odor alterado' },
    { id: 'a3', nodeId: 'na3', lotId: 'LOT-2026-102', umidadeImpureza: '', corText: '', agt: 0, resultado: 'aguardando', analista: null, phProduto: null, dataColeta: null, observacao: '' },
    { id: 'a4', nodeId: 'na4', lotId: 'LOT-2026-105', umidadeImpureza: '11 / 0,6', corText: '4', agt: 99.5, resultado: 'aprovado', analista: 'Dr. Ribeiro', phProduto: 1.9, dataColeta: '2026-05-13T08:30:00', observacao: '' },
  ];

  for (const a of analises) {
    run(`INSERT INTO analises (id, node_id, lot_id, umidade_impureza, cor_text, agt, resultado, analista, ph_produto, data_coleta, motivo_reprovacao, observacao)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [a.id, a.nodeId, a.lotId, a.umidadeImpureza, a.corText, a.agt, a.resultado, a.analista, a.phProduto, a.dataColeta, a.motivoReprovacao ?? null, a.observacao ?? '']);
  }

  const laudos = [
    { id: 'ld1', nodeId: 'nld1', lotId: 'LOT-2026-108', umidadeImpureza: '12 / 1,2', cor: '3', agt: 98, phProduto: 1.85, sabao: 1.2, claridade: 'cristalino', rendimento: 85.0, pesoFinal: 20400, resultado: 'aprovado', dataLaudo: '2026-05-10', analista: 'Dra. Costa', nrLaudo: 'LAU-2026-001' },
  ];

  for (const l of laudos) {
    run(`INSERT INTO laudos (id, node_id, lot_id, umidade_impureza, cor, agt, ph_produto, sabao, claridade, rendimento, peso_final, resultado, data_laudo, analista, nr_laudo)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [l.id, l.nodeId, l.lotId, l.umidadeImpureza, l.cor, l.agt, l.phProduto, l.sabao, l.claridade, l.rendimento, l.pesoFinal, l.resultado, l.dataLaudo, l.analista, l.nrLaudo]);
  }

  // ─── Production batch seed data ──────────────────────────────────────────

  const batchSources: any[] = [
    { id: 'rbs1', batchId: 'rb1', sourceType: 'truck_lot', lotId: 'LOT-2026-105', quantity: 15000, agtPercentual: 99.5, potentialAcid: 1.9 },
  ];
  for (const s of batchSources) {
    run(`INSERT INTO reactor_batch_sources (id, batch_id, source_type, lot_id, quantity, agt_percentual, potential_acid)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [s.id, s.batchId, s.sourceType, s.lotId, s.quantity, s.agtPercentual, s.potentialAcid]);
  }

  const batches: any[] = [
    { id: 'rb1', reactorId: 'r1', status: 'acidificando', totalQuantity: 15000, theoreticalAgt: 99.5, currentPh: 1.75, phTarget: 2.0, acidificationStatus: 'in_progress', currentTemperature: 78, createdBy: 'operador' },
    { id: 'rb2', reactorId: 'r2', status: 'ph_check', totalQuantity: 20200, theoreticalAgt: 98.0, currentPh: 1.85, phTarget: 2.0, acidificationStatus: 'complete', currentTemperature: 82, createdBy: 'operador' },
  ];
  for (const b of batches) {
    run(`INSERT INTO reactor_batches (id, reactor_id, status, total_quantity, theoretical_agt, current_ph, ph_target, acidification_status, current_temperature, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.id, b.reactorId, b.status, b.totalQuantity, b.theoreticalAgt, b.currentPh, b.phTarget, b.acidificationStatus, b.currentTemperature, b.createdBy]);
  }

  const tankEntries: any[] = [
    { id: 'tpe1', lotId: 'LOT-2026-108', quantity: 5000, agtPercentual: 99, potentialAcid: 1.8, entryDate: '2026-05-11T14:00:00', createdBy: 'operador', status: 'confirmada' },
    { id: 'tpe2', lotId: 'LOT-2026-107', quantity: 7500, agtPercentual: 97, potentialAcid: 1.9, entryDate: '2026-05-12T06:45:00', createdBy: 'operador', status: 'confirmada' },
  ];
  for (const e of tankEntries) {
    run(`INSERT INTO tank_pulmao_entries (id, lot_id, quantity, agt_percentual, potential_acid, entry_date, created_by, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [e.id, e.lotId, e.quantity, e.agtPercentual, e.potentialAcid, e.entryDate, e.createdBy, e.status]);
  }

  const tankMovements: any[] = [
    { id: 'tpm1', type: 'entry', quantity: 5000, agtAverageUsed: 99, potentialAcid: 1.8, beforeStock: 0, afterStock: 5000, beforeAgtAverage: 0, afterAgtAverage: 99, createdBy: 'operador' },
    { id: 'tpm2', type: 'entry', quantity: 7500, agtAverageUsed: 97, potentialAcid: 1.9, beforeStock: 5000, afterStock: 12500, beforeAgtAverage: 99, afterAgtAverage: 97.8, createdBy: 'operador' },
  ];
  for (const m of tankMovements) {
    run(`INSERT INTO tank_pulmao_movements (id, type, quantity, agt_average_used, potential_acid, before_stock, after_stock, before_agt_average, after_agt_average, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [m.id, m.type, m.quantity, m.agtAverageUsed, m.potentialAcid, m.beforeStock, m.afterStock, m.beforeAgtAverage, m.afterAgtAverage, m.createdBy]);
  }

  const acidCycles: any[] = [
    { id: 'ac1', batchId: 'rb1', cycleNumber: 1, phBefore: 7.0, acidificationMinutes: 20, minTemperatureRequired: 80, temperatureAtStart: 78, startedAt: '2026-05-14T09:00:00', finishedAt: '2026-05-14T09:20:00', startedBy: 'operador', phAfter: 1.75, analystId: 'laboratorio', status: 'ph_aprovado', observation: '' },
  ];
  for (const c of acidCycles) {
    run(`INSERT INTO acidification_cycles (id, batch_id, cycle_number, ph_before, acidification_minutes, min_temperature_required, temperature_at_start, started_at, finished_at, started_by, ph_after, analyst_id, status, observation)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.id, c.batchId, c.cycleNumber, c.phBefore, c.acidificationMinutes, c.minTemperatureRequired, c.temperatureAtStart, c.startedAt, c.finishedAt, c.startedBy, c.phAfter, c.analystId, c.status, c.observation]);
  }

  const restBatches: any[] = [
    { id: 'rtb1', sourceReactorId: 'r1', sourceBatchId: 'rb1', quantity: 12000, agtPercentual: 99.5, phFinal: 1.75, startedAt: '2026-05-14T12:00:00', expectedFinishAt: '2026-05-15T12:00:00', status: 'em_descanso', createdBy: 'operador' },
  ];
  for (const rb of restBatches) {
    run(`INSERT INTO rest_tank_batches (id, source_reactor_id, source_batch_id, quantity, agt_percentual, ph_final, started_at, expected_finish_at, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [rb.id, rb.sourceReactorId, rb.sourceBatchId, rb.quantity, rb.agtPercentual, rb.phFinal, rb.startedAt, rb.expectedFinishAt, rb.status, rb.createdBy]);
  }

  ensureDefaultCredentials();
  ensureDefaultSectorChats();

  console.log('Database seeded with initial data');
}