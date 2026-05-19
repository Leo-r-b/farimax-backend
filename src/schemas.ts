import { z } from 'zod';

// ─── Auth schemas ──────────────────────────────────────────────────────────

export const loginSchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
});

export const createCredentialSchema = z.object({
  sectorId: z.string().min(1, 'Sector ID is required'),
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  label: z.string().optional(),
});

// ─── Lote schemas ──────────────────────────────────────────────────────────

export const createLoteSchema = z.object({
  placa: z.string().min(1, 'Placa is required'),
  motorista: z.string().min(1, 'Motorista is required'),
  fornecedor: z.string().min(1, 'Fornecedor is required'),
  produto: z.string().min(1, 'Produto is required'),
  pesoEntrada: z.number().positive('Peso entrada must be positive'),
  placaCarreta: z.string().optional().default(''),
});

export const updateLoteSchema = z.object({
  status: z.string().optional(),
  placa: z.string().optional(),
  placaCarreta: z.string().optional(),
  motorista: z.string().optional(),
  fornecedor: z.string().optional(),
  produto: z.string().optional(),
  pesoEntrada: z.number().positive().optional(),
  pesoSaida: z.number().optional(),
  pesoBruto: z.number().optional(),
  pesoTara: z.number().optional(),
  pesoLiquido: z.number().optional(),
  rendimento: z.number().optional(),
  decisaoComercial: z.enum(['pendente', 'aprovado', 'recusado']).optional(),
  cargaConcluida: z.number().optional(),
  changedBy: z.string().optional(),
});

// ─── Reator schemas ─────────────────────────────────────────────────────────

export const updateReatorSchema = z.object({
  fase: z.string().optional(),
  temp: z.number().optional(),
  ph: z.number().optional(),
  minAcido: z.number().optional(),
  tentativas: z.number().optional(),
  operador: z.string().optional(),
  lotId: z.string().nullable().optional(),
});

// ─── Analise schemas ────────────────────────────────────────────────────────

export const createAnaliseSchema = z.object({
  lotId: z.string().min(1, 'Lot ID is required'),
  resultado: z.enum(['aprovado', 'reprovado', 'aguardando']).optional().default('aguardando'),
  analista: z.string().optional(),
});

export const updateAnaliseSchema = z.object({
  umidadeImpureza: z.string().optional(),
  corText: z.string().optional(),
  agt: z.number().optional(),
  resultado: z.enum(['aprovado', 'reprovado', 'aguardando']).optional(),
  analista: z.string().optional(),
  phProduto: z.number().optional(),
  motivoReprovacao: z.string().optional(),
  observacao: z.string().optional(),
});

// ─── Chat schemas ───────────────────────────────────────────────────────────

export const sendMessageSchema = z.object({
  text: z.string().min(1, 'Message text is required'),
  type: z.enum(['text', 'image', 'video', 'audio', 'file']).optional().default('text'),
  clientMessageId: z.string().optional(),
});

export const createConversationSchema = z.object({
  type: z.enum(['direct', 'group']).optional().default('direct'),
  participantIds: z.array(z.string().min(1)).min(1, 'At least one participant required'),
  title: z.string().optional().default(''),
});

export const markReadSchema = z.object({
  // No body required — uses req.user and req.params
});

// ─── User management schemas ───────────────────────────────────────────────

export const updateUserSchema = z.object({
  sectorId: z.string().min(1).optional(),
  label: z.string().optional(),
  displayName: z.string().optional(),
  active: z.number().int().min(0).max(1).optional(),
  isAdmin: z.boolean().optional(),
  allowedModules: z.array(z.string()).nullable().optional(),
  permissions: z.record(z.string(), z.array(z.string())).nullable().optional(),
});

export const resetPasswordSchema = z.object({
  newPassword: z.string().min(8, 'Senha deve ter pelo menos 8 caracteres'),
});

// ─── Production batch schemas ────────────────────────────────────────────────

export const criarBateladaSchema = z.object({
  reactorId: z.string().min(1, 'Reactor ID is required'),
});

export const adicionarTanquePulmaoSchema = z.object({
  quantity: z.number().positive('Quantity must be positive'),
});

export const atualizarTemperaturaSchema = z.object({
  temperature: z.number().min(0, 'Temperature must be non-negative'),
});

export const iniciarAcidificacaoSchema = z.object({
  cycleId: z.string().min(1, 'Cycle ID is required'),
});

export const enviarDescansoSchema = z.object({
  quantity: z.number().positive('Quantity must be positive'),
  phFinal: z.number().optional(),
  agtPercentual: z.number().optional(),
});

// ─── Laboratory reanalysis schemas ──────────────────────────────────────────

export const responderReanaliseSchema = z.object({
  phMeasured: z.number().min(0).max(14, 'pH must be 0-14'),
  acidificationMinutes: z.number().int().min(0).optional(),
  observation: z.string().optional(),
});

export const phPosCicloSchema = z.object({
  phAfter: z.number().min(0).max(14, 'pH must be 0-14'),
  observation: z.string().optional(),
});

// ─── Tank Pulmão extended schemas ───────────────────────────────────────────

export const entradaConfirmadaSchema = z.object({
  lotId: z.string().min(1, 'Lot ID is required'),
  quantity: z.number().positive('Quantity must be positive'),
  agtPercentual: z.number().min(0).max(100).optional().default(0),
  potentialAcid: z.number().optional().default(0),
});

export const saidaParaReatorSchema = z.object({
  quantity: z.number().positive('Quantity must be positive'),
  destinationReactorId: z.string().min(1, 'Destination reactor ID is required'),
});

// ─── Acidification cycle schemas ────────────────────────────────────────────

export const finalizarCicloSchema = z.object({
  phAfter: z.number().min(0).max(14, 'pH must be 0-14'),
  observation: z.string().optional(),
});

// ─── Param schemas ──────────────────────────────────────────────────────────

export const nodeIdParamSchema = z.object({
  nodeId: z.string().min(1, 'Node ID is required'),
});
