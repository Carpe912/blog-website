import { createHmac, timingSafeEqual } from 'node:crypto';

const SESSION_LIFETIME = 24 * 60 * 60 * 1000;

function sessionSecret() {
  return process.env.ADMIN_TOKEN || process.env.ADMIN_PASSWORD;
}

function signature(secret: string, expires: string) {
  return createHmac('sha256', secret).update('blog-admin-session-v1:' + expires).digest('base64url');
}

export function createAdminSession() {
  const secret = sessionSecret();
  if (!secret) return null;
  const expires = String(Date.now() + SESSION_LIFETIME);
  return expires + '.' + signature(secret, expires);
}

export function isAdminSession(token: unknown): boolean {
  const secret = sessionSecret();
  if (!secret || typeof token !== 'string') return false;
  const parts = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!parts) return false;
  const [, expires, supplied] = parts;
  const now = Date.now();
  const deadline = Number(expires);
  if (deadline <= now || deadline > now + SESSION_LIFETIME) return false;
  return timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(secret, expires)));
}
