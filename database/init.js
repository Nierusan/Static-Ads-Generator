const { randomUUID } = require('node:crypto');

const TABLES = [
  `CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS clients_lower_name_idx ON clients (LOWER(name))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS clients_single_default_idx ON clients ((is_default)) WHERE is_default = TRUE`,
  `CREATE TABLE IF NOT EXISTS brand_kits (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL UNIQUE REFERENCES clients(id) ON DELETE CASCADE,
    brand_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    typography TEXT NOT NULL DEFAULT '',
    primary_color TEXT NOT NULL DEFAULT '#111827',
    secondary_color TEXT NOT NULL DEFAULT '#f8fafc',
    accent_color TEXT NOT NULL DEFAULT '#f97316',
    logo_light_path TEXT,
    logo_dark_path TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS templates (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Uncategorized',
    tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    favorite BOOLEAN NOT NULL DEFAULT FALSE,
    source_type TEXT NOT NULL DEFAULT 'upload',
    image_path TEXT,
    source_generation_id TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    file_type TEXT NOT NULL,
    size BIGINT NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'Other',
    path TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS generations (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    prompt TEXT NOT NULL,
    reference_image TEXT,
    product_image TEXT,
    size TEXT NOT NULL DEFAULT '1024x1024',
    aspect_ratio TEXT NOT NULL DEFAULT '1:1',
    use_brand_kit BOOLEAN NOT NULL DEFAULT TRUE,
    selected_assets JSONB NOT NULL DEFAULT '[]'::jsonb,
    images JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending',
    concept TEXT,
    avatar TEXT,
    parent_generation_id TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS campaign_tags (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#0f172a',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS campaign_tags_client_name_idx ON campaign_tags (client_id, LOWER(name))`,
  `CREATE TABLE IF NOT EXISTS brand_intelligence (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    persona TEXT NOT NULL,
    pain_point TEXT NOT NULL DEFAULT '',
    angle TEXT NOT NULL DEFAULT '',
    visual_direction TEXT NOT NULL DEFAULT '',
    emotion TEXT NOT NULL DEFAULT '',
    copy_hook TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    source_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS uploaded_files (
    key TEXT PRIMARY KEY,
    file_type TEXT NOT NULL,
    size BIGINT NOT NULL DEFAULT 0,
    bytes BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`
];

const MIGRATIONS = [
  `ALTER TABLE brand_kits ADD COLUMN IF NOT EXISTS typography TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE brand_kits ADD COLUMN IF NOT EXISTS logo_light_path TEXT`,
  `ALTER TABLE brand_kits ADD COLUMN IF NOT EXISTS logo_dark_path TEXT`,
  `ALTER TABLE templates ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE templates ADD COLUMN IF NOT EXISTS favorite BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE templates ADD COLUMN IF NOT EXISTS source_generation_id TEXT`,
  `ALTER TABLE assets ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Other'`,
  `ALTER TABLE assets ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE generations ADD COLUMN IF NOT EXISTS selected_assets JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE generations ADD COLUMN IF NOT EXISTS concept TEXT`,
  `ALTER TABLE generations ADD COLUMN IF NOT EXISTS avatar TEXT`,
  `ALTER TABLE generations ADD COLUMN IF NOT EXISTS parent_generation_id TEXT`,
  `ALTER TABLE generations ADD COLUMN IF NOT EXISTS error TEXT`,
  `ALTER TABLE brand_intelligence ADD COLUMN IF NOT EXISTS source_metadata JSONB NOT NULL DEFAULT '{}'::jsonb`
];

const INDEXES = [
  `CREATE INDEX IF NOT EXISTS brand_kits_client_idx ON brand_kits(client_id)`,
  `CREATE INDEX IF NOT EXISTS templates_client_idx ON templates(client_id)`,
  `CREATE INDEX IF NOT EXISTS templates_client_category_idx ON templates(client_id, category)`,
  `CREATE INDEX IF NOT EXISTS assets_client_idx ON assets(client_id)`,
  `CREATE INDEX IF NOT EXISTS assets_client_category_idx ON assets(client_id, category)`,
  `CREATE INDEX IF NOT EXISTS generations_client_created_idx ON generations(client_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS brand_intelligence_client_idx ON brand_intelligence(client_id)`
];

async function initDatabase(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const statement of TABLES) await client.query(statement);
    for (const statement of MIGRATIONS) await client.query(statement);
    for (const statement of INDEXES) await client.query(statement);
    const existing = await client.query('SELECT id FROM clients LIMIT 1');
    if (existing.rowCount === 0) {
      const id = randomUUID();
      await client.query(
        'INSERT INTO clients (id, name, is_default) VALUES ($1, $2, TRUE)',
        [id, 'Default Client']
      );
      await client.query(
        `INSERT INTO brand_kits (id, client_id, brand_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (client_id) DO NOTHING`,
        [randomUUID(), id, 'Default Client']
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { initDatabase };
