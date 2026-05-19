import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { setupTestApp, teardownTestApp, type AppInstance } from '../helpers/setup.js';

let app: AppInstance;
let authToken: string;

beforeEach(async () => {
  app = await setupTestApp();
  // Login as portaria to get a token
  const loginRes = await request(app.app)
    .post('/api/auth/login')
    .send({ username: 'portaria', password: '1234' });
  authToken = loginRes.body.token;
});

afterEach(async () => {
  await teardownTestApp();
});

function authHeaders(token?: string) {
  return { Authorization: `Bearer ${token || authToken}` };
}

describe('GET /api/lotes', () => {
  test('retorna lista de lotes (seed data)', async () => {
    const res = await request(app.app)
      .get('/api/lotes')
      .set(authHeaders());

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    // Seed data has lotes
    expect(res.body.length).toBeGreaterThan(0);
  });

  test('retorna 401 sem autenticação', async () => {
    const res = await request(app.app)
      .get('/api/lotes');

    expect(res.status).toBe(401);
  });

  test('filtra lotes por data (today)', async () => {
    const res = await request(app.app)
      .get('/api/lotes?date=today')
      .set(authHeaders());

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });
});

describe('POST /api/lotes', () => {
  test('cria novo lote como portaria', async () => {
    const res = await request(app.app)
      .post('/api/lotes')
      .set(authHeaders())
      .send({
        placa: 'TEST-001',
        motorista: 'Motorista Teste',
        fornecedor: 'Fornecedor Teste',
        produto: 'Farinha Teste',
        pesoEntrada: 25000,
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('id');
    expect(res.body).toHaveProperty('nodeId');
    expect(res.body.placa).toBe('TEST-001');
    expect(res.body.status).toBe('portaria');
    expect(res.body.decisaoComercial).toBe('pendente');
  });

  test('retorna 401 sem autenticação', async () => {
    const res = await request(app.app)
      .post('/api/lotes')
      .send({
        placa: 'TEST-002',
        motorista: 'Motorista Teste',
        fornecedor: 'Fornecedor Teste',
        produto: 'Farinha Teste',
        pesoEntrada: 20000,
      });

    expect(res.status).toBe(401);
  });
});

describe('PATCH /api/lotes/:nodeId', () => {
  test('atualiza status do lote', async () => {
    // First get existing lotes
    const lotesRes = await request(app.app)
      .get('/api/lotes')
      .set(authHeaders());

    const nodeId = lotesRes.body[0].nodeId;

    const res = await request(app.app)
      .patch(`/api/lotes/${nodeId}`)
      .set(authHeaders())
      .send({ status: 'balanca', changedBy: 'portaria' });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('balanca');
  });

  test('retorna 404 para nodeId inexistente', async () => {
    const res = await request(app.app)
      .patch('/api/lotes/nonexistent-node-id')
      .set(authHeaders())
      .send({ status: 'balanca' });

    expect(res.status).toBe(404);
  });
});

describe('GET /api/health', () => {
  test('retorna status ok sem autenticação', async () => {
    const res = await request(app.app)
      .get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('status', 'ok');
    expect(res.body).toHaveProperty('timestamp');
  });
});