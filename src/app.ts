import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { initDb, closeDb } from './db/index.js';
import { seed } from './db/seed.js';
import { setupSocket } from './socket.js';
import { authMiddleware } from './middleware/auth.js';
import lotesRouter from './routes/lotes.js';
import reatoresRouter from './routes/reatores.js';
import analisesRouter from './routes/analises.js';
import laudosRouter from './routes/laudos.js';
import laudosPdfRouter from './routes/laudosPdf.js';
import tanquePulmaoRouter from './routes/tanquePulmao.js';
import processoLogRouter from './routes/processoLog.js';
import authRouter from './routes/auth.js';
import adminRouter from './routes/admin.js';
import notificationsRouter from './routes/notifications.js';
import chatRouter from './routes/chat.js';
import usersRouter from './routes/users.js';
import producaoRouter from './routes/producao.js';
import laboratorioRouter from './routes/laboratorio.js';
import acidCyclesRouter from './routes/acidCycles.js';
import descansoRouter from './routes/descanso.js';

export interface CreateAppOptions {
  dbPath?: string;
  clientOrigin?: string;
  port?: number;
  host?: string;
}

export interface AppInstance {
  app: express.Application;
  httpServer: import('http').Server;
  io: Server;
  close: () => void;
}

const devOriginPattern = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?$/;

function isAllowedOrigin(origin: string | undefined, configuredOrigins: string[], isProduction: boolean): boolean {
  if (!origin) return true;
  if (configuredOrigins.includes(origin)) return true;
  if (!isProduction && devOriginPattern.test(origin)) return true;
  return false;
}

export async function createApp(options: CreateAppOptions = {}): Promise<AppInstance> {
  const dbPath = options.dbPath;
  const clientOrigin = options.clientOrigin || process.env.CLIENT_ORIGIN || '';

  await initDb(dbPath);
  seed();

  const app = express();
  app.disable('x-powered-by');

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: (origin, callback) => callback(null, isAllowedOrigin(origin, clientOrigin.split(',').map(s => s.trim()).filter(Boolean), process.env.NODE_ENV === 'production')),
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      credentials: true,
    },
  });

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(cors({
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin, clientOrigin.split(',').map(s => s.trim()).filter(Boolean), process.env.NODE_ENV === 'production')),
    credentials: true,
  }));
  app.use(express.json({ limit: process.env.JSON_LIMIT || '15mb' }));

  app.set('io', io);

  // Login rate limiting
  const loginAttempts = new Map<string, { count: number; resetAt: number }>();
  function loginRateLimit(req: Request, res: Response, next: NextFunction) {
    if (req.method !== 'POST') return next();
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const current = loginAttempts.get(key);
    if (!current || current.resetAt <= now) {
      loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return next();
    }
    if (current.count >= 20) {
      return res.status(429).json({ error: 'Muitas tentativas de login. Aguarde alguns minutos.' });
    }
    current.count += 1;
    return next();
  }

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth/login', loginRateLimit);
  app.use(authMiddleware);

  app.use('/api/auth', authRouter);
  app.use('/api/lotes', lotesRouter);
  app.use('/api/reatores', reatoresRouter);
  app.use('/api/analises', analisesRouter);
  app.use('/api/laudos', laudosPdfRouter);
  app.use('/api/laudos', laudosRouter);
  app.use('/api/tanque-pulmao', tanquePulmaoRouter);
  app.use('/api/processo-log', processoLogRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/admin/users', usersRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/chat', chatRouter);
  app.use('/api/producao', producaoRouter);
  app.use('/api/laboratorio', laboratorioRouter);
  app.use('/api/ciclos', acidCyclesRouter);
  app.use('/api/descanso', descansoRouter);

  setupSocket(io);

  const close = () => {
    closeDb();
    io.close();
    httpServer.close();
  };

  return { app, httpServer, io, close };
}