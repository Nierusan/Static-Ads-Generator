const assert = require('node:assert/strict');
const test = require('node:test');
const { Readable, Writable } = require('node:stream');
const { createApp } = require('../server');
const { MemoryStore } = require('../lib/store');

function inject(app, method, url, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = new Readable({ read() {} });
    req.url = url;
    req.method = method;
    req.headers = {
      host: 'static-ads-generator.test',
      ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
      ...extraHeaders
    };
    req.connection = {};
    if (payload) req.push(payload);
    req.push(null);

    const chunks = [];
    const headers = {};
    const res = new Writable({
      write(chunk, encoding, callback) {
        chunks.push(Buffer.from(chunk));
        callback();
      }
    });
    res.statusCode = 200;
    res.setHeader = (key, value) => { headers[key.toLowerCase()] = value; };
    res.getHeader = (key) => headers[key.toLowerCase()];
    res.getHeaders = () => headers;
    res.removeHeader = (key) => { delete headers[key.toLowerCase()]; };
    res.writeHead = (status, values) => {
      res.statusCode = status;
      Object.entries(values || {}).forEach(([key, value]) => res.setHeader(key, value));
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString('utf8');
      const parsed = text ? JSON.parse(text) : {};
      resolve({ status: res.statusCode, body: parsed, headers });
    };
    app.handle(req, res, reject);
  });
}

async function expectJson(app, method, url, status, body, headers) {
  const res = await inject(app, method, url, body, headers);
  assert.equal(res.status, status, `${method} ${url} expected ${status}, got ${res.status}`);
  return res;
}

function boot() {
  const store = new MemoryStore();
  const app = createApp({
    store,
    env: {
      NODE_ENV: 'test',
      FAL_KEY: '',
      GEMINI_API_KEY: ''
    }
  });
  return { app, store };
}

test('health exposes status and dependency readiness', async () => {
  const { app } = boot();

  const res = await expectJson(app, 'GET', '/api/health', 200);

  assert.equal(res.body.ok, true);
  assert.equal(res.body.service, 'static-ads-generator');
  assert.equal(res.body.dependencies.database, 'memory');
});

test('first client-scoped read creates and returns the default workspace', async () => {
  const { app } = boot();

  const res = await expectJson(app, 'GET', '/api/brand-kit', 200);

  assert.equal(res.body.client.name, 'Default Client');
  assert.equal(res.body.brandKit.brand_name, 'Default Client');
  assert.match(res.body.client.id, /^[0-9a-f-]{36}$/);
});

test('client CRUD keeps a default client and blocks deleting the last client', async () => {
  const { app } = boot();

  const created = await expectJson(app, 'POST', '/api/clients', 201, { name: 'Acme' });

  const renamed = await expectJson(app, 'PATCH', `/api/clients/${created.body.client.id}`, 200, { name: 'Acme Labs' });

  assert.equal(renamed.body.client.name, 'Acme Labs');

  await expectJson(app, 'DELETE', `/api/clients/${created.body.client.id}`, 200);

  const clients = await expectJson(app, 'GET', '/api/clients', 200);
  assert.equal(clients.body.clients.length, 1);
  assert.equal(clients.body.activeClientId, clients.body.clients[0].id);

  await expectJson(app, 'DELETE', `/api/clients/${clients.body.activeClientId}`, 409);
});

test('brand kit upsert is scoped to the selected client', async () => {
  const { app } = boot();
  const alpha = await expectJson(app, 'POST', '/api/clients', 201, { name: 'Alpha' });
  const beta = await expectJson(app, 'POST', '/api/clients', 201, { name: 'Beta' });

  await expectJson(app, 'PUT', `/api/brand-kit?clientId=${alpha.body.client.id}`, 200, { brand_name: 'Alpha Co', primary_color: '#111111' });

  await expectJson(app, 'PUT', `/api/brand-kit?clientId=${beta.body.client.id}`, 200, { brand_name: 'Beta Co', primary_color: '#eeeeee' });

  const alphaKit = await expectJson(app, 'GET', `/api/brand-kit?clientId=${alpha.body.client.id}`, 200);
  const betaKit = await expectJson(app, 'GET', `/api/brand-kit?clientId=${beta.body.client.id}`, 200);

  assert.equal(alphaKit.body.brandKit.brand_name, 'Alpha Co');
  assert.equal(betaKit.body.brandKit.brand_name, 'Beta Co');
});

test('asset and generation lists do not leak across clients', async () => {
  const { app, store } = boot();
  const alpha = await expectJson(app, 'POST', '/api/clients', 201, { name: 'Alpha' });
  const beta = await expectJson(app, 'POST', '/api/clients', 201, { name: 'Beta' });

  await store.createAsset(alpha.body.client.id, {
    filename: 'alpha.png',
    original_name: 'alpha.png',
    file_type: 'image/png',
    size: 10,
    category: 'Product Image',
    path: '/uploads/alpha.png'
  });
  await store.createGeneration(alpha.body.client.id, {
    prompt: 'Alpha prompt',
    images: [{ url: '/uploads/alpha-output.png', status: 'success' }],
    status: 'success'
  });

  const betaAssets = await expectJson(app, 'GET', `/api/assets?clientId=${beta.body.client.id}`, 200);
  const betaHistory = await expectJson(app, 'GET', `/api/generations?clientId=${beta.body.client.id}`, 200);

  assert.equal(betaAssets.body.assets.length, 0);
  assert.equal(betaHistory.body.generations.length, 0);
});

test('basic auth protects app routes when configured but leaves health public', async () => {
  const store = new MemoryStore();
  const app = createApp({
    store,
    env: {
      NODE_ENV: 'test',
      APP_USERNAME: 'admin',
      APP_PASSWORD: 'secret'
    }
  });

  await expectJson(app, 'GET', '/api/health', 200);
  const blocked = await inject(app, 'GET', '/api/clients');
  assert.equal(blocked.status, 401);

  const authed = await inject(app, 'GET', '/api/clients', undefined, {
    authorization: `Basic ${Buffer.from('admin:secret').toString('base64')}`
  });

  assert.equal(authed.status, 200);
  assert.ok(authed.body.clients.length >= 1);
});
