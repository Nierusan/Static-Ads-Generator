const crypto = require('node:crypto');

function timingSafeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function basicAuth(env = process.env) {
  const username = env.APP_USERNAME || 'admin';
  const password = env.APP_PASSWORD;
  return (req, res, next) => {
    if (!password) return next();
    if (req.path === '/api/health') return next();
    const header = req.headers.authorization || '';
    const [scheme, encoded] = header.split(' ');
    if (scheme !== 'Basic' || !encoded) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Static Ads Generator"');
      return res.status(401).json({ error: 'Authentication required.' });
    }
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const splitAt = decoded.indexOf(':');
    const providedUser = decoded.slice(0, splitAt);
    const providedPassword = decoded.slice(splitAt + 1);
    if (!timingSafeEqual(providedUser, username) || !timingSafeEqual(providedPassword, password)) {
      res.setHeader('WWW-Authenticate', 'Basic realm="Static Ads Generator"');
      return res.status(401).json({ error: 'Authentication required.' });
    }
    next();
  };
}

module.exports = { basicAuth };
