import type { Server } from 'socket.io';
import { insertNotification } from '../db/index.js';
import type { NotificationEvent } from '../socket.js';

/**
 * Centralized notification service.
 * Persists to DB and emits via Socket.IO with proper sector routing.
 */
export function sendNotification(io: Server, event: NotificationEvent) {
  // 1. Persist to database
  try {
    insertNotification({
      id: event.id,
      type: event.type,
      sector: event.sector,
      title: event.title,
      message: event.message,
      lotId: event.lotId,
      changedBy: event.changedBy,
    });
  } catch (err) {
    console.error('[Notifications] Failed to persist notification:', err);
  }

  // 2. Emit via Socket.IO with sector-based routing
  console.log(`[Notifications] Sending → type=${event.type} sector=${event.sector} title="${event.title}" lotId=${event.lotId || 'N/A'} changedBy=${event.changedBy || 'N/A'}`);

  // Always emit to tower (gerencia/control-tower)
  io.to('tower').emit('notification', event);

  // Route to relevant sector rooms based on event type
  switch (event.type) {
    case 'truck_arrived':
      io.to('sector:portaria').emit('notification', event);
      io.to('sector:balanca').emit('notification', event);
      break;

    case 'truck_called':
      io.to('sector:portaria').emit('notification', event);
      io.to('sector:balanca').emit('notification', event);
      break;

    case 'analysis_ready':
      io.to('sector:comercial').emit('notification', event);
      io.to('sector:laboratorio').emit('notification', event);
      break;

    case 'status_changed':
      // Notify the origin and destination sectors based on the new status
      routeStatusChanged(io, event);
      break;

    case 'weight_complete':
      io.to('sector:balanca').emit('notification', event);
      io.to('sector:portaria').emit('notification', event);
      break;

    case 'ticket_generated':
      io.to('sector:laboratorio').emit('notification', event);
      io.to('sector:comercial').emit('notification', event);
      break;

    case 'return_to_scale':
      io.to('sector:balanca').emit('notification', event);
      io.to('sector:pesagem_final').emit('notification', event);
      break;

    case 'timer_expired':
      io.to('sector:producao').emit('notification', event);
      break;

    case 'temp_in_range':
      io.to('sector:producao').emit('notification', event);
      break;

    case 'ph_alert':
      io.to('sector:producao').emit('notification', event);
      io.to('sector:laboratorio').emit('notification', event);
      break;
  }

  // Broadcast for any global listener
  io.emit('notification:broadcast', event);
}

function routeStatusChanged(io: Server, event: NotificationEvent) {
  // Determine relevant sectors based on the message context
  // The event.sector already indicates the originating sector
  // We also route to the destination based on common transitions
  const targetSectors = new Set<string>();

  // Always notify the originating sector
  targetSectors.add(`sector:${event.sector}`);

  // Route based on content patterns in the message
  // Status transitions: portaria → balanca → laboratorio → comercial → producao → ...
  const statusRoutes: Record<string, string[]> = {
    'balanca': ['sector:portaria', 'sector:balanca'],
    'laboratorio': ['sector:balanca', 'sector:laboratorio'],
    'comercial': ['sector:laboratorio', 'sector:comercial'],
    'producao': ['sector:comercial', 'sector:producao'],
    'pesagem_final': ['sector:producao', 'sector:pesagem_final'],
    'descanso': ['sector:producao', 'sector:descanso'],
    'tridecanter': ['sector:producao', 'sector:tridecanter'],
    'estoque': ['sector:tridecanter', 'sector:estoque'],
    'concluido': ['sector:estoque'],
    'reprovado': ['sector:comercial'],
    'portaria': ['sector:portaria'],
  };

  // Add the sectors for the event's own sector
  const routes = statusRoutes[event.sector] || [`sector:${event.sector}`];
  for (const r of routes) {
    targetSectors.add(r);
  }

  // Also check message for destination status keywords
  if (event.message) {
    for (const [status, sectors] of Object.entries(statusRoutes)) {
      if (event.message.includes(status)) {
        for (const s of sectors) targetSectors.add(s);
      }
    }
  }

  for (const room of targetSectors) {
    io.to(room).emit('notification', event);
  }
}