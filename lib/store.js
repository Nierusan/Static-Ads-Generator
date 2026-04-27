const { randomUUID } = require('node:crypto');

function now() {
  return new Date().toISOString();
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.map(String).filter(Boolean);
  if (typeof tags === 'string') return tags.split(',').map((tag) => tag.trim()).filter(Boolean);
  return [];
}

function kitDefaults(client) {
  return {
    id: randomUUID(),
    client_id: client.id,
    brand_name: client.name,
    description: '',
    typography: '',
    primary_color: '#111827',
    secondary_color: '#f8fafc',
    accent_color: '#f97316',
    logo_light_path: null,
    logo_dark_path: null,
    created_at: now(),
    updated_at: now()
  };
}

class MemoryStore {
  constructor() {
    this.kind = 'memory';
    this.clients = new Map();
    this.brandKits = new Map();
    this.templates = new Map();
    this.assets = new Map();
    this.generations = new Map();
    this.brandIntelligence = new Map();
  }

  async ensureDefaultClient() {
    const defaultClient = [...this.clients.values()].find((client) => client.is_default);
    if (defaultClient) return defaultClient;
    const first = [...this.clients.values()][0];
    if (first) {
      first.is_default = true;
      first.updated_at = now();
      return first;
    }
    const client = {
      id: randomUUID(),
      name: 'Default Client',
      is_default: true,
      created_at: now(),
      updated_at: now()
    };
    this.clients.set(client.id, client);
    this.brandKits.set(client.id, kitDefaults(client));
    return client;
  }

  async listClients() {
    await this.ensureDefaultClient();
    return [...this.clients.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async getClient(id) {
    if (!id) return this.ensureDefaultClient();
    return this.clients.get(id) || null;
  }

  async createClient(name) {
    const clients = await this.listClients();
    if (clients.some((client) => client.name.toLowerCase() === name.toLowerCase())) {
      const error = new Error('A client with this name already exists.');
      error.status = 409;
      throw error;
    }
    const client = {
      id: randomUUID(),
      name,
      is_default: clients.length === 0,
      created_at: now(),
      updated_at: now()
    };
    this.clients.set(client.id, client);
    this.brandKits.set(client.id, kitDefaults(client));
    return client;
  }

  async renameClient(id, name) {
    const client = await this.getClient(id);
    if (!client) return null;
    client.name = name;
    client.updated_at = now();
    const kit = this.brandKits.get(id);
    if (kit && kit.brand_name === 'Default Client') kit.brand_name = name;
    return client;
  }

  async deleteClient(id) {
    const client = await this.getClient(id);
    if (!client) return { status: 'missing' };
    const clients = await this.listClients();
    if (clients.length <= 1) return { status: 'last-client' };
    this.clients.delete(id);
    this.brandKits.delete(id);
    for (const [key, item] of this.templates) if (item.client_id === id) this.templates.delete(key);
    for (const [key, item] of this.assets) if (item.client_id === id) this.assets.delete(key);
    for (const [key, item] of this.generations) if (item.client_id === id) this.generations.delete(key);
    for (const [key, item] of this.brandIntelligence) if (item.client_id === id) this.brandIntelligence.delete(key);
    if (client.is_default) {
      const nextClient = [...this.clients.values()][0];
      nextClient.is_default = true;
      nextClient.updated_at = now();
    }
    return { status: 'deleted' };
  }

  async getBrandKit(clientId) {
    const client = await this.getClient(clientId);
    if (!client) return null;
    if (!this.brandKits.has(client.id)) this.brandKits.set(client.id, kitDefaults(client));
    return this.brandKits.get(client.id);
  }

  async upsertBrandKit(clientId, input) {
    const client = await this.getClient(clientId);
    if (!client) return null;
    const current = await this.getBrandKit(client.id);
    const nextKit = {
      ...current,
      brand_name: input.brand_name || current.brand_name || client.name,
      description: input.description ?? current.description,
      typography: input.typography ?? current.typography,
      primary_color: input.primary_color || current.primary_color,
      secondary_color: input.secondary_color || current.secondary_color,
      accent_color: input.accent_color || current.accent_color,
      logo_light_path: input.logo_light_path ?? current.logo_light_path,
      logo_dark_path: input.logo_dark_path ?? current.logo_dark_path,
      updated_at: now()
    };
    this.brandKits.set(client.id, nextKit);
    return nextKit;
  }

  async listTemplates(clientId, filters = {}) {
    return [...this.templates.values()]
      .filter((item) => item.client_id === clientId)
      .filter((item) => !filters.category || item.category === filters.category)
      .filter((item) => !filters.q || JSON.stringify(item).toLowerCase().includes(filters.q.toLowerCase()))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async createTemplate(clientId, input) {
    const item = {
      id: randomUUID(),
      client_id: clientId,
      title: input.title || input.original_name || 'Untitled template',
      category: input.category || 'Uncategorized',
      tags: normalizeTags(input.tags),
      favorite: Boolean(input.favorite),
      source_type: input.source_type || 'upload',
      image_path: input.image_path || input.path || null,
      source_generation_id: input.source_generation_id || null,
      metadata: input.metadata || {},
      created_at: now(),
      updated_at: now()
    };
    this.templates.set(item.id, item);
    return item;
  }

  async updateTemplate(clientId, id, input) {
    const item = this.templates.get(id);
    if (!item || item.client_id !== clientId) return null;
    Object.assign(item, {
      title: input.title ?? item.title,
      category: input.category ?? item.category,
      tags: input.tags === undefined ? item.tags : normalizeTags(input.tags),
      favorite: input.favorite === undefined ? item.favorite : Boolean(input.favorite),
      metadata: input.metadata ?? item.metadata,
      updated_at: now()
    });
    return item;
  }

  async deleteTemplate(clientId, id) {
    const item = this.templates.get(id);
    if (!item || item.client_id !== clientId) return false;
    this.templates.delete(id);
    return true;
  }

  async createAsset(clientId, input) {
    const item = {
      id: randomUUID(),
      client_id: clientId,
      filename: input.filename,
      original_name: input.original_name,
      file_type: input.file_type,
      size: Number(input.size || 0),
      category: input.category || 'Other',
      path: input.path,
      metadata: input.metadata || {},
      created_at: now(),
      updated_at: now()
    };
    this.assets.set(item.id, item);
    return item;
  }

  async listAssets(clientId, filters = {}) {
    return [...this.assets.values()]
      .filter((item) => item.client_id === clientId)
      .filter((item) => !filters.category || item.category === filters.category)
      .filter((item) => !filters.q || JSON.stringify(item).toLowerCase().includes(filters.q.toLowerCase()))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async getAsset(clientId, id) {
    const item = this.assets.get(id);
    return item && item.client_id === clientId ? item : null;
  }

  async updateAsset(clientId, id, input) {
    const item = await this.getAsset(clientId, id);
    if (!item) return null;
    item.category = input.category || item.category || 'Other';
    item.metadata = input.metadata ?? item.metadata;
    item.updated_at = now();
    return item;
  }

  async deleteAsset(clientId, id) {
    const item = await this.getAsset(clientId, id);
    if (!item) return null;
    this.assets.delete(id);
    return item;
  }

  async createGeneration(clientId, input) {
    const item = {
      id: randomUUID(),
      client_id: clientId,
      prompt: input.prompt,
      reference_image: input.reference_image || null,
      product_image: input.product_image || null,
      size: input.size || '1024x1024',
      aspect_ratio: input.aspect_ratio || '1:1',
      use_brand_kit: input.use_brand_kit !== false,
      selected_assets: input.selected_assets || [],
      images: input.images || [],
      status: input.status || 'pending',
      concept: input.concept || null,
      avatar: input.avatar || null,
      parent_generation_id: input.parent_generation_id || null,
      metadata: input.metadata || {},
      error: input.error || null,
      created_at: now(),
      updated_at: now()
    };
    this.generations.set(item.id, item);
    return item;
  }

  async getGeneration(clientId, id) {
    const item = this.generations.get(id);
    return item && item.client_id === clientId ? item : null;
  }

  async listGenerations(clientId) {
    return [...this.generations.values()]
      .filter((item) => item.client_id === clientId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async listBrandIntelligence(clientId) {
    return [...this.brandIntelligence.values()]
      .filter((item) => item.client_id === clientId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  async createBrandIntelligence(clientId, input) {
    const item = {
      id: randomUUID(),
      client_id: clientId,
      persona: input.persona || 'Audience segment',
      pain_point: input.pain_point || '',
      angle: input.angle || '',
      visual_direction: input.visual_direction || '',
      emotion: input.emotion || '',
      copy_hook: input.copy_hook || '',
      source: input.source || 'manual',
      source_metadata: input.source_metadata || {},
      created_at: now(),
      updated_at: now()
    };
    this.brandIntelligence.set(item.id, item);
    return item;
  }

  async updateBrandIntelligence(clientId, id, input) {
    const item = this.brandIntelligence.get(id);
    if (!item || item.client_id !== clientId) return null;
    Object.assign(item, {
      persona: input.persona ?? item.persona,
      pain_point: input.pain_point ?? item.pain_point,
      angle: input.angle ?? item.angle,
      visual_direction: input.visual_direction ?? item.visual_direction,
      emotion: input.emotion ?? item.emotion,
      copy_hook: input.copy_hook ?? item.copy_hook,
      source: input.source ?? item.source,
      source_metadata: input.source_metadata ?? item.source_metadata,
      updated_at: now()
    });
    return item;
  }

  async deleteBrandIntelligence(clientId, id) {
    const item = this.brandIntelligence.get(id);
    if (!item || item.client_id !== clientId) return false;
    this.brandIntelligence.delete(id);
    return true;
  }
}

class PgStore {
  constructor(pool) {
    this.kind = 'postgres';
    this.pool = pool;
  }

  async one(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result.rows[0] || null;
  }

  async many(sql, params = []) {
    const result = await this.pool.query(sql, params);
    return result.rows;
  }

  async ensureDefaultClient() {
    let client = await this.one('SELECT * FROM clients WHERE is_default = TRUE LIMIT 1');
    if (client) return client;
    client = await this.one('SELECT * FROM clients ORDER BY created_at ASC LIMIT 1');
    if (client) {
      return this.one('UPDATE clients SET is_default = TRUE, updated_at = NOW() WHERE id = $1 RETURNING *', [client.id]);
    }
    return this.createClient('Default Client', true);
  }

  async listClients() {
    await this.ensureDefaultClient();
    return this.many('SELECT * FROM clients ORDER BY created_at ASC');
  }

  async getClient(id) {
    if (!id) return this.ensureDefaultClient();
    return this.one('SELECT * FROM clients WHERE id = $1', [id]);
  }

  async createClient(name, isDefault = false) {
    const id = randomUUID();
    const client = await this.one(
      'INSERT INTO clients (id, name, is_default) VALUES ($1, $2, $3) RETURNING *',
      [id, name, isDefault]
    );
    await this.upsertBrandKit(id, { brand_name: name });
    return client;
  }

  async renameClient(id, name) {
    return this.one('UPDATE clients SET name = $2, updated_at = NOW() WHERE id = $1 RETURNING *', [id, name]);
  }

  async deleteClient(id) {
    const client = await this.getClient(id);
    if (!client) return { status: 'missing' };
    const count = await this.one('SELECT COUNT(*)::int AS count FROM clients');
    if (count.count <= 1) return { status: 'last-client' };
    await this.pool.query('DELETE FROM clients WHERE id = $1', [id]);
    if (client.is_default) await this.ensureDefaultClient();
    return { status: 'deleted' };
  }

  async getBrandKit(clientId) {
    let kit = await this.one('SELECT * FROM brand_kits WHERE client_id = $1', [clientId]);
    if (!kit) kit = await this.upsertBrandKit(clientId, {});
    return kit;
  }

  async upsertBrandKit(clientId, input) {
    const client = await this.getClient(clientId);
    if (!client) return null;
    return this.one(
      `INSERT INTO brand_kits (
        id, client_id, brand_name, description, typography, primary_color,
        secondary_color, accent_color, logo_light_path, logo_dark_path
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (client_id) DO UPDATE SET
        brand_name = COALESCE(EXCLUDED.brand_name, brand_kits.brand_name),
        description = COALESCE(EXCLUDED.description, brand_kits.description),
        typography = COALESCE(EXCLUDED.typography, brand_kits.typography),
        primary_color = COALESCE(EXCLUDED.primary_color, brand_kits.primary_color),
        secondary_color = COALESCE(EXCLUDED.secondary_color, brand_kits.secondary_color),
        accent_color = COALESCE(EXCLUDED.accent_color, brand_kits.accent_color),
        logo_light_path = COALESCE(EXCLUDED.logo_light_path, brand_kits.logo_light_path),
        logo_dark_path = COALESCE(EXCLUDED.logo_dark_path, brand_kits.logo_dark_path),
        updated_at = NOW()
      RETURNING *`,
      [
        randomUUID(),
        clientId,
        input.brand_name || client.name,
        input.description ?? '',
        input.typography ?? '',
        input.primary_color || '#111827',
        input.secondary_color || '#f8fafc',
        input.accent_color || '#f97316',
        input.logo_light_path || null,
        input.logo_dark_path || null
      ]
    );
  }

  async listTemplates(clientId, filters = {}) {
    const params = [clientId];
    let sql = 'SELECT * FROM templates WHERE client_id = $1';
    if (filters.category) {
      params.push(filters.category);
      sql += ` AND category = $${params.length}`;
    }
    if (filters.q) {
      params.push(`%${filters.q}%`);
      sql += ` AND (title ILIKE $${params.length} OR category ILIKE $${params.length})`;
    }
    return this.many(`${sql} ORDER BY created_at DESC`, params);
  }

  async createTemplate(clientId, input) {
    return this.one(
      `INSERT INTO templates (id, client_id, title, category, tags, favorite, source_type, image_path, source_generation_id, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        randomUUID(),
        clientId,
        input.title || input.original_name || 'Untitled template',
        input.category || 'Uncategorized',
        JSON.stringify(normalizeTags(input.tags)),
        Boolean(input.favorite),
        input.source_type || 'upload',
        input.image_path || input.path || null,
        input.source_generation_id || null,
        JSON.stringify(input.metadata || {})
      ]
    );
  }

  async updateTemplate(clientId, id, input) {
    return this.one(
      `UPDATE templates SET title = COALESCE($3, title), category = COALESCE($4, category),
        tags = COALESCE($5, tags), favorite = COALESCE($6, favorite), metadata = COALESCE($7, metadata),
        updated_at = NOW()
       WHERE client_id = $1 AND id = $2 RETURNING *`,
      [
        clientId,
        id,
        input.title ?? null,
        input.category ?? null,
        input.tags === undefined ? null : JSON.stringify(normalizeTags(input.tags)),
        input.favorite === undefined ? null : Boolean(input.favorite),
        input.metadata === undefined ? null : JSON.stringify(input.metadata)
      ]
    );
  }

  async deleteTemplate(clientId, id) {
    const result = await this.pool.query('DELETE FROM templates WHERE client_id = $1 AND id = $2', [clientId, id]);
    return result.rowCount > 0;
  }

  async createAsset(clientId, input) {
    return this.one(
      `INSERT INTO assets (id, client_id, filename, original_name, file_type, size, category, path, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        randomUUID(),
        clientId,
        input.filename,
        input.original_name,
        input.file_type,
        Number(input.size || 0),
        input.category || 'Other',
        input.path,
        JSON.stringify(input.metadata || {})
      ]
    );
  }

  async listAssets(clientId, filters = {}) {
    const params = [clientId];
    let sql = 'SELECT * FROM assets WHERE client_id = $1';
    if (filters.category) {
      params.push(filters.category);
      sql += ` AND category = $${params.length}`;
    }
    if (filters.q) {
      params.push(`%${filters.q}%`);
      sql += ` AND (original_name ILIKE $${params.length} OR category ILIKE $${params.length})`;
    }
    return this.many(`${sql} ORDER BY created_at DESC`, params);
  }

  async getAsset(clientId, id) {
    return this.one('SELECT * FROM assets WHERE client_id = $1 AND id = $2', [clientId, id]);
  }

  async updateAsset(clientId, id, input) {
    return this.one(
      `UPDATE assets SET category = COALESCE($3, category), metadata = COALESCE($4, metadata), updated_at = NOW()
       WHERE client_id = $1 AND id = $2 RETURNING *`,
      [clientId, id, input.category || null, input.metadata === undefined ? null : JSON.stringify(input.metadata)]
    );
  }

  async deleteAsset(clientId, id) {
    const item = await this.getAsset(clientId, id);
    if (!item) return null;
    await this.pool.query('DELETE FROM assets WHERE client_id = $1 AND id = $2', [clientId, id]);
    return item;
  }

  async createGeneration(clientId, input) {
    return this.one(
      `INSERT INTO generations (
        id, client_id, prompt, reference_image, product_image, size, aspect_ratio, use_brand_kit,
        selected_assets, images, status, concept, avatar, parent_generation_id, metadata, error
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [
        randomUUID(),
        clientId,
        input.prompt,
        input.reference_image || null,
        input.product_image || null,
        input.size || '1024x1024',
        input.aspect_ratio || '1:1',
        input.use_brand_kit !== false,
        JSON.stringify(input.selected_assets || []),
        JSON.stringify(input.images || []),
        input.status || 'pending',
        input.concept || null,
        input.avatar || null,
        input.parent_generation_id || null,
        JSON.stringify(input.metadata || {}),
        input.error || null
      ]
    );
  }

  async getGeneration(clientId, id) {
    return this.one('SELECT * FROM generations WHERE client_id = $1 AND id = $2', [clientId, id]);
  }

  async listGenerations(clientId) {
    return this.many('SELECT * FROM generations WHERE client_id = $1 ORDER BY created_at DESC', [clientId]);
  }

  async listBrandIntelligence(clientId) {
    return this.many('SELECT * FROM brand_intelligence WHERE client_id = $1 ORDER BY created_at DESC', [clientId]);
  }

  async createBrandIntelligence(clientId, input) {
    return this.one(
      `INSERT INTO brand_intelligence (
        id, client_id, persona, pain_point, angle, visual_direction, emotion, copy_hook, source, source_metadata
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        randomUUID(),
        clientId,
        input.persona || 'Audience segment',
        input.pain_point || '',
        input.angle || '',
        input.visual_direction || '',
        input.emotion || '',
        input.copy_hook || '',
        input.source || 'manual',
        JSON.stringify(input.source_metadata || {})
      ]
    );
  }

  async updateBrandIntelligence(clientId, id, input) {
    return this.one(
      `UPDATE brand_intelligence SET persona = COALESCE($3, persona), pain_point = COALESCE($4, pain_point),
        angle = COALESCE($5, angle), visual_direction = COALESCE($6, visual_direction), emotion = COALESCE($7, emotion),
        copy_hook = COALESCE($8, copy_hook), source = COALESCE($9, source), source_metadata = COALESCE($10, source_metadata),
        updated_at = NOW()
       WHERE client_id = $1 AND id = $2 RETURNING *`,
      [
        clientId,
        id,
        input.persona ?? null,
        input.pain_point ?? null,
        input.angle ?? null,
        input.visual_direction ?? null,
        input.emotion ?? null,
        input.copy_hook ?? null,
        input.source ?? null,
        input.source_metadata === undefined ? null : JSON.stringify(input.source_metadata)
      ]
    );
  }

  async deleteBrandIntelligence(clientId, id) {
    const result = await this.pool.query('DELETE FROM brand_intelligence WHERE client_id = $1 AND id = $2', [clientId, id]);
    return result.rowCount > 0;
  }
}

module.exports = { MemoryStore, PgStore, normalizeTags };
