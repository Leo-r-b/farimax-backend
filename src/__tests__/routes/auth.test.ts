import { describe, test, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { setupTestApp, teardownTestApp, type AppInstance } from '../helpers/setup.js';
import { queryOne } from '../../db/index.js';

let app: AppInstance;

beforeEach(async () => {
  app = await setupTestApp();
});

afterEach(async () => {
  await teardownTestApp();
});

describe('POST /api/auth/login', () => {
  test('retorna token para credenciais válidas (portaria)', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: '1234' });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
    expect(typeof res.body.token).toBe('string');
    expect(res.body.sectorId).toBe('portaria');
    expect(res.body.label).toBe('Portaria');
  });

  test('retorna token para admin (gerência)', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'admin', password: 'Farimax@2024' });

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('token');
    expect(res.body.sectorId).toBe('gerencia');
    expect(res.body.isAdmin).toBe(true);
    expect(res.body.mustChangePassword).toBe(true);
  });

  test('retorna 401 para senha inválida', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: 'wrongpassword' });

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
  });

  test('retorna 401 para usuário inexistente', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'nonexistent', password: '1234' });

    expect(res.status).toBe(401);
  });

  test('retorna 400 para username vazio', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: '', password: '1234' });

    expect(res.status).toBe(400);
  });

  test('retorna 400 para password vazio', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: '' });

    expect(res.status).toBe(400);
  });

  test('case-insensitive username', async () => {
    const res = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'PORTARIA', password: '1234' });

    expect(res.status).toBe(200);
    expect(res.body.sectorId).toBe('portaria');
  });
});

describe('GET /api/auth/me', () => {
  test('retorna dados do usuário autenticado', async () => {
    const loginRes = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: '1234' });

    const token = loginRes.body.token;

    const res = await request(app.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('username', 'portaria');
    expect(res.body).toHaveProperty('sectorId', 'portaria');
  });

  test('retorna 401 sem token', async () => {
    const res = await request(app.app)
      .get('/api/auth/me');

    expect(res.status).toBe(401);
  });

  test('retorna 401 com token inválido', async () => {
    const res = await request(app.app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer invalid-token');

    expect(res.status).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  test('invalida sessão após logout', async () => {
    const loginRes = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: '1234' });

    const token = loginRes.body.token;

    const logoutRes = await request(app.app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${token}`);

    expect(logoutRes.status).toBe(200);

    // Token should be invalid after logout
    const meRes = await request(app.app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(meRes.status).toBe(401);
  });
});

describe('POST /api/auth/change-password', () => {
  test('altera senha com sucesso', async () => {
    const loginRes = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: '1234' });

    const token = loginRes.body.token;

    const res = await request(app.app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: '1234', newPassword: 'newpassword123' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Login with new password should work
    const newLoginRes = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: 'newpassword123' });

    expect(newLoginRes.status).toBe(200);
  });

  test('rejeita senha curta', async () => {
    const loginRes = await request(app.app)
      .post('/api/auth/login')
      .send({ username: 'portaria', password: '1234' });

    const token = loginRes.body.token;

    const res = await request(app.app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: '1234', newPassword: 'short' });

    expect(res.status).toBe(400);
  });
});