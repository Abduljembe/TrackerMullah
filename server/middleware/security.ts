import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';

export interface VerifiedAuthUser {
  uid: string;
  email?: string;
  authSource: 'firebase' | 'ea_bridge_secret';
}

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
}

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedFirebaseProjectId: string | null = null;
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

export function getFirebaseProjectId(): string {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  const envId = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (envId) {
    cachedFirebaseProjectId = envId;
    return envId;
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (parsed?.projectId && typeof parsed.projectId === 'string') {
        const projectId = parsed.projectId.trim();
        cachedFirebaseProjectId = projectId;
        return projectId;
      }
    }
  } catch {
    // Fallback below
  }
  cachedFirebaseProjectId = 'gen-lang-client-0161221010';
  return cachedFirebaseProjectId;
}

function parseConfiguredOrigins(): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (raw: string | undefined) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed || trimmed === 'MY_APP_URL') return;
    try {
      const u = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
      allowed.add(u.origin.toLowerCase());
    } catch {
      // Ignore malformed origin entries
    }
  };

  addOrigin(process.env.APP_URL);
  if (process.env.VERCEL_URL) {
    addOrigin(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.ALLOWED_ORIGINS) {
    for (const entry of process.env.ALLOWED_ORIGINS.split(',')) {
      addOrigin(entry);
    }
  }
  return allowed;
}

export function isOriginAllowed(origin: string | undefined, requestHost?: string): boolean {
  if (!origin) return true; // Same-origin or server-to-server without Origin header
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = parsedOrigin.origin.toLowerCase();
  const hostname = parsedOrigin.hostname.toLowerCase();

  // Exact allowlist from APP_URL, VERCEL_URL, ALLOWED_ORIGINS
  const configured = parseConfiguredOrigins();
  if (configured.has(normalizedOrigin)) {
    return true;
  }

  // Same host match
  if (requestHost) {
    const cleanReqHost = requestHost.split(',')[0].trim().toLowerCase();
    if (cleanReqHost && parsedOrigin.host.toLowerCase() === cleanReqHost) {
      return true;
    }
  }

  // Local development origins
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return true;
  }

  // AI Studio & Cloud Run preview / shared URLs
  if (/^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(hostname)) {
    return parsedOrigin.protocol === 'https:';
  }

  // Firebase Hosting & Vercel deployment domains
  if (
    parsedOrigin.protocol === 'https:' &&
    (/^[a-z0-9-]+\.vercel\.app$/i.test(hostname) ||
      /^[a-z0-9-]+\.web\.app$/i.test(hostname) ||
      /^[a-z0-9-]+\.firebaseapp\.com$/i.test(hostname))
  ) {
    return true;
  }

  return false;
}

export function corsMiddleware(req: Request, res: Response, next: NextFunction) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const requestHost =
    (typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined) ||
    req.headers.host;

  res.setHeader('Vary', 'Origin');

  if (origin) {
    if (isOriginAllowed(origin, requestHost)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-EA-Bridge-Secret');
    } else if (req.method === 'OPTIONS' || req.path.startsWith('/api/')) {
      return res.status(403).json({ success: false, error: 'Origin not allowed by security policy' });
    }
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache && certCache.expiresAt > now) {
    return certCache.certs;
  }

  const resp = await fetch(FIREBASE_CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${resp.status})`);
  }

  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Math.min(86400, Number(maxAgeMatch[1]))) * 1000 : 3600_000;

  certCache = {
    certs,
    expiresAt: now + ttlMs,
  };
  return certs;
}

export function verifyFirebaseJwtWithCerts(
  token: string,
  certs: Record<string, string>,
  expectedProjectId: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): { uid: string; email?: string } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const header = JSON.parse(decodeBase64Url(encodedHeader).toString('utf8'));
    const payload = JSON.parse(decodeBase64Url(encodedPayload).toString('utf8'));

    if (header?.alg !== 'RS256' || typeof header?.kid !== 'string') return null;
    const certPem = certs[header.kid];
    if (!certPem) return null;

    if (payload?.aud !== expectedProjectId) return null;
    if (payload?.iss !== `https://securetoken.google.com/${expectedProjectId}`) return null;
    if (typeof payload?.sub !== 'string' || !payload.sub || payload.sub.length > 128) return null;
    if (typeof payload?.exp !== 'number' || payload.exp <= nowSeconds) return null;
    if (typeof payload?.iat !== 'number' || payload.iat > nowSeconds + 300) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${encodedHeader}.${encodedPayload}`);
    verifier.end();
    const signatureValid = verifier.verify(certPem, decodeBase64Url(encodedSignature));
    if (!signatureValid) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
    };
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(token: string): Promise<{ uid: string; email?: string } | null> {
  if (!token || token.length < 32 || token.length > 4096) return null;
  try {
    const certs = await fetchFirebasePublicCerts();
    return verifyFirebaseJwtWithCerts(token, certs, getFirebaseProjectId());
  } catch {
    return null;
  }
}

export function timingSafeSecretMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function requireApiAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const configuredEaSecret = (process.env.EA_BRIDGE_SECRET || '').trim();
  const providedEaSecret =
    typeof req.headers['x-ea-bridge-secret'] === 'string' ? req.headers['x-ea-bridge-secret'].trim() : '';

  if (configuredEaSecret && providedEaSecret && timingSafeSecretMatch(providedEaSecret, configuredEaSecret)) {
    req.authUser = { uid: 'ea-bridge', authSource: 'ea_bridge_secret' };
    return next();
  }

  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = bearerMatch ? bearerMatch[1].trim() : '';

  if (!token) {
    return res.status(401).json({
      success: false,
      error: 'Authentication required. Please sign in to perform this action.',
    });
  }

  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired session token. Please sign in again.',
    });
  }

  req.authUser = {
    uid: verified.uid,
    email: verified.email,
    authSource: 'firebase',
  };
  return next();
}
