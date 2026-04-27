require('dotenv').config();

const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const { initDatabase } = require('./database/init');
const { MemoryStore, PgStore } = require('./lib/store');
const { basicAuth } = require('./lib/auth');
const { PUBLIC_DIR, makeUploader, ensureUploadRoot } = require('./lib/files');
const { createFileStorage } = require('./lib/storage');
const { composePrompt, brandConstraintText } = require('./lib/prompts');
const { generateContent } = require('./lib/gemini');
const { generateStaticAd } = require('./lib/fal');

function cleanName(value, fallback = 'Untitled') {
  const name = String(value || '').trim();
  return name.length ? name.slice(0, 120) : fallback;
}

function cleanHex(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

async function resolveClient(req, store) {
  const requested = req.query.clientId || req.body.clientId;
  const client = requested ? await store.getClient(requested) : await store.ensureDefaultClient();
  if (!client) {
    const error = new Error('Client not found.');
    error.status = 404;
    throw error;
  }
  return client;
}

function normalizeGenerationImages(images) {
  return (images || []).map((image, index) => ({
    url: image.url || image,
    status: image.status || 'success',
    index,
    width: image.width || null,
    height: image.height || null,
    seed: image.seed || null
  })).filter((image) => image.url);
}

function createApp({ store, env = process.env } = {}) {
  const app = express();
  const activeStore = store || new MemoryStore();
  const fileStorage = createFileStorage(env, activeStore);
  ensureUploadRoot();

  app.locals.store = activeStore;
  app.locals.env = env;
  app.locals.fileStorage = fileStorage;

  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false
  }));
  app.use(basicAuth(env));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use('/public', express.static(PUBLIC_DIR));
  app.use('/uploads', express.static(path.join(PUBLIC_DIR, 'uploads')));

  const expensiveLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: Number(env.EXPENSIVE_ROUTE_LIMIT || 30),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many expensive requests. Please wait and try again.' }
  });

  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: Number(env.UPLOAD_ROUTE_LIMIT || 80),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many uploads. Please wait and try again.' }
  });

  app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'views', 'index.html'));
  });

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'static-ads-generator',
      timestamp: new Date().toISOString(),
      dependencies: {
        database: activeStore.kind,
        storage: fileStorage.kind,
        fal: env.FAL_KEY ? 'configured' : 'missing',
        gemini: env.GEMINI_API_KEY ? 'configured' : 'missing'
      }
    });
  });

  app.get(/^\/api\/files\/(.+)$/, asyncHandler(async (req, res) => {
    if (!fileStorage.download) return res.status(404).json({ error: 'File not found.' });
    const key = decodeURIComponent(req.params[0]);
    const file = await fileStorage.download(key);
    const buffer = Buffer.isBuffer(file) ? file : file.buffer;
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.type(file.fileType || path.extname(key) || 'application/octet-stream');
    res.send(buffer);
  }));

  app.get('/api/clients', asyncHandler(async (req, res) => {
    const clients = await activeStore.listClients();
    const active = req.query.clientId && clients.some((client) => client.id === req.query.clientId)
      ? req.query.clientId
      : clients.find((client) => client.is_default)?.id || clients[0]?.id;
    res.json({ clients, activeClientId: active });
  }));

  app.post('/api/clients', asyncHandler(async (req, res) => {
    const client = await activeStore.createClient(cleanName(req.body.name, 'New Client'));
    const clients = await activeStore.listClients();
    res.status(201).json({ client, clients, activeClientId: client.id });
  }));

  app.patch('/api/clients/:id', asyncHandler(async (req, res) => {
    const client = await activeStore.renameClient(req.params.id, cleanName(req.body.name, 'Renamed Client'));
    if (!client) return res.status(404).json({ error: 'Client not found.' });
    const clients = await activeStore.listClients();
    res.json({ client, clients, activeClientId: client.id });
  }));

  app.delete('/api/clients/:id', asyncHandler(async (req, res) => {
    const result = await activeStore.deleteClient(req.params.id);
    if (result.status === 'missing') return res.status(404).json({ error: 'Client not found.' });
    if (result.status === 'last-client') return res.status(409).json({ error: 'At least one client workspace is required.' });
    const clients = await activeStore.listClients();
    const activeClientId = clients.find((client) => client.is_default)?.id || clients[0].id;
    res.json({ ok: true, clients, activeClientId });
  }));

  app.get('/api/brand-kit', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const brandKit = await activeStore.getBrandKit(client.id);
    res.json({ client, brandKit });
  }));

  app.put('/api/brand-kit', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const brandKit = await activeStore.upsertBrandKit(client.id, {
      brand_name: cleanName(req.body.brand_name, client.name),
      description: String(req.body.description || '').slice(0, 4000),
      typography: String(req.body.typography || '').slice(0, 1000),
      primary_color: cleanHex(req.body.primary_color, '#111827'),
      secondary_color: cleanHex(req.body.secondary_color, '#f8fafc'),
      accent_color: cleanHex(req.body.accent_color, '#f97316')
    });
    res.json({ client, brandKit });
  }));

  app.post('/api/brand-kit/logo', uploadLimiter, (req, res, next) => {
    makeUploader('logos', 2)(req, res, (error) => {
      if (error) return next(error);
      next();
    });
  }, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const variant = req.body.variant === 'dark' ? 'dark' : 'light';
    const file = req.files?.[0];
    if (!file) return res.status(400).json({ error: 'Upload a logo file.' });
    const stored = await fileStorage.persistUploadedFile(file, client.id);
    const publicPath = stored.path;
    const update = variant === 'dark' ? { logo_dark_path: publicPath } : { logo_light_path: publicPath };
    const brandKit = await activeStore.upsertBrandKit(client.id, update);
    res.json({ client, brandKit, path: publicPath, variant, storage: stored.storage_driver });
  }));

  app.get('/api/assets', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const assets = await activeStore.listAssets(client.id, { category: req.query.category, q: req.query.q });
    res.json({ client, assets });
  }));

  app.post('/api/assets', uploadLimiter, (req, res, next) => {
    makeUploader('assets', 20)(req, res, (error) => {
      if (error) return next(error);
      next();
    });
  }, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const category = req.body.category || 'Other';
    const assets = [];
    for (const file of req.files || []) {
      const stored = await fileStorage.persistUploadedFile(file, client.id);
      assets.push(await activeStore.createAsset(client.id, {
        filename: file.filename,
        original_name: file.originalname,
        file_type: file.mimetype,
        size: file.size,
        category,
        path: stored.path,
        metadata: { storage_driver: stored.storage_driver, storage_key: stored.storage_key }
      }));
    }
    res.status(201).json({ client, assets, needsCategorization: assets.length > 0 });
  }));

  app.patch('/api/assets/:id', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const asset = await activeStore.updateAsset(client.id, req.params.id, {
      category: req.body.category || 'Other',
      metadata: req.body.metadata
    });
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    res.json({ client, asset });
  }));

  app.delete('/api/assets/:id', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const asset = await activeStore.deleteAsset(client.id, req.params.id);
    if (!asset) return res.status(404).json({ error: 'Asset not found.' });
    await fileStorage.deletePublicPath(asset.path);
    res.json({ ok: true, asset });
  }));

  app.get('/api/templates', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const templates = await activeStore.listTemplates(client.id, { category: req.query.category, q: req.query.q });
    res.json({ client, templates });
  }));

  app.post('/api/templates', uploadLimiter, (req, res, next) => {
    makeUploader('templates', 1)(req, res, (error) => {
      if (error) return next(error);
      next();
    });
  }, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const file = req.files?.[0];
    const stored = file ? await fileStorage.persistUploadedFile(file, client.id) : null;
    const template = await activeStore.createTemplate(client.id, {
      title: cleanName(req.body.title || file?.originalname, 'Untitled template'),
      category: req.body.category || 'Uncategorized',
      tags: req.body.tags,
      favorite: req.body.favorite === 'true' || req.body.favorite === true,
      source_type: req.body.source_type || 'upload',
      image_path: stored ? stored.path : req.body.image_path,
      metadata: { original_name: file?.originalname || null, storage_driver: stored?.storage_driver, storage_key: stored?.storage_key }
    });
    res.status(201).json({ client, template });
  }));

  app.patch('/api/templates/:id', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const template = await activeStore.updateTemplate(client.id, req.params.id, req.body);
    if (!template) return res.status(404).json({ error: 'Template not found.' });
    res.json({ client, template });
  }));

  app.delete('/api/templates/:id', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const deleted = await activeStore.deleteTemplate(client.id, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Template not found.' });
    res.json({ ok: true });
  }));

  app.post('/api/templates/from-generation', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const generation = await activeStore.getGeneration(client.id, req.body.generationId);
    if (!generation) return res.status(404).json({ error: 'Generation not found.' });
    const selected = generation.images.find((image) => image.url === req.body.imageUrl) || generation.images[0];
    if (!selected) return res.status(400).json({ error: 'Generation has no image to save.' });
    const template = await activeStore.createTemplate(client.id, {
      title: cleanName(req.body.title, 'Saved generation template'),
      category: req.body.category || 'Generated Winners',
      tags: req.body.tags || ['generated'],
      favorite: true,
      source_type: 'generation',
      image_path: selected.url,
      source_generation_id: generation.id,
      metadata: { prompt: generation.prompt, concept: generation.concept }
    });
    res.status(201).json({ client, template });
  }));

  app.get('/api/generations', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const generations = await activeStore.listGenerations(client.id);
    res.json({ client, generations });
  }));

  app.post('/api/generate', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const brandKit = await activeStore.getBrandKit(client.id);
    const prompt = cleanName(req.body.prompt, '');
    if (!prompt) return res.status(400).json({ error: 'Prompt is required.' });
    const finalPrompt = req.body.use_brand_kit === false
      ? prompt
      : `${prompt}\n\n${brandConstraintText(brandKit)}`;
    let payload;
    try {
      payload = await generateStaticAd({
        prompt: finalPrompt,
        imageUrl: req.body.reference_image || req.body.product_image,
        size: req.body.size,
        env
      });
    } catch (error) {
      payload = {
        images: [],
        provider: 'fal',
        model: env.FAL_MODEL || 'fal-ai/flux/dev',
        error: error.message
      };
    }
    const generation = await activeStore.createGeneration(client.id, {
      prompt: finalPrompt,
      reference_image: req.body.reference_image,
      product_image: req.body.product_image,
      size: req.body.size,
      aspect_ratio: req.body.aspect_ratio,
      use_brand_kit: req.body.use_brand_kit !== false,
      selected_assets: req.body.selected_assets || [],
      images: normalizeGenerationImages(payload.images),
      status: payload.error ? 'failed' : 'success',
      concept: req.body.concept,
      avatar: req.body.avatar,
      metadata: { provider: payload.provider, model: payload.model },
      error: payload.error || null
    });
    res.status(payload.error ? 502 : 201).json({ client, generation, error: payload.error || null });
  }));

  app.post('/api/generate/edit', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const parent = await activeStore.getGeneration(client.id, req.body.parentGenerationId);
    if (!parent) return res.status(404).json({ error: 'Parent generation not found.' });
    const instruction = cleanName(req.body.instruction, '');
    if (!instruction) return res.status(400).json({ error: 'Edit instruction is required.' });
    req.body.prompt = `${parent.prompt}\n\nCreate a new variation with this edit: ${instruction}`;
    req.body.reference_image = req.body.reference_image || parent.images?.[0]?.url || parent.reference_image;
    req.body.parent_generation_id = parent.id;
    let payload;
    try {
      payload = await generateStaticAd({ prompt: req.body.prompt, imageUrl: req.body.reference_image, size: req.body.size || parent.size, env });
    } catch (error) {
      payload = { images: [], error: error.message, provider: 'fal', model: env.FAL_MODEL || 'fal-ai/flux/dev' };
    }
    const generation = await activeStore.createGeneration(client.id, {
      prompt: req.body.prompt,
      reference_image: req.body.reference_image,
      size: req.body.size || parent.size,
      aspect_ratio: req.body.aspect_ratio || parent.aspect_ratio,
      images: normalizeGenerationImages(payload.images),
      status: payload.error ? 'failed' : 'success',
      parent_generation_id: parent.id,
      metadata: { edit_instruction: instruction, provider: payload.provider, model: payload.model },
      error: payload.error || null
    });
    res.status(payload.error ? 502 : 201).json({ client, generation, error: payload.error || null });
  }));

  app.get('/api/brand-intelligence', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const profiles = await activeStore.listBrandIntelligence(client.id);
    res.json({ client, profiles });
  }));

  app.post('/api/brand-intelligence/generate', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const brandKit = await activeStore.getBrandKit(client.id);
    let profiles = [];
    try {
      const response = await generateContent({
        env,
        json: true,
        prompt: `Return JSON array of 3 ad strategy profiles with persona, pain_point, angle, visual_direction, emotion, copy_hook.
Brand: ${JSON.stringify(brandKit)}
Research: ${req.body.research || ''}`
      });
      profiles = Array.isArray(response.json) ? response.json : response.json.profiles || [];
    } catch (error) {
      profiles = [
        { persona: 'Value-focused buyer', pain_point: 'Needs confidence before trying something new', angle: 'Reduce risk and clarify benefits', visual_direction: 'Clean product-first layout', emotion: 'Confidence', copy_hook: 'See the difference before you commit' },
        { persona: 'Busy decision maker', pain_point: 'Short on time and attention', angle: 'Immediate clarity', visual_direction: 'Bold headline with simple product proof', emotion: 'Relief', copy_hook: 'The faster way to get the result' }
      ];
    }
    const saved = [];
    for (const profile of profiles.slice(0, 6)) {
      saved.push(await activeStore.createBrandIntelligence(client.id, { ...profile, source: 'generated', source_metadata: { research: Boolean(req.body.research) } }));
    }
    res.status(201).json({ client, profiles: saved });
  }));

  app.post('/api/brand-intelligence', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const profile = await activeStore.createBrandIntelligence(client.id, req.body);
    res.status(201).json({ client, profile });
  }));

  app.patch('/api/brand-intelligence/:id', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const profile = await activeStore.updateBrandIntelligence(client.id, req.params.id, req.body);
    if (!profile) return res.status(404).json({ error: 'Profile not found.' });
    res.json({ client, profile });
  }));

  app.delete('/api/brand-intelligence/:id', asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const deleted = await activeStore.deleteBrandIntelligence(client.id, req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Profile not found.' });
    res.json({ ok: true });
  }));

  app.post('/api/prompt/compose', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const [brandKit, intelligence] = await Promise.all([
      activeStore.getBrandKit(client.id),
      activeStore.listBrandIntelligence(client.id)
    ]);
    const result = await composePrompt({
      brandKit,
      intelligence,
      reference: req.body.reference,
      product: req.body.product,
      goal: req.body.goal,
      env
    });
    res.json({ client, ...result });
  }));

  app.post('/api/prompt/reverse', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const image = req.body.image || req.body.imageUrl;
    if (!image) return res.status(400).json({ error: 'Image URL or path is required.' });
    const base = `Analyze the composition of ${image} without copying competitor names, logos, exact claims, or proprietary phrasing.`;
    res.json({
      client,
      source: image,
      style_prompt: `${base} Describe layout, lighting, hierarchy, color mood, product staging, and negative space.`,
      copy_skeleton: 'Short benefit headline + proof point + low-friction call to action',
      variants: [
        `${base} Variant 1: premium minimal product-led static ad.`,
        `${base} Variant 2: high-contrast conversion ad with bold proof and clear CTA.`,
        `${base} Variant 3: lifestyle-led ad focused on emotion and use context.`
      ]
    });
  }));

  app.post('/api/prompt/concepts', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const goal = req.body.goal || 'campaign performance';
    res.json({
      client,
      concepts: [
        { concept_type: 'Problem/Solution', angle: 'Name the pain, then show the product as relief', audience_stage: 'Awareness', why_distinct: 'Sharpens relevance before showing product proof', prompt_template: `Create a problem-solution static ad for ${goal}.` },
        { concept_type: 'Proof-Led', angle: 'Lead with a concrete outcome or proof moment', audience_stage: 'Consideration', why_distinct: 'Builds trust for warmer prospects', prompt_template: `Create a proof-led static ad for ${goal}.` },
        { concept_type: 'Lifestyle Aspiration', angle: 'Show the desired state after using the product', audience_stage: 'Desire', why_distinct: 'Makes the emotional payoff visible', prompt_template: `Create a lifestyle aspiration static ad for ${goal}.` }
      ]
    });
  }));

  app.post('/api/campaign/plan', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const profiles = req.body.profiles?.length ? req.body.profiles : await activeStore.listBrandIntelligence(client.id);
    const volume = Math.max(1, Math.min(Number(req.body.volume || 3), 20));
    const items = [];
    for (let index = 0; index < volume; index += 1) {
      const profile = profiles[index % Math.max(profiles.length, 1)] || {};
      items.push({
        id: `plan-${index + 1}`,
        persona: profile.persona || 'General audience',
        angle: profile.angle || 'Clear product benefit',
        goal: req.body.goal || 'Launch campaign',
        status: 'pending',
        prompt_seed: `${profile.persona || 'Audience'} - ${profile.angle || 'Benefit'} - ${req.body.goal || 'Launch campaign'}`
      });
    }
    res.json({ client, plan: { items, volume } });
  }));

  app.post('/api/campaign/generate', expensiveLimiter, asyncHandler(async (req, res) => {
    const client = await resolveClient(req, activeStore);
    const items = req.body.items || [];
    const results = [];
    for (const item of items) {
      try {
        const composed = await composePrompt({
          brandKit: await activeStore.getBrandKit(client.id),
          intelligence: [{ persona: item.persona, angle: item.angle }],
          goal: item.goal,
          reference: req.body.reference,
          product: req.body.product,
          env
        });
        const generation = await activeStore.createGeneration(client.id, {
          prompt: composed.prompt,
          images: [],
          status: 'pending',
          concept: item.angle,
          metadata: { campaign_item: item, composed }
        });
        results.push({ itemId: item.id, status: 'pending', generation });
      } catch (error) {
        results.push({ itemId: item.id, status: 'failed', error: error.message });
      }
    }
    res.status(202).json({ client, results });
  }));

  app.use((err, req, res, next) => {
    const status = err.status || (err.message?.includes('Only image uploads') ? 400 : 500);
    res.status(status).json({
      error: err.message || 'Unexpected server error.',
      code: err.code || undefined
    });
  });

  return app;
}

async function createStoreFromEnv(env = process.env) {
  if (!env.DATABASE_URL) {
    console.warn('[startup] DATABASE_URL missing; using in-memory store for local preview.');
    return new MemoryStore();
  }
  const pool = new Pool({ connectionString: env.DATABASE_URL, ssl: env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : undefined });
  await initDatabase(pool);
  console.log('[startup] PostgreSQL bootstrap complete.');
  return new PgStore(pool);
}

function validateProductionEnv(env = process.env) {
  const required = ['DATABASE_URL', 'APP_PASSWORD'];
  const missing = required.filter((key) => !env[key]);
  if (env.NODE_ENV === 'production' && missing.length) {
    throw new Error(`Missing required production environment variables: ${missing.join(', ')}`);
  }
  const warnings = [];
  if (!env.FAL_KEY) warnings.push('FAL_KEY missing; image generation will fail until configured.');
  if (!env.GEMINI_API_KEY) warnings.push('GEMINI_API_KEY missing; AI prompt tools will use local fallbacks.');
  if (env.NODE_ENV === 'production' && !['postgres', 'replit'].includes(env.STORAGE_DRIVER)) {
    warnings.push('STORAGE_DRIVER is not postgres or replit; uploaded files may not be durable on hosted deployments.');
  }
  return warnings;
}

async function start() {
  const port = Number(process.env.PORT || 3000);
  const warnings = validateProductionEnv(process.env);
  console.log('[startup] Static Ads Generator starting.');
  console.log(`[startup] NODE_ENV=${process.env.NODE_ENV || 'development'}`);
  console.log(`[startup] PORT=${port}`);
  console.log(`[startup] DATABASE_URL=${process.env.DATABASE_URL ? 'configured' : 'missing'}`);
  console.log(`[startup] STORAGE_DRIVER=${process.env.STORAGE_DRIVER || 'local'}`);
  console.log(`[startup] APP_PASSWORD=${process.env.APP_PASSWORD ? 'configured' : 'missing'}`);
  console.log(`[startup] FAL_KEY=${process.env.FAL_KEY ? 'configured' : 'missing'}`);
  console.log(`[startup] GEMINI_API_KEY=${process.env.GEMINI_API_KEY ? 'configured' : 'missing'}`);
  warnings.forEach((warning) => console.warn(`[startup] ${warning}`));
  fs.mkdirSync(path.join(PUBLIC_DIR, 'uploads'), { recursive: true });
  const store = await createStoreFromEnv(process.env);
  const app = createApp({ store, env: process.env });
  app.listen(port, () => {
    console.log(`[startup] UI and API listening at http://localhost:${port}`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error('[startup] Failed to start Static Ads Generator:', error);
    process.exit(1);
  });
}

module.exports = { createApp, createStoreFromEnv, start, validateProductionEnv };
