import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { v4 as uuid } from 'uuid';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '../../data/farimax.db');
const DATA_DIR = path.dirname(DB_PATH);

let db: SqlJsDatabase;
let dbPath: string = DB_PATH;
let saveInterval: ReturnType<typeof setInterval> | null = null;

export function safeJsonParse(str: string | null | undefined): any {
  if (!str || !str.trim()) return null;
  try { return JSON.parse(str); } catch { return null; }
}

export async function initDb(customDbPath?: string): Promise<SqlJsDatabase> {
  if (db) return db;

  const isMemory = !customDbPath || customDbPath === ':memory:';
  dbPath = isMemory ? ':memory:' : (customDbPath || DB_PATH);

  // Only do file I/O for non-memory databases
  if (!isMemory) {
    const resolvedDataDir = path.dirname(dbPath);
    if (!fs.existsSync(resolvedDataDir)) {
      fs.mkdirSync(resolvedDataDir, { recursive: true });
    }
  }

  const SQL = await initSqlJs();

  if (isMemory) {
    db = new SQL.Database();
  } else {
    // Load existing database or create new
    if (fs.existsSync(dbPath)) {
      const buffer = fs.readFileSync(dbPath);
      db = new SQL.Database(buffer);
    } else {
      db = new SQL.Database();
    }
  }

  createTables(db);
  migrateDb(db);
  migrateLegacyPasswords(db);

  // Enable foreign key enforcement
  db.run('PRAGMA foreign_keys = ON');

  // Auto-save to disk only for non-memory databases
  if (!isMemory) {
    const saveDb = () => {
      if (db) {
        const data = db.export();
        const buffer = Buffer.from(data);
        fs.writeFileSync(dbPath, buffer);
      }
    };

    let dirty = false;
    const originalRun = db.run.bind(db);
    db.run = function (sql: string, params?: any[]) {
      dirty = true;
      return originalRun(sql, params);
    };

    saveInterval = setInterval(() => {
      if (dirty) {
        saveDb();
        dirty = false;
      }
    }, 5000);

    process.on('exit', saveDb);
  }

  return db;
}

export function getDb(): SqlJsDatabase {
  if (!db) throw new Error('Database not initialized. Call initDb() first.');
  return db;
}

export function closeDb() {
  if (db) {
    // Save before closing (only for file-based databases)
    if (dbPath !== ':memory:') {
      const data = db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(dbPath, buffer);
    }
    db.close();
    db = undefined as any;
  }
  if (saveInterval) {
    clearInterval(saveInterval);
    saveInterval = null;
  }
}

/** Reset the database singleton — used for test isolation. */
export function resetDb() {
  if (db) {
    try { db.close(); } catch {}
    db = undefined as any;
  }
  if (saveInterval) {
    clearInterval(saveInterval);
    saveInterval = null;
  }
}

function createTables(db: SqlJsDatabase) {
  db.run(`
    CREATE TABLE IF NOT EXISTS lotes (
      id TEXT PRIMARY KEY,
      node_id TEXT UNIQUE NOT NULL,
      lot_id TEXT,
      status TEXT NOT NULL DEFAULT 'portaria',
      placa TEXT DEFAULT '',
      placa_carreta TEXT DEFAULT '',
      motorista TEXT DEFAULT '',
      fornecedor TEXT DEFAULT '',
      produto TEXT DEFAULT '',
      peso_entrada REAL DEFAULT 0,
      peso_saida REAL,
      peso_bruto REAL,
      peso_tara REAL,
      peso_liquido REAL,
      rendimento REAL,
      data_entrada TEXT,
      data_pesagem1 TEXT,
      data_pesagem2 TEXT,
      hora_saida TEXT,
      decisao_comercial TEXT DEFAULT 'pendente',
      reator TEXT,
      obs_geral TEXT,
      carga_concluida INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS reatores (
      id TEXT PRIMARY KEY,
      node_id TEXT UNIQUE NOT NULL,
      lot_id TEXT,
      num TEXT NOT NULL,
      fase TEXT NOT NULL DEFAULT 'inicio',
      temp REAL DEFAULT 25,
      ph REAL DEFAULT 7.0,
      min_acido REAL,
      tentativas INTEGER,
      operador TEXT,
      data_fim_acidificacao TEXT,
      data_fim_cozimento TEXT,
      data_inicio_fase TEXT,
      tempo_acidificacao_min INTEGER DEFAULT 0,
      tentativas_ph INTEGER DEFAULT 0,
      volume_transferido REAL DEFAULT 0,
      agt_reator REAL DEFAULT 0,
      observacoes_processo TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS tanque_pulmao (
      id TEXT PRIMARY KEY,
      node_id TEXT UNIQUE NOT NULL,
      reator_num TEXT NOT NULL,
      lot_id TEXT NOT NULL,
      volume REAL NOT NULL DEFAULT 0,
      agt_entrada REAL NOT NULL DEFAULT 0,
      temperatura REAL NOT NULL DEFAULT 0,
      ph_saida REAL NOT NULL DEFAULT 0,
      data_entrada TEXT NOT NULL,
      data_saida TEXT,
      status TEXT NOT NULL DEFAULT 'no_tanque',
      observacoes TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS processo_log (
      id TEXT PRIMARY KEY,
      node_id TEXT UNIQUE NOT NULL,
      reator_num TEXT NOT NULL,
      lot_id TEXT,
      fase TEXT NOT NULL,
      acao TEXT NOT NULL,
      valor_anterior TEXT,
      valor_novo TEXT,
      operador TEXT,
      timestamp TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_tanque_pulmao_status ON tanque_pulmao(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_tanque_pulmao_lot_id ON tanque_pulmao(lot_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_processo_log_reator ON processo_log(reator_num)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_processo_log_lot ON processo_log(lot_id)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS analises (
      id TEXT PRIMARY KEY,
      node_id TEXT UNIQUE NOT NULL,
      lot_id TEXT NOT NULL,
      umidade_impureza TEXT DEFAULT '',
      cor_text TEXT DEFAULT '',
      agt REAL DEFAULT 0,
      resultado TEXT DEFAULT 'aguardando',
      analista TEXT,
      ph_produto REAL,
      data_coleta TEXT,
      motivo_reprovacao TEXT,
      observacao TEXT DEFAULT '',
      foto TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS laudos (
      id TEXT PRIMARY KEY,
      node_id TEXT UNIQUE NOT NULL,
      lot_id TEXT NOT NULL,
      umidade_impureza TEXT DEFAULT '',
      cor TEXT DEFAULT '',
      agt REAL DEFAULT 0,
      ph_produto REAL,
      sabao REAL DEFAULT 0,
      claridade TEXT DEFAULT 'cristalino',
      rendimento REAL DEFAULT 0,
      peso_final REAL DEFAULT 0,
      resultado TEXT DEFAULT 'pendente',
      observacao TEXT DEFAULT '',
      foto TEXT DEFAULT '',
      data_laudo TEXT,
      analista TEXT,
      nr_laudo TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS credentials (
      id TEXT PRIMARY KEY,
      sector_id TEXT NOT NULL,
      username TEXT NOT NULL,
      password TEXT NOT NULL,
      label TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      credential_id TEXT,
      sector_id TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (credential_id) REFERENCES credentials(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      lot_id TEXT NOT NULL,
      field TEXT NOT NULL,
      old_value TEXT,
      new_value TEXT,
      changed_by TEXT,
      changed_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_audit_lot ON audit_log(lot_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_audit_field ON audit_log(field)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      sector TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      lot_id TEXT DEFAULT '',
      changed_by TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      read INTEGER DEFAULT 0
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS lote_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lot_id TEXT NOT NULL,
      from_status TEXT DEFAULT '',
      to_status TEXT NOT NULL,
      changed_by TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_notifications_sector ON notifications(sector)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_lote_history_lot ON lote_history(lot_id)`);

  // Chat tables
  db.run(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL DEFAULT 'direct',
      sector_id TEXT DEFAULT NULL,
      title TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      last_message_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS chat_participants (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT DEFAULT 'member',
      joined_at TEXT DEFAULT (datetime('now')),
      last_read_at TEXT DEFAULT (datetime('now')),
      unread_count INTEGER DEFAULT 0,
      FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      client_message_id TEXT,
      type TEXT NOT NULL DEFAULT 'text',
      text TEXT DEFAULT '',
      media_url TEXT DEFAULT '',
      media_mime_type TEXT DEFAULT '',
      media_size INTEGER DEFAULT 0,
      media_duration REAL DEFAULT 0,
      media_width INTEGER DEFAULT 0,
      media_height INTEGER DEFAULT 0,
      status TEXT DEFAULT 'sent',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      deleted_at TEXT DEFAULT NULL,
      FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id)
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS message_attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_url TEXT NOT NULL,
      file_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER DEFAULT 0,
      duration REAL DEFAULT 0,
      width INTEGER DEFAULT 0,
      height INTEGER DEFAULT 0,
      thumbnail_url TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
    )
  `);

  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_conv_updated ON chat_conversations(updated_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_conv_sector ON chat_conversations(sector_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_part_conv ON chat_participants(conversation_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_msg_conv ON chat_messages(conversation_id, created_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_msg_sender ON chat_messages(sender_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_msg_client_id ON chat_messages(client_message_id)`);
  try { db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_msg_conv_client_unique ON chat_messages(conversation_id, client_message_id) WHERE client_message_id IS NOT NULL`); } catch {}
  db.run(`CREATE INDEX IF NOT EXISTS idx_msg_attachments_msg ON message_attachments(message_id)`);

  // Index for fast date-range queries on lotes
  db.run(`CREATE INDEX IF NOT EXISTS idx_lotes_created_at ON lotes(created_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_lotes_status ON lotes(status)`);

  // ─── Additional indexes for auth and foreign key lookups ────────────────────
  db.run(`CREATE INDEX IF NOT EXISTS idx_credentials_username ON credentials(username)`);
  db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_credentials_username_unique ON credentials(username)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)`);

  // User audit log table
  db.run(`
    CREATE TABLE IF NOT EXISTS user_audit_log (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      target_user TEXT NOT NULL,
      performed_by TEXT NOT NULL,
      details TEXT DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_audit_target ON user_audit_log(target_user)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_user_audit_created ON user_audit_log(created_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_analises_lot_id ON analises(lot_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_laudos_lot_id ON laudos(lot_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_reatores_lot_id ON reatores(lot_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_chat_participants_user_id ON chat_participants(user_id)`);

  // ─── Production batch system tables ─────────────────────────────────────────

  db.run(`
    CREATE TABLE IF NOT EXISTS reactor_batches (
      id TEXT PRIMARY KEY,
      reactor_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'vazio',
      total_quantity REAL DEFAULT 0,
      theoretical_agt REAL DEFAULT 0,
      current_ph REAL,
      ph_target REAL DEFAULT 2.0,
      acidification_status TEXT DEFAULT 'none',
      current_temperature REAL DEFAULT 25,
      created_at TEXT DEFAULT (datetime('now')),
      completed_at TEXT,
      sent_to_rest_at TEXT,
      created_by TEXT DEFAULT ''
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS reactor_batch_sources (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      lot_id TEXT,
      tanque_pulmao_movement_id TEXT,
      quantity REAL NOT NULL DEFAULT 0,
      agt_percentual REAL DEFAULT 0,
      potential_acid REAL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS tank_pulmao_entries (
      id TEXT PRIMARY KEY,
      lot_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      agt_percentual REAL NOT NULL,
      potential_acid REAL DEFAULT 0,
      entry_date TEXT,
      created_by TEXT DEFAULT '',
      status TEXT DEFAULT 'pendente',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS tank_pulmao_movements (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      quantity REAL NOT NULL,
      agt_average_used REAL DEFAULT 0,
      potential_acid REAL DEFAULT 0,
      destination_reactor_id TEXT,
      destination_batch_id TEXT,
      before_stock REAL DEFAULT 0,
      after_stock REAL DEFAULT 0,
      before_agt_average REAL DEFAULT 0,
      after_agt_average REAL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      created_by TEXT DEFAULT ''
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS reactor_reanalysis_requests (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      reactor_id TEXT NOT NULL,
      status TEXT DEFAULT 'pendente',
      requested_by TEXT DEFAULT '',
      requested_at TEXT DEFAULT (datetime('now')),
      answered_by TEXT,
      answered_at TEXT,
      ph_measured REAL,
      acidification_minutes INTEGER,
      observation TEXT DEFAULT ''
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS acidification_cycles (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      cycle_number INTEGER DEFAULT 1,
      ph_before REAL,
      acidification_minutes INTEGER,
      min_temperature_required REAL DEFAULT 80,
      temperature_at_start REAL,
      started_at TEXT,
      finished_at TEXT,
      started_by TEXT DEFAULT '',
      ph_after REAL,
      analyst_id TEXT DEFAULT '',
      status TEXT DEFAULT 'aguardando_pH',
      observation TEXT DEFAULT ''
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS rest_tank_batches (
      id TEXT PRIMARY KEY,
      source_reactor_id TEXT NOT NULL,
      source_batch_id TEXT NOT NULL,
      quantity REAL NOT NULL,
      agt_percentual REAL,
      ph_final REAL,
      started_at TEXT DEFAULT (datetime('now')),
      expected_finish_at TEXT,
      finished_at TEXT,
      status TEXT DEFAULT 'em_descanso',
      created_by TEXT DEFAULT ''
    )
  `);

  // ─── Production batch indexes ───────────────────────────────────────────────

  db.run(`CREATE INDEX IF NOT EXISTS idx_reactor_batches_reactor ON reactor_batches(reactor_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_reactor_batches_status ON reactor_batches(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_reactor_batch_sources_batch ON reactor_batch_sources(batch_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_tank_pulmao_entries_lot ON tank_pulmao_entries(lot_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_tank_pulmao_entries_status ON tank_pulmao_entries(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_tank_pulmao_movements_type ON tank_pulmao_movements(type)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_reactor_reanalysis_batch ON reactor_reanalysis_requests(batch_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_reactor_reanalysis_status ON reactor_reanalysis_requests(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_acidification_cycles_batch ON acidification_cycles(batch_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_acidification_cycles_status ON acidification_cycles(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_rest_tank_batches_status ON rest_tank_batches(status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_rest_tank_batches_source_reactor ON rest_tank_batches(source_reactor_id)`);

  // Logical partition views: Active (today) vs Historical (past)
  db.run(`CREATE VIEW IF NOT EXISTS v_lotes_ativos AS
    SELECT * FROM lotes WHERE DATE(created_at) = DATE('now', 'localtime')`);
  db.run(`CREATE VIEW IF NOT EXISTS v_lotes_historicos AS
    SELECT * FROM lotes WHERE DATE(created_at) < DATE('now', 'localtime')`);
}

// Migrate existing databases — add new columns if they don't exist
function migrateDb(db: SqlJsDatabase) {
  const newColumns = [
    { table: 'lotes', column: 'placa_carreta', type: 'TEXT DEFAULT \'\'' },
    { table: 'lotes', column: 'peso_bruto', type: 'REAL' },
    { table: 'lotes', column: 'peso_tara', type: 'REAL' },
    { table: 'lotes', column: 'peso_liquido', type: 'REAL' },
    { table: 'lotes', column: 'data_pesagem1', type: 'TEXT' },
    { table: 'lotes', column: 'data_pesagem2', type: 'TEXT' },
    { table: 'lotes', column: 'hora_saida', type: 'TEXT' },
    { table: 'analises', column: 'data_coleta', type: 'TEXT' },
    { table: 'analises', column: 'motivo_reprovacao', type: 'TEXT' },
    { table: 'analises', column: 'acidez', type: 'REAL DEFAULT 0' },
    { table: 'analises', column: 'umidade', type: 'REAL DEFAULT 0' },
    { table: 'analises', column: 'impureza', type: 'REAL DEFAULT 0' },
    { table: 'analises', column: 'agt', type: 'REAL DEFAULT 0' },
    { table: 'lotes', column: 'carga_concluida', type: 'INTEGER DEFAULT 0' },
    { table: 'lotes', column: 'data_fim_descanso', type: 'TEXT' },
    { table: 'lotes', column: 'data_inicio_descanso', type: 'TEXT' },
    { table: 'lotes', column: 'agt_estimado', type: 'REAL' },
    { table: 'lotes', column: 'agt_real', type: 'REAL' },
    { table: 'lotes', column: 'eficiencia', type: 'REAL' },
    { table: 'lotes', column: 'volume_tanque_limpo', type: 'REAL' },
    { table: 'reatores', column: 'data_fim_acidificacao', type: 'TEXT' },
    { table: 'reatores', column: 'data_fim_cozimento', type: 'TEXT' },
    { table: 'reatores', column: 'data_inicio_fase', type: 'TEXT' },
    { table: 'reatores', column: 'tempo_acidificacao_min', type: 'INTEGER DEFAULT 0' },
    { table: 'reatores', column: 'tentativas_ph', type: 'INTEGER DEFAULT 0' },
    { table: 'reatores', column: 'volume_transferido', type: 'REAL DEFAULT 0' },
    { table: 'reatores', column: 'agt_reator', type: 'REAL DEFAULT 0' },
    { table: 'reatores', column: 'observacoes_processo', type: "TEXT DEFAULT ''" },
    { table: 'analises', column: 'cor_text', type: "TEXT DEFAULT ''" },
    { table: 'analises', column: 'ph_produto', type: 'REAL' },
    { table: 'analises', column: 'observacao', type: "TEXT DEFAULT ''" },
    { table: 'analises', column: 'foto', type: "TEXT DEFAULT ''" },
    { table: 'analises', column: 'umidade_impureza', type: "TEXT DEFAULT ''" },
    { table: 'laudos', column: 'umidade_impureza', type: "TEXT DEFAULT ''" },
    { table: 'laudos', column: 'cor', type: "TEXT DEFAULT ''" },
    { table: 'laudos', column: 'agt', type: 'REAL DEFAULT 0' },
    { table: 'laudos', column: 'ph_produto', type: 'REAL' },
    { table: 'laudos', column: 'observacao', type: "TEXT DEFAULT ''" },
    { table: 'laudos', column: 'foto', type: "TEXT DEFAULT ''" },
    { table: 'chat_conversations', column: 'sector_id', type: 'TEXT DEFAULT NULL' },
    { table: 'chat_messages', column: 'client_message_id', type: 'TEXT' },
    { table: 'chat_messages', column: 'media_width', type: 'INTEGER DEFAULT 0' },
    { table: 'chat_messages', column: 'media_height', type: 'INTEGER DEFAULT 0' },
    { table: 'sessions', column: 'credential_id', type: 'TEXT' },
    { table: 'credentials', column: 'active', type: 'INTEGER DEFAULT 1' },
    { table: 'credentials', column: 'must_change_password', type: 'INTEGER DEFAULT 0' },
    { table: 'credentials', column: 'allowed_modules', type: 'TEXT DEFAULT \'\'' },
    { table: 'credentials', column: 'display_name', type: 'TEXT DEFAULT \'\'' },
    { table: 'credentials', column: 'failed_login_attempts', type: 'INTEGER DEFAULT 0' },
    { table: 'credentials', column: 'locked_until', type: 'TEXT DEFAULT NULL' },
    { table: 'credentials', column: 'is_admin', type: 'INTEGER DEFAULT 0' },
    { table: 'credentials', column: 'permissions', type: 'TEXT DEFAULT NULL' },
  ];

  for (const col of newColumns) {
    try {
      db.run(`ALTER TABLE ${col.table} ADD COLUMN ${col.column} ${col.type}`);
    } catch {
      // Column already exists — ignore
    }
  }

  // Set is_admin = 1 for existing gerencia users
  try { db.run(`UPDATE credentials SET is_admin = 1 WHERE sector_id = 'gerencia' AND is_admin = 0`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_credentials_is_admin ON credentials(is_admin)`); } catch {}

  // Create index on sessions.credential_id after the column migration
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_credential_id ON sessions(credential_id)`); } catch {}

  // Create audit_log table if not exists (idempotent)
  db.run(`CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    lot_id TEXT NOT NULL,
    field TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    changed_by TEXT,
    changed_at TEXT DEFAULT (datetime('now'))
  )`);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_audit_lot ON audit_log(lot_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_audit_field ON audit_log(field)`); } catch {}

  // Create notifications and lote_history tables if not exists (idempotent)
  db.run(`CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    sector TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    lot_id TEXT DEFAULT '',
    changed_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    read INTEGER DEFAULT 0
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS lote_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lot_id TEXT NOT NULL,
    from_status TEXT DEFAULT '',
    to_status TEXT NOT NULL,
    changed_by TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  )`);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_notifications_sector ON notifications(sector)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_lote_history_lot ON lote_history(lot_id)`); } catch {}

  // Create message_attachments table if not exists (idempotent)
  db.run(`CREATE TABLE IF NOT EXISTS message_attachments (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL,
    file_name TEXT NOT NULL,
    original_name TEXT NOT NULL,
    file_url TEXT NOT NULL,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER DEFAULT 0,
    duration REAL DEFAULT 0,
    width INTEGER DEFAULT 0,
    height INTEGER DEFAULT 0,
    thumbnail_url TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE
  )`);
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_msg_attachments_msg ON message_attachments(message_id)`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_chat_msg_client_id ON chat_messages(client_message_id)`); } catch {}
  try { db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_msg_conv_client_unique ON chat_messages(conversation_id, client_message_id) WHERE client_message_id IS NOT NULL`); } catch {}
  try { db.run(`CREATE INDEX IF NOT EXISTS idx_sessions_credential_id ON sessions(credential_id)`); } catch {}
  try {
    db.run(`
      UPDATE sessions
      SET credential_id = (
        SELECT c.id FROM credentials c
        WHERE c.sector_id = sessions.sector_id
        ORDER BY c.created_at ASC
        LIMIT 1
      )
      WHERE credential_id IS NULL OR credential_id = ''
    `);
  } catch {}
}

// ─── Cascade delete helper ────────────────────────────────────────────────────

export function deleteLoteAndRelated(nodeId: string) {
  // Get lot_id for related table deletes
  const lote = queryOne('SELECT lot_id FROM lotes WHERE node_id = ?', [nodeId]);
  if (!lote) return;

  const lotId = lote.lot_id;

  // Delete related records in order (child tables first)
  run('DELETE FROM analises WHERE lot_id = ?', [lotId]);
  run('DELETE FROM laudos WHERE lot_id = ?', [lotId]);
  run('DELETE FROM reatores WHERE lot_id = ?', [lotId]);
  run('DELETE FROM tanque_pulmao WHERE lot_id = ?', [lotId]);
  run('DELETE FROM processo_log WHERE lot_id = ?', [lotId]);
  run('DELETE FROM lote_history WHERE lot_id = ?', [lotId]);
  run('DELETE FROM audit_log WHERE lot_id = ?', [lotId]);
  run('DELETE FROM notifications WHERE lot_id = ?', [lotId]);

  // Finally delete the lote itself
  run('DELETE FROM lotes WHERE node_id = ?', [nodeId]);
}

// ─── Migrate legacy plaintext passwords to bcrypt ────────────────────────────────

function migrateLegacyPasswords(db: SqlJsDatabase) {
  try {
    const rows = queryAll('SELECT id, password FROM credentials');
    let migrated = 0;
    for (const row of rows) {
      const pw = row.password as string;
      if (pw.startsWith('$2b$') || pw.startsWith('$2a$') || pw.startsWith('$2y$')) continue;
      const hashed = bcrypt.hashSync(pw, 10);
      db.run('UPDATE credentials SET password = ? WHERE id = ?', [hashed, row.id]);
      migrated++;
    }
    if (migrated > 0) {
      console.log(`[DB] Migrated ${migrated} legacy passwords to bcrypt`);
    }
  } catch (e) {
    console.error('[DB] Password migration error:', e);
  }
}

// Helpers to query and convert rows
export function queryAll(sql: string, params: any[] = []): any[] {
  const d = getDb();
  const stmt = d.prepare(sql);
  stmt.bind(params);
  const rows: any[] = [];
  while (stmt.step()) {
    const row: any = {};
    const columns = stmt.getColumnNames();
    const values = stmt.get();
    for (let i = 0; i < columns.length; i++) {
      row[columns[i]] = values[i];
    }
    rows.push(row);
  }
  stmt.free();
  return rows;
}

export function queryOne(sql: string, params: any[] = []): any | null {
  const rows = queryAll(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function run(sql: string, params: any[] = []): void {
  const d = getDb();
  d.run(sql, params);
}

export function getSessionByToken(token: string) {
  return queryOne(
    `SELECT s.id as session_id, s.credential_id, s.sector_id, s.token,
            c.username, c.label, c.display_name, c.is_admin, c.active, c.allowed_modules, c.permissions
     FROM sessions s
     JOIN credentials c ON c.id = s.credential_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`,
    [token]
  );
}

// Convert DB row to camelCase for frontend
export function rowToLote(row: any) {
  return {
    id: row.id,
    nodeId: row.node_id,
    lotId: row.lot_id,
    status: row.status,
    placa: row.placa,
    placaCarreta: row.placa_carreta ?? '',
    motorista: row.motorista,
    fornecedor: row.fornecedor,
    produto: row.produto,
    pesoEntrada: row.peso_entrada,
    pesoSaida: row.peso_saida ?? undefined,
    pesoBruto: row.peso_bruto ?? undefined,
    pesoTara: row.peso_tara ?? undefined,
    pesoLiquido: row.peso_liquido ?? undefined,
    rendimento: row.rendimento ?? undefined,
    dataEntrada: row.data_entrada ?? undefined,
    dataPesagem1: row.data_pesagem1 ?? undefined,
    dataPesagem2: row.data_pesagem2 ?? undefined,
    horaSaida: row.hora_saida ?? undefined,
    decisaoComercial: row.decisao_comercial,
    reator: row.reator ?? undefined,
    obsGeral: row.obs_geral ?? undefined,
    cargaConcluida: !!row.carga_concluida,
    dataFimDescanso: row.data_fim_descanso ?? undefined,
    dataInicioDescanso: row.data_inicio_descanso ?? undefined,
    agtEstimado: row.agt_estimado ?? undefined,
    agtReal: row.agt_real ?? undefined,
    eficiencia: row.eficiencia ?? undefined,
    volumeTanqueLimpo: row.volume_tanque_limpo ?? undefined,
    createdAt: row.created_at,
  };
}

export function rowToReator(row: any) {
  return {
    id: row.id,
    nodeId: row.node_id,
    lotId: row.lot_id ?? undefined,
    num: row.num,
    fase: row.fase,
    temp: row.temp,
    ph: row.ph,
    minAcido: row.min_acido ?? undefined,
    tentativas: row.tentativas ?? undefined,
    operador: row.operador ?? undefined,
    dataFimAcidificacao: row.data_fim_acidificacao ?? undefined,
    dataFimCozimento: row.data_fim_cozimento ?? undefined,
    dataInicioFase: row.data_inicio_fase ?? undefined,
    tempoAcidificacaoMin: row.tempo_acidificacao_min ?? undefined,
    tentativasPh: row.tentativas_ph ?? undefined,
    volumeTransferido: row.volume_transferido ?? undefined,
    agtReator: row.agt_reator ?? undefined,
    observacoesProcesso: row.observacoes_processo ?? undefined,
  };
}

export function rowToAnalise(row: any) {
  const corText = row.cor_text != null && row.cor_text !== ''
    ? String(row.cor_text)
    : row.cor != null ? String(row.cor) : '';
  const umidadeImpureza = row.umidade_impureza != null && row.umidade_impureza !== ''
    ? String(row.umidade_impureza)
    : [row.umidade, row.impureza].filter(v => v != null && v !== 0).join(' / ') || '';
  return {
    id: row.id,
    nodeId: row.node_id,
    lotId: row.lot_id,
    umidadeImpureza,
    cor: corText,
    agt: row.agt ?? 0,
    resultado: row.resultado,
    analista: row.analista ?? undefined,
    phProduto: row.ph_produto ?? row.ph_final ?? undefined,
    phFinal: row.ph_final ?? undefined,
    dataColeta: row.data_coleta ?? undefined,
    motivoReprovacao: row.motivo_reprovacao ?? undefined,
    observacao: row.observacao ?? undefined,
    foto: row.foto ?? undefined,
  };
}

export function rowToLaudo(row: any) {
  return {
    id: row.id,
    nodeId: row.node_id,
    lotId: row.lot_id,
    umidadeImpureza: row.umidade_impureza ?? '',
    cor: row.cor ?? '',
    agt: row.agt ?? 0,
    phProduto: row.ph_produto ?? undefined,
    sabao: row.sabao,
    claridade: row.claridade,
    rendimento: row.rendimento,
    pesoFinal: row.peso_final,
    resultado: row.resultado,
    observacao: row.observacao ?? undefined,
    foto: row.foto ?? undefined,
    dataLaudo: row.data_laudo ?? undefined,
    analista: row.analista ?? undefined,
    nrLaudo: row.nr_laudo ?? undefined,
  };
}

export function rowToTanquePulmao(row: any) {
  return {
    id: row.id,
    nodeId: row.node_id,
    reatorNum: row.reator_num,
    lotId: row.lot_id,
    volume: row.volume,
    agtEntrada: row.agt_entrada,
    temperatura: row.temperatura,
    phSaida: row.ph_saida,
    dataEntrada: row.data_entrada,
    dataSaida: row.data_saida ?? undefined,
    status: row.status,
    observacoes: row.observacoes ?? '',
  };
}

export function rowToProcessoLog(row: any) {
  return {
    id: row.id,
    nodeId: row.node_id,
    reatorNum: row.reator_num,
    lotId: row.lot_id ?? undefined,
    fase: row.fase,
    acao: row.acao,
    valorAnterior: row.valor_anterior ?? undefined,
    valorNovo: row.valor_novo ?? undefined,
    operador: row.operador ?? undefined,
    timestamp: row.timestamp,
  };
}

export function rowToReactorBatch(row: any): any {
  return {
    id: row.id,
    reactorId: row.reactor_id,
    status: row.status,
    totalQuantity: row.total_quantity,
    theoreticalAgt: row.theoretical_agt,
    currentPh: row.current_ph ?? undefined,
    phTarget: row.ph_target ?? 2.0,
    acidificationStatus: row.acidification_status ?? 'none',
    currentTemperature: row.current_temperature ?? 25,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? undefined,
    sentToRestAt: row.sent_to_rest_at ?? undefined,
    createdBy: row.created_by ?? '',
    sources: [] as any[],
  };
}

export function rowToReactorBatchSource(row: any) {
  return {
    id: row.id,
    batchId: row.batch_id,
    sourceType: row.source_type,
    lotId: row.lot_id ?? undefined,
    tanquePulmaoMovementId: row.tanque_pulmao_movement_id ?? undefined,
    quantity: row.quantity,
    agtPercentual: row.agt_percentual ?? 0,
    potentialAcid: row.potential_acid ?? 0,
    createdAt: row.created_at,
  };
}

export function rowToTankPulmaoEntry(row: any) {
  return {
    id: row.id,
    lotId: row.lot_id,
    quantity: row.quantity,
    agtPercentual: row.agt_percentual,
    potentialAcid: row.potential_acid ?? 0,
    entryDate: row.entry_date ?? undefined,
    createdBy: row.created_by ?? '',
    status: row.status ?? 'pendente',
    createdAt: row.created_at,
  };
}

export function rowToTankPulmaoMovement(row: any) {
  return {
    id: row.id,
    type: row.type,
    quantity: row.quantity,
    agtAverageUsed: row.agt_average_used ?? 0,
    potentialAcid: row.potential_acid ?? 0,
    destinationReactorId: row.destination_reactor_id ?? undefined,
    destinationBatchId: row.destination_batch_id ?? undefined,
    beforeStock: row.before_stock ?? 0,
    afterStock: row.after_stock ?? 0,
    beforeAgtAverage: row.before_agt_average ?? 0,
    afterAgtAverage: row.after_agt_average ?? 0,
    createdAt: row.created_at,
    createdBy: row.created_by ?? '',
  };
}

export function rowToReanalysisRequest(row: any) {
  return {
    id: row.id,
    batchId: row.batch_id,
    reactorId: row.reactor_id,
    status: row.status ?? 'pendente',
    requestedBy: row.requested_by ?? '',
    requestedAt: row.requested_at,
    answeredBy: row.answered_by ?? undefined,
    answeredAt: row.answered_at ?? undefined,
    phMeasured: row.ph_measured ?? undefined,
    acidificationMinutes: row.acidification_minutes ?? undefined,
    observation: row.observation ?? '',
  };
}

export function rowToAcidificationCycle(row: any) {
  return {
    id: row.id,
    batchId: row.batch_id,
    cycleNumber: row.cycle_number ?? 1,
    phBefore: row.ph_before ?? undefined,
    acidificationMinutes: row.acidification_minutes ?? undefined,
    minTemperatureRequired: row.min_temperature_required ?? 80,
    temperatureAtStart: row.temperature_at_start ?? undefined,
    startedAt: row.started_at ?? undefined,
    finishedAt: row.finished_at ?? undefined,
    startedBy: row.started_by ?? '',
    phAfter: row.ph_after ?? undefined,
    analystId: row.analyst_id ?? '',
    status: row.status ?? 'aguardando_pH',
    observation: row.observation ?? '',
  };
}

export function rowToRestTankBatch(row: any) {
  return {
    id: row.id,
    sourceReactorId: row.source_reactor_id,
    sourceBatchId: row.source_batch_id,
    quantity: row.quantity,
    agtPercentual: row.agt_percentual ?? undefined,
    phFinal: row.ph_final ?? undefined,
    startedAt: row.started_at,
    expectedFinishAt: row.expected_finish_at ?? undefined,
    finishedAt: row.finished_at ?? undefined,
    status: row.status ?? 'em_descanso',
    createdBy: row.created_by ?? '',
  };
}

// ─── Tank Pulmão composition helper ────────────────────────────────────────

export function getTankPulmaoComposition() {
  const entries = queryAll(
    `SELECT * FROM tank_pulmao_entries WHERE status = 'confirmada' ORDER BY created_at ASC`
  );
  let totalQuantity = 0;
  let weightedAgtSum = 0;
  const composition = entries.map((row: any) => {
    const entry = rowToTankPulmaoEntry(row);
    totalQuantity += entry.quantity;
    weightedAgtSum += entry.quantity * entry.agtPercentual;
    return entry;
  });
  const agtAverage = totalQuantity > 0 ? weightedAgtSum / totalQuantity : 0;
  return { entries: composition, totalQuantity, agtAverage };
}

// ─── Notification helpers ───

export function insertNotification(event: { id: string; type: string; sector: string; title: string; message: string; lotId?: string; changedBy?: string }) {
  run(
    `INSERT INTO notifications (id, type, sector, title, message, lot_id, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [event.id, event.type, event.sector, event.title, event.message, event.lotId || '', event.changedBy || '']
  );
}

export function getNotificationsBySector(sector: string, limit = 50, offset = 0) {
  return queryAll(
    `SELECT * FROM notifications WHERE sector = ? OR sector = 'all' ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [sector, limit, offset]
  );
}

export function markNotificationRead(id: string) {
  run(`UPDATE notifications SET read = 1 WHERE id = ?`, [id]);
}

export function markNotificationReadForSector(id: string, sector: string) {
  run(`UPDATE notifications SET read = 1 WHERE id = ? AND (sector = ? OR sector = 'all')`, [id, sector]);
}

export function markAllNotificationsRead(sector: string) {
  run(`UPDATE notifications SET read = 1 WHERE (sector = ? OR sector = 'all') AND read = 0`, [sector]);
}

export function getUnreadCount(sector: string): number {
  const row = queryOne(
    `SELECT COUNT(*) as count FROM notifications WHERE (sector = ? OR sector = 'all') AND read = 0`,
    [sector]
  );
  return row?.count ?? 0;
}

export function getChatUsersForDirectory() {
  return queryAll(
    `SELECT username, sector_id, label, created_at
     FROM credentials
     WHERE sector_id NOT IN ('admin-database', 'alertas')
     ORDER BY sector_id ASC, username ASC`
  );
}

export function deleteOldNotifications(maxAgeDays = 30) {
  run(`DELETE FROM notifications WHERE created_at < datetime('now', '-' || ? || ' days')`, [maxAgeDays]);
}

// ─── Lote history helpers ───

export function insertLoteHistory(lotId: string, fromStatus: string, toStatus: string, changedBy: string) {
  run(
    `INSERT INTO lote_history (lot_id, from_status, to_status, changed_by) VALUES (?, ?, ?, ?)`,
    [lotId, fromStatus, toStatus, changedBy]
  );
}

export function getLoteHistory(lotId: string) {
  return queryAll(
    `SELECT * FROM lote_history WHERE lot_id = ? ORDER BY created_at DESC`,
    [lotId]
  );
}

// ─── User audit log helpers ──────────────────────────────────────────────────

export function logUserAction(action: string, targetUser: string, performedBy: string, details: Record<string, any> = {}) {
  const id = `audit_${uuid().slice(0, 12)}`;
  run(
    `INSERT INTO user_audit_log (id, action, target_user, performed_by, details) VALUES (?, ?, ?, ?, ?)`,
    [id, action, targetUser, performedBy, JSON.stringify(details)]
  );
}

// ─── Chat helpers ──────────────────────────────────────────────────────────────

export function createConversation(conv: { id: string; type: string; title: string; createdBy: string; sectorId?: string }) {
  run(
    `INSERT INTO chat_conversations (id, type, sector_id, title, created_by) VALUES (?, ?, ?, ?, ?)`,
    [conv.id, conv.type, conv.sectorId || null, conv.title, conv.createdBy]
  );
}

export function addParticipant(part: { id: string; conversationId: string; userId: string; role?: string }) {
  run(
    `INSERT INTO chat_participants (id, conversation_id, user_id, role) VALUES (?, ?, ?, ?)`,
    [part.id, part.conversationId, part.userId, part.role || 'member']
  );
}

export function getConversationsForUser(userId: string) {
  return queryAll(
    `SELECT c.* FROM chat_conversations c
     JOIN chat_participants p ON c.id = p.conversation_id
     WHERE p.user_id = ?
     ORDER BY c.updated_at DESC`,
    [userId]
  );
}

export function getParticipantsForConversation(conversationId: string) {
  return queryAll(
    `SELECT * FROM chat_participants WHERE conversation_id = ?`,
    [conversationId]
  );
}

export function getMessagesForConversation(conversationId: string, limit = 50, before?: string) {
  if (before) {
    return queryAll(
      `SELECT * FROM chat_messages WHERE conversation_id = ? AND created_at < ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT ?`,
      [conversationId, before, limit]
    ).reverse();
  }
  return queryAll(
    `SELECT * FROM chat_messages WHERE conversation_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT ?`,
    [conversationId, limit]
  ).reverse();
}

export function sendMessage(msg: { id: string; conversationId: string; senderId: string; clientMessageId?: string; type: string; text: string; mediaUrl?: string; mediaMimeType?: string; mediaSize?: number; mediaDuration?: number; mediaWidth?: number; mediaHeight?: number }) {
  run(
    `INSERT INTO chat_messages (id, conversation_id, sender_id, client_message_id, type, text, media_url, media_mime_type, media_size, media_duration, media_width, media_height) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [msg.id, msg.conversationId, msg.senderId, msg.clientMessageId || null, msg.type, msg.text, msg.mediaUrl || '', msg.mediaMimeType || '', msg.mediaSize || 0, msg.mediaDuration || 0, msg.mediaWidth || 0, msg.mediaHeight || 0]
  );
  // Update conversation timestamps
  run(
    `UPDATE chat_conversations SET updated_at = datetime('now'), last_message_at = datetime('now') WHERE id = ?`,
    [msg.conversationId]
  );
}

export function getMessageByClientId(conversationId: string, clientMessageId?: string) {
  if (!clientMessageId) return null;
  return queryOne(
    `SELECT * FROM chat_messages WHERE conversation_id = ? AND client_message_id = ? AND deleted_at IS NULL`,
    [conversationId, clientMessageId]
  );
}

export function markConversationRead(conversationId: string, userId: string) {
  run(
    `UPDATE chat_participants SET unread_count = 0, last_read_at = datetime('now') WHERE conversation_id = ? AND user_id = ?`,
    [conversationId, userId]
  );
}

export function incrementUnreadCount(conversationId: string, excludeUserId: string) {
  run(
    `UPDATE chat_participants SET unread_count = unread_count + 1 WHERE conversation_id = ? AND user_id != ?`,
    [conversationId, excludeUserId]
  );
}

export function getUnreadCountForUser(userId: string): number {
  const row = queryOne(
    `SELECT SUM(unread_count) as total FROM chat_participants WHERE user_id = ?`,
    [userId]
  );
  return row?.total ?? 0;
}

export function findDirectConversation(user1: string, user2: string): any | null {
  return queryOne(
    `SELECT c.* FROM chat_conversations c
     JOIN chat_participants p1 ON c.id = p1.conversation_id AND p1.user_id = ?
     JOIN chat_participants p2 ON c.id = p2.conversation_id AND p2.user_id = ?
     WHERE c.type = 'direct'`,
    [user1, user2]
  );
}

export function deleteMessage(messageId: string) {
  run(`UPDATE chat_messages SET deleted_at = datetime('now') WHERE id = ?`, [messageId]);
}

export function addAttachment(att: { id: string; messageId: string; fileName: string; originalName: string; fileUrl: string; filePath: string; mimeType: string; size: number; duration?: number; width?: number; height?: number; thumbnailUrl?: string }) {
  run(
    `INSERT INTO message_attachments (id, message_id, file_name, original_name, file_url, file_path, mime_type, size, duration, width, height, thumbnail_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [att.id, att.messageId, att.fileName, att.originalName, att.fileUrl, att.filePath, att.mimeType, att.size, att.duration || 0, att.width || 0, att.height || 0, att.thumbnailUrl || '']
  );
}

export function getAttachmentsForMessage(messageId: string) {
  return queryAll(`SELECT * FROM message_attachments WHERE message_id = ?`, [messageId]);
}

export function getAttachmentsForMessages(messageIds: string[]) {
  if (!messageIds.length) return [];
  const placeholders = messageIds.map(() => '?').join(',');
  return queryAll(`SELECT * FROM message_attachments WHERE message_id IN (${placeholders})`, messageIds);
}

// ─── Sector chat auto-creation ─────────────────────────────────────────────────

const SECTOR_CHAT_CONFIGS: Array<{ sectorId: string; title: string }> = [
  { sectorId: 'portaria', title: 'Portaria' },
  { sectorId: 'balanca', title: 'Balança' },
  { sectorId: 'laboratorio', title: 'Laboratório' },
  { sectorId: 'comercial', title: 'Comercial' },
  { sectorId: 'producao', title: 'Produção' },
  { sectorId: 'descanso', title: 'Descanso' },
  { sectorId: 'tridecanter', title: 'Tridecanter' },
  { sectorId: 'estoque', title: 'Estoque' },
  { sectorId: 'manutencao', title: 'Manutenção' },
  { sectorId: 'administracao', title: 'Administração' },
  { sectorId: 'gerencia', title: 'Torre de Controle' },
  { sectorId: 'qualidade', title: 'Qualidade' },
  { sectorId: 'diretoria', title: 'Diretoria / Gerência' },
];

export function ensureDefaultSectorChats() {
  for (const cfg of SECTOR_CHAT_CONFIGS) {
    const existing = queryOne(
      `SELECT id FROM chat_conversations WHERE type = 'sector' AND sector_id = ?`,
      [cfg.sectorId]
    );

    let convId: string;
    if (existing) {
      convId = existing.id;
    } else {
      convId = `sector_${cfg.sectorId}`;
      createConversation({
        id: convId,
        type: 'sector',
        sectorId: cfg.sectorId,
        title: cfg.title,
        createdBy: 'system',
      });
      console.log(`[Chat] Created sector chat: ${cfg.title} (${cfg.sectorId})`);
    }

    // Auto-add all users from this sector as participants (idempotent)
    const users = queryAll(`SELECT username FROM credentials WHERE sector_id = ?`, [cfg.sectorId]);
    let added = 0;
    for (const u of users) {
      const alreadyParticipant = queryOne(
        `SELECT id FROM chat_participants WHERE conversation_id = ? AND user_id = ?`,
        [convId, u.username]
      );
      if (!alreadyParticipant) {
        addParticipant({
          id: `part_${uuid().slice(0, 8)}`,
          conversationId: convId,
          userId: u.username,
          role: 'member',
        });
        added++;
      }
    }
    if (added > 0) {
      console.log(`[Chat] Added ${added} participants to sector chat: ${cfg.title} (${cfg.sectorId})`);
    }
  }
}
