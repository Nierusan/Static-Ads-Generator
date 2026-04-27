const fs = require('node:fs/promises');
const path = require('node:path');
const { publicPathFor, removeFileIfSafe } = require('./files');

function safeKey(input) {
  return String(input || '')
    .replace(/\\/g, '/')
    .replace(/\.\./g, '')
    .replace(/[^a-zA-Z0-9/_.,-]/g, '-')
    .replace(/^\/+/, '');
}

class LocalStorage {
  constructor() {
    this.kind = 'local';
  }

  async persistUploadedFile(file, clientId) {
    return {
      path: publicPathFor(file.path),
      storage_key: null,
      storage_driver: this.kind
    };
  }

  async deletePublicPath(publicPath) {
    removeFileIfSafe(publicPath);
  }
}

class ReplitStorage {
  constructor() {
    this.kind = 'replit';
    this.client = null;
  }

  async getClient() {
    if (this.client) return this.client;
    const { Client } = await import('@replit/object-storage');
    this.client = new Client();
    return this.client;
  }

  async persistUploadedFile(file, clientId) {
    const client = await this.getClient();
    const key = safeKey(`uploads/${clientId}/${path.basename(file.filename)}`);
    const bytes = await fs.readFile(file.path);
    const result = await client.uploadFromBytes(key, bytes);
    if (!result.ok) {
      const error = new Error(result.error || 'App Storage upload failed.');
      error.status = 502;
      throw error;
    }
    removeFileIfSafe(publicPathFor(file.path));
    return {
      path: `/api/files/${encodeURIComponent(key)}`,
      storage_key: key,
      storage_driver: this.kind
    };
  }

  async download(key) {
    const client = await this.getClient();
    const result = await client.downloadAsBytes(safeKey(key));
    if (!result.ok) {
      const error = new Error(result.error || 'File not found.');
      error.status = 404;
      throw error;
    }
    return Buffer.from(result.value);
  }

  async deletePublicPath(publicPath) {
    const marker = '/api/files/';
    if (!publicPath?.startsWith(marker)) return;
    const client = await this.getClient();
    await client.delete(decodeURIComponent(publicPath.slice(marker.length)));
  }
}

class PgBlobStorage {
  constructor(pool) {
    this.kind = 'postgres';
    this.pool = pool;
  }

  async persistUploadedFile(file, clientId) {
    const key = safeKey(`uploads/${clientId}/${path.basename(file.filename)}`);
    const bytes = await fs.readFile(file.path);
    await this.pool.query(
      `INSERT INTO uploaded_files (key, file_type, size, bytes)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET file_type = EXCLUDED.file_type, size = EXCLUDED.size, bytes = EXCLUDED.bytes`,
      [key, file.mimetype || 'application/octet-stream', Number(file.size || bytes.length), bytes]
    );
    removeFileIfSafe(publicPathFor(file.path));
    return {
      path: `/api/files/${encodeURIComponent(key)}`,
      storage_key: key,
      storage_driver: this.kind
    };
  }

  async download(key) {
    const result = await this.pool.query('SELECT file_type, bytes FROM uploaded_files WHERE key = $1', [safeKey(key)]);
    const row = result.rows[0];
    if (!row) {
      const error = new Error('File not found.');
      error.status = 404;
      throw error;
    }
    return { buffer: row.bytes, fileType: row.file_type };
  }

  async deletePublicPath(publicPath) {
    const marker = '/api/files/';
    if (!publicPath?.startsWith(marker)) return;
    await this.pool.query('DELETE FROM uploaded_files WHERE key = $1', [decodeURIComponent(publicPath.slice(marker.length))]);
  }
}

function createFileStorage(env = process.env, store = null) {
  if (env.STORAGE_DRIVER === 'postgres' && store?.pool) return new PgBlobStorage(store.pool);
  if (env.STORAGE_DRIVER === 'replit') return new ReplitStorage();
  return new LocalStorage();
}

module.exports = { LocalStorage, PgBlobStorage, ReplitStorage, createFileStorage, safeKey };
