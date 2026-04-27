const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const multer = require('multer');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']);

function ensureUploadRoot() {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function safeSegment(value) {
  return String(value || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'default';
}

function publicPathFor(filePath) {
  const resolved = path.resolve(filePath);
  const publicRoot = path.resolve(PUBLIC_DIR);
  if (!resolved.startsWith(publicRoot)) {
    const error = new Error('Resolved file path is outside the public directory.');
    error.status = 400;
    throw error;
  }
  return `/${path.relative(publicRoot, resolved).split(path.sep).join('/')}`;
}

function resolvePublicPath(publicPath) {
  const relative = String(publicPath || '').replace(/^\/+/, '');
  const resolved = path.resolve(PUBLIC_DIR, relative);
  if (!resolved.startsWith(path.resolve(PUBLIC_DIR))) {
    const error = new Error('Invalid file path.');
    error.status = 400;
    throw error;
  }
  return resolved;
}

function makeUploader(field = 'files', maxCount = 10) {
  ensureUploadRoot();
  const storage = multer.diskStorage({
    destination(req, file, cb) {
      const clientId = safeSegment(req.query.clientId || req.body.clientId || 'default');
      const dir = path.join(UPLOAD_DIR, clientId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename(req, file, cb) {
      const ext = path.extname(file.originalname).toLowerCase() || '.bin';
      cb(null, `${Date.now()}-${randomUUID()}${ext}`);
    }
  });
  return multer({
    storage,
    limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024), files: maxCount },
    fileFilter(req, file, cb) {
      if (!IMAGE_TYPES.has(file.mimetype)) return cb(new Error('Only image uploads are supported.'));
      cb(null, true);
    }
  }).array(field, maxCount);
}

function removeFileIfSafe(publicPath) {
  if (!publicPath) return;
  const resolved = resolvePublicPath(publicPath);
  fs.unlink(resolved, () => {});
}

module.exports = {
  PUBLIC_DIR,
  UPLOAD_DIR,
  IMAGE_TYPES,
  ensureUploadRoot,
  makeUploader,
  publicPathFor,
  resolvePublicPath,
  removeFileIfSafe
};
