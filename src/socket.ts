import type { Server, Socket } from 'socket.io';
import { getSessionByToken, queryAll, rowToLote, rowToReator, rowToAnalise, rowToLaudo, rowToTanquePulmao, rowToProcessoLog, rowToReactorBatch, rowToAcidificationCycle, rowToRestTankBatch, rowToReanalysisRequest, rowToTankPulmaoEntry, rowToTankPulmaoMovement, run } from './db/index.js';

// Sector rooms map — each sector joins its room on connect
const SECTOR_ROOMS: Record<string, string> = {
  portaria: 'sector:portaria',
  balanca: 'sector:balanca',
  laboratorio: 'sector:laboratorio',
  comercial: 'sector:comercial',
  producao: 'sector:producao',
  pesagem_final: 'sector:pesagem_final',
  descanso: 'sector:descanso',
  tridecanter: 'sector:tridecanter',
  estoque: 'sector:estoque',
  gerencia: 'sector:gerencia',
};

// Notification event types
export interface NotificationEvent {
  id: string;
  type: 'truck_arrived' | 'truck_called' | 'analysis_ready' | 'status_changed' | 'weight_complete' | 'ticket_generated' | 'return_to_scale' | 'timer_expired' | 'temp_in_range' | 'ph_alert' | 'batch_created' | 'batch_complete' | 'acidification_started' | 'acidification_finished' | 'reanalysis_requested' | 'reanalysis_responded' | 'ph_approved' | 'ph_needs_cycle' | 'descanso_started' | 'descanso_finished' | 'tank_entry' | 'tank_exit';
  sector: string;
  title: string;
  message: string;
  lotId?: string;
  changedBy?: string;
  timestamp: string;
}

export function setupSocket(io: Server) {
  // Socket authentication middleware — validates token and checks active status
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token
      || (socket.handshake.headers?.authorization as string)?.replace('Bearer ', '')
      || socket.handshake.query?.token as string;

    if (!token) {
      return next(new Error('Authentication required'));
    }

    const session = getSessionByToken(token);

    if (!session) {
      return next(new Error('Invalid or expired token'));
    }

    // Reject deactivated users
    if (session.active === 0) {
      run('DELETE FROM sessions WHERE credential_id = ?', [session.credential_id]);
      return next(new Error('Account deactivated'));
    }

    // Store user info on socket for use in event handlers
    (socket as any).data = {
      ...(socket as any).data || {},
      user: {
        credentialId: session.credential_id,
        sectorId: session.sector_id,
        username: session.username,
        label: session.label || session.sector_id,
        displayName: session.display_name || session.label || session.sector_id,
        isAdmin: !!session.is_admin,
      },
    };

    console.log(`[Socket] Authenticated ${session.username} (${session.sector_id}) on socket ${socket.id}`);
    next();
  });

  io.on('connection', (socket: Socket) => {
    const userData = (socket as any).data?.user;
    console.log(`Client connected: ${socket.id} (user: ${userData?.username || 'unknown'})`);

    // Auto-join user's sector room
    if (userData) {
      const room = SECTOR_ROOMS[userData.sectorId];
      if (room) {
        socket.join(room);
        console.log(`[Socket] Auto-joined ${userData.username} to room: ${room}`);
      }
      if (userData.isAdmin) {
        socket.join('tower');
        console.log(`[Socket] Auto-joined ${userData.username} to tower room`);
      }
    }

    // Send initial data on connection
    socket.emit('lotes:updated', queryAll('SELECT * FROM lotes').map(rowToLote));
    socket.emit('reatores:updated', queryAll('SELECT * FROM reatores').map(rowToReator));
    socket.emit('analises:updated', queryAll('SELECT * FROM analises').map(rowToAnalise));
    socket.emit('laudos:updated', queryAll('SELECT * FROM laudos').map(rowToLaudo));
    socket.emit('tanque_pulmao:updated', queryAll('SELECT * FROM tanque_pulmao').map(rowToTanquePulmao));
    socket.emit('processo_log:updated', queryAll('SELECT * FROM processo_log ORDER BY timestamp DESC').map(rowToProcessoLog));

    // Join sector room — client sends 'join:sector' with their sector ID
    socket.on('join:sector', (sectorId: string) => {
      const requestedSector = userData?.isAdmin ? sectorId : userData?.sectorId;
      const room = requestedSector ? SECTOR_ROOMS[requestedSector] : undefined;
      if (room) {
        socket.join(room);
        console.log(`Client ${socket.id} joined room: ${room}`);
      }
      // Control tower (admin) joins a special 'tower' room
      if (requestedSector === 'gerencia') {
        socket.join('tower');
        console.log(`Client ${socket.id} joined tower room`);
      }
    });

    // Leave sector room
    socket.on('leave:sector', (sectorId: string) => {
      const requestedSector = userData?.isAdmin ? sectorId : userData?.sectorId;
      const room = requestedSector ? SECTOR_ROOMS[requestedSector] : undefined;
      if (room) socket.leave(room);
      if (requestedSector === 'gerencia') socket.leave('tower');
    });

    // Chat events disabled
    socket.on('chat:register', () => {
      // no-op — chat desativado
    });
    socket.on('chat:join', () => {
      // no-op — chat desativado
    });
    socket.on('chat:leave', () => {
      // no-op — chat desativado
    });
    socket.on('chat:typing', () => {
      // no-op — chat desativado
    });

    socket.on('disconnect', () => {
      console.log(`Client disconnected: ${socket.id}`);
    });
  });
}

// ─── Data update emitters (broadcast to all) ────────────────────────────────────

export function emitLotesUpdate(io: Server) {
  const data = queryAll('SELECT * FROM lotes').map(rowToLote);
  console.log(`[Socket] Emitting lotes:updated → ${data.length} lotes to all clients`);
  io.emit('lotes:updated', data);
}

export function emitReatoresUpdate(io: Server) {
  const data = queryAll('SELECT * FROM reatores').map(rowToReator);
  console.log(`[Socket] Emitting reatores:updated → ${data.length} reatores to all clients`);
  io.emit('reatores:updated', data);
}

export function emitAnalisesUpdate(io: Server) {
  const data = queryAll('SELECT * FROM analises').map(rowToAnalise);
  console.log(`[Socket] Emitting analises:updated → ${data.length} analises to all clients`);
  io.emit('analises:updated', data);
}

export function emitLaudosUpdate(io: Server) {
  const data = queryAll('SELECT * FROM laudos').map(rowToLaudo);
  console.log(`[Socket] Emitting laudos:updated → ${data.length} laudos to all clients`);
  io.emit('laudos:updated', data);
}

// ─── Notification emitters (targeted to sector rooms) ────────────────────────────

export function emitNotification(io: Server, event: NotificationEvent) {
  console.log(`[Socket] Emitting notification → type=${event.type} sector=${event.sector} title="${event.title}" lotId=${event.lotId || 'N/A'}`);

  // Always emit to tower (gerencia/control-tower)
  io.to('tower').emit('notification', event);

  // Emit to specific sector rooms based on event type
  switch (event.type) {
    case 'truck_arrived':
      // Portaria registered a truck → notify balanca and tower
      io.to('sector:balanca').emit('notification', event);
      console.log('[Socket] → sent truck_arrived to sector:balanca');
      break;
    case 'truck_called':
      // Balanca called a truck → notify portaria and tower
      io.to('sector:portaria').emit('notification', event);
      console.log('[Socket] → sent truck_called to sector:portaria');
      break;
    case 'analysis_ready':
      // Lab finished analysis → notify comercial, producao and tower
      io.to('sector:comercial').emit('notification', event);
      io.to('sector:producao').emit('notification', event);
      console.log('[Socket] → sent analysis_ready to sector:comercial, sector:producao');
      break;
    case 'weight_complete':
      // Balanca completed both weighings → notify tower
      console.log('[Socket] → sent weight_complete to tower');
      break;
    case 'ticket_generated':
      console.log('[Socket] → sent ticket_generated to tower');
      break;
    case 'status_changed':
      // Lote changed status → notify relevant sectors and tower
      io.to('sector:portaria').emit('notification', event);
      io.to('sector:balanca').emit('notification', event);
      console.log('[Socket] → sent status_changed to sector:portaria, sector:balanca');
      break;
    case 'return_to_scale':
      // Produção finished unloading → notify balanca for 2nd weighing
      io.to('sector:balanca').emit('notification', event);
      console.log('[Socket] → sent return_to_scale to sector:balanca');
      break;
    case 'timer_expired':
      // Timer expired (acidificacao or cozimento) → notify producao
      io.to('sector:producao').emit('notification', event);
      console.log('[Socket] → sent timer_expired to sector:producao');
      break;
    case 'temp_in_range':
      // Temperature reached ideal range → notify producao
      io.to('sector:producao').emit('notification', event);
      console.log('[Socket] → sent temp_in_range to sector:producao');
      break;
    case 'ph_alert':
      // pH out of range alert → notify producao and laboratorio
      io.to('sector:producao').emit('notification', event);
      io.to('sector:laboratorio').emit('notification', event);
      console.log('[Socket] → sent ph_alert to sector:producao, sector:laboratorio');
      break;
    case 'batch_created':
    case 'batch_complete':
    case 'acidification_started':
    case 'acidification_finished':
      io.to('sector:producao').emit('notification', event);
      io.to('sector:gerencia').emit('notification', event);
      break;
    case 'reanalysis_requested':
      io.to('sector:laboratorio').emit('notification', event);
      io.to('sector:producao').emit('notification', event);
      io.to('sector:gerencia').emit('notification', event);
      break;
    case 'reanalysis_responded':
    case 'ph_approved':
    case 'ph_needs_cycle':
      io.to('sector:producao').emit('notification', event);
      io.to('sector:laboratorio').emit('notification', event);
      io.to('sector:gerencia').emit('notification', event);
      break;
    case 'descanso_started':
    case 'descanso_finished':
      io.to('sector:descanso').emit('notification', event);
      io.to('sector:producao').emit('notification', event);
      io.to('sector:gerencia').emit('notification', event);
      break;
    case 'tank_entry':
    case 'tank_exit':
      io.to('sector:producao').emit('notification', event);
      io.to('sector:estoque').emit('notification', event);
      io.to('sector:gerencia').emit('notification', event);
      break;
  }

  // Also broadcast to all clients for any listener that wants global notifications
  io.emit('notification:broadcast', event);
  console.log('[Socket] → broadcast notification:broadcast to all');
}

// ─── Tanque Pulmão & Processo Log emitters ────────────────────────────────────

export function emitTanquePulmaoUpdate(io: Server) {
  const data = queryAll('SELECT * FROM tanque_pulmao').map(rowToTanquePulmao);
  console.log(`[Socket] Emitting tanque_pulmao:updated → ${data.length} entries`);
  io.emit('tanque_pulmao:updated', data);
}

export function emitProcessoLogUpdate(io: Server) {
  const data = queryAll('SELECT * FROM processo_log ORDER BY timestamp DESC').map(rowToProcessoLog);
  console.log(`[Socket] Emitting processo_log:updated → ${data.length} entries`);
  io.emit('processo_log:updated', data);
}

// ─── Production batch emitters ─────────────────────────────────────────────────

export function emitProducaoUpdate(io: Server) {
  const batches = queryAll('SELECT * FROM reactor_batches ORDER BY created_at DESC').map(rowToReactorBatch);
  const cycles = queryAll('SELECT * FROM acidification_cycles ORDER BY cycle_number ASC').map(rowToAcidificationCycle);
  const restBatches = queryAll('SELECT * FROM rest_tank_batches ORDER BY started_at DESC').map(rowToRestTankBatch);
  const reanalyses = queryAll('SELECT * FROM reactor_reanalysis_requests ORDER BY requested_at DESC').map(rowToReanalysisRequest);
  const tankEntries = queryAll("SELECT * FROM tank_pulmao_entries WHERE status = 'confirmada' ORDER BY created_at ASC").map(rowToTankPulmaoEntry);
  const tankMovements = queryAll('SELECT * FROM tank_pulmao_movements ORDER BY created_at DESC').map(rowToTankPulmaoMovement);

  console.log(`[Socket] Emitting producao:updated → ${batches.length} batches, ${cycles.length} cycles, ${restBatches.length} rest batches`);
  io.emit('producao:updated', { batches, cycles, restBatches, reanalyses, tankEntries, tankMovements });
}
