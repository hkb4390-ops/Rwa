import crypto from 'crypto';
import type { Request, Response } from 'express';
import {
  getUserAgentDigest,
  isHttpsRequest,
  parseCookies,
  setBoundedMap,
} from './utils.js';

export interface ServerSessionEntry {
  sid: string;
  phone: string;
  password: string;
  upstreamToken: string;
  uaDigest: string;
  student: {
    id: string;
    verified: boolean;
    name?: string;
    phone?: string;
  };
  createdAt: number;
  lastUsedAt: number;
}

export const SESSION_TTL_MS = 10 * 24 * 60 * 60 * 1000;
export const MEDIA_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // Shorter 2h rotating media window
export const PORTAL_SESSION_COOKIE_NAME = 'rwa_ps';
export const MEDIA_GATE_COOKIE_NAME = 'rwa_mg';
export const MAX_SESSION_CACHE = 10_000;
const MAX_REVOKED_SIDS = 50_000;

export const sessionStore = new Map<string, ServerSessionEntry>();
const revokedSids = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  sessionStore.forEach((entry, key) => {
    if (now - entry.createdAt > SESSION_TTL_MS) {
      sessionStore.delete(key);
    }
  });
  revokedSids.forEach((exp, sid) => {
    if (now > exp) revokedSids.delete(sid);
  });
}, 5 * 60 * 1000).unref();

export function isSidRevoked(sid: string): boolean {
  const exp = revokedSids.get(sid);
  if (exp === undefined) return false;
  if (Date.now() > exp) {
    revokedSids.delete(sid);
    return false;
  }
  return true;
}

export function markSidRevoked(sid: string, createdAt: number): void {
  const exp = Math.max(Date.now() + 60_000, createdAt + SESSION_TTL_MS);
  setBoundedMap(revokedSids, sid, exp, MAX_REVOKED_SIDS);
}

export function computeSessionId(
  phone: string,
  createdAt: number,
  gateHmacKey: Buffer
): string {
  return crypto
    .createHmac('sha256', gateHmacKey)
    .update(`${phone}:${createdAt}`)
    .digest('base64url')
    .slice(0, 24);
}

export function sealPortalSession(
  payload: {
    phone: string;
    password: string;
    upstreamToken: string;
    uaDigest: string;
    student: ServerSessionEntry['student'];
    createdAt: number;
  },
  sessionSecretKey: Buffer
): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sessionSecretKey, iv);
  const json = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `rwa2.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealPortalSession(
  token: string,
  expectedUaDigest: string,
  sessionSecretKey: Buffer,
  gateHmacKey: Buffer
): ServerSessionEntry | null {
  if (!token || !token.startsWith('rwa2.')) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const encrypted = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', sessionSecretKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted);
    if (
      !parsed ||
      typeof parsed.phone !== 'string' ||
      typeof parsed.password !== 'string' ||
      typeof parsed.upstreamToken !== 'string' ||
      typeof parsed.uaDigest !== 'string'
    ) {
      return null;
    }
    if (parsed.uaDigest !== expectedUaDigest) {
      return null;
    }
    const createdAt = Number(parsed.createdAt);
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > SESSION_TTL_MS) {
      return null;
    }
    const sid = computeSessionId(parsed.phone, createdAt, gateHmacKey);
    if (isSidRevoked(sid)) {
      return null;
    }
    return {
      sid,
      phone: parsed.phone,
      password: parsed.password,
      upstreamToken: parsed.upstreamToken,
      uaDigest: parsed.uaDigest,
      student: parsed.student || {
        id: parsed.phone,
        verified: true,
        phone: parsed.phone,
      },
      createdAt,
      lastUsedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

function buildCookieString(
  req: Request,
  name: string,
  value: string,
  maxAgeSec: number
): string {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function signGateValue(
  sid: string,
  uaDigest: string,
  exp: number,
  gateHmacKey: Buffer
): string {
  return crypto
    .createHmac('sha256', gateHmacKey)
    .update(`${sid}:${uaDigest}:${exp}`)
    .digest('base64url');
}

export function issuePortalSessionCookie(
  req: Request,
  res: Response,
  sealedToken: string,
  createdAt: number
): void {
  const exp = createdAt + SESSION_TTL_MS;
  const remainingSec = Math.max(1, Math.floor((exp - Date.now()) / 1000));
  res.append(
    'Set-Cookie',
    buildCookieString(req, PORTAL_SESSION_COOKIE_NAME, sealedToken, remainingSec)
  );
}

export function issueMediaGateCookie(
  req: Request,
  res: Response,
  sid: string,
  uaDigest: string,
  createdAt: number,
  gateHmacKey: Buffer
): void {
  const exp = createdAt + SESSION_TTL_MS;
  const remainingSec = Math.max(1, Math.floor((exp - Date.now()) / 1000));
  const sig = signGateValue(sid, uaDigest, exp, gateHmacKey);
  const value = `${sid}.${exp}.${sig}`;
  res.append(
    'Set-Cookie',
    buildCookieString(req, MEDIA_GATE_COOKIE_NAME, value, remainingSec)
  );
}

export function clearSessionCookies(req: Request, res: Response): void {
  res.append('Set-Cookie', buildCookieString(req, PORTAL_SESSION_COOKIE_NAME, '', 0));
  res.append('Set-Cookie', buildCookieString(req, MEDIA_GATE_COOKIE_NAME, '', 0));
}

export function verifyMediaGateCookie(
  req: Request,
  gateHmacKey: Buffer
): string | null {
  const cookies = parseCookies(req);
  const raw = cookies[MEDIA_GATE_COOKIE_NAME];
  if (!raw) return null;
  const parts = raw.split('.');
  if (parts.length !== 3) return null;
  const [sid, expStr, sig] = parts;
  if (!sid || !expStr || !sig) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return null;
  if (isSidRevoked(sid)) return null;

  const uaDigest = getUserAgentDigest(req);
  const expected = signGateValue(sid, uaDigest, exp, gateHmacKey);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return sid;
}

export function getSessionFromReq(
  req: Request,
  sessionSecretKey: Buffer,
  gateHmacKey: Buffer
): { id: string; entry: ServerSessionEntry } | null {
  const cookies = parseCookies(req);
  const id = String(cookies[PORTAL_SESSION_COOKIE_NAME] || '').trim();
  if (!id) return null;

  const uaDigest = getUserAgentDigest(req);
  const cached = sessionStore.get(id);
  if (cached) {
    if (
      cached.uaDigest !== uaDigest ||
      isSidRevoked(cached.sid) ||
      Date.now() - cached.createdAt > SESSION_TTL_MS
    ) {
      sessionStore.delete(id);
      return null;
    }
    cached.lastUsedAt = Date.now();
    sessionStore.delete(id);
    sessionStore.set(id, cached);
    return { id, entry: cached };
  }

  const unsealed = unsealPortalSession(id, uaDigest, sessionSecretKey, gateHmacKey);
  if (unsealed) {
    setBoundedMap(sessionStore, id, unsealed, MAX_SESSION_CACHE);
    return { id, entry: unsealed };
  }

  return null;
}
