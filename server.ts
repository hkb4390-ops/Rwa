import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { Readable } from 'stream';
import zlib from 'zlib';
import {
  antiWeb2ZipMiddleware,
  isIpBanned,
  recordSecurityStrike,
  verifySameOriginRequest,
} from './server/security/antiProxyGuard.js';
import {
  type EncryptedChannel,
  type MediaKind,
  createHandshakeChannel,
  createKeySet,
  decryptAndVerifyEnvelope,
  encryptChannelResponse,
  sealMediaToken,
  unsealMediaToken,
} from './server/security/cryptoShield.js';
import { securityHeadersMiddleware } from './server/security/securityHeaders.js';
import {
  MAX_SESSION_CACHE,
  MEDIA_TOKEN_TTL_MS,
  SESSION_TTL_MS,
  type ServerSessionEntry,
  clearSessionCookies,
  computeSessionId,
  getSessionFromReq,
  isSidRevoked,
  issueMediaGateCookie,
  issuePortalSessionCookie,
  markSidRevoked,
  sealPortalSession,
  sessionStore,
  verifyMediaGateCookie,
} from './server/security/sessionManager.js';
import {
  getClientIp,
  getUserAgentDigest,
  isAllowedMediaUrl,
  normalizePhone,
  setBoundedMap,
} from './server/security/utils.js';

const PORT = Number(process.env.PORT) || 3000;

// Encrypted server-side partner vault envelope (decrypted strictly in server RAM)
const SEALED_CONFIG_ENVELOPE =
  'ink4dAyEBFHafJfO.BD-KlFAEnngqJXQ0eBgWZg.jcYaf8DvpHL-NlrptLGp5n0hUH70ceRsskfMVFf06bBh2vm_DVMR0cDM0ndd_2LExgZ9KlTJ8xkRuLz6xMZGk5gUw6JdojcHmRMs8qvW1zWnv8SnrDdIHfSV8-b7MpCcVmS0T7OS5ASRLkQui0zD3EGGBdk5hawvBKWKwC0JZEPrYDHB';

function unsealServerVault(): { origin: string; key: string } {
  const envOrigin = process.env.UPSTREAM_ORIGIN?.trim() || '';
  const envKey = process.env.PARTNER_KEY?.trim() || '';
  if (envOrigin && envKey) {
    return { origin: envOrigin, key: envKey };
  }

  try {
    const parts = SEALED_CONFIG_ENVELOPE.split('.');
    if (parts.length === 3) {
      const seed = crypto
        .createHash('sha256')
        .update('rwa_mission_rise_vault_v1')
        .digest();
      const iv = Buffer.from(parts[0], 'base64url');
      const tag = Buffer.from(parts[1], 'base64url');
      const enc = Buffer.from(parts[2], 'base64url');
      const decipher = crypto.createDecipheriv('aes-256-gcm', seed, iv);
      decipher.setAuthTag(tag);
      const raw = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(raw);
      return {
        origin: envOrigin || String(parsed.origin || ''),
        key: envKey || String(parsed.key || ''),
      };
    }
  } catch {
    // Fall through if custom env config fails
  }
  return { origin: envOrigin, key: envKey };
}

const SERVER_CONFIG = unsealServerVault();
const UPSTREAM_ORIGIN = SERVER_CONFIG.origin;
const PARTNER_KEY = SERVER_CONFIG.key;
const SERVICE_PHONE = normalizePhone(process.env.RWA_SERVICE_PHONE || '');
const SERVICE_PASSWORD = (process.env.RWA_SERVICE_PASSWORD || '').trim();
const SERVICE_STATIC_TOKEN = (process.env.RWA_PARTNER_SESSION || '').trim();

process.on('uncaughtException', (err) => {
  console.error('[Server] Uncaught exception:', err?.message || err);
});
process.on('unhandledRejection', (reason: any) => {
  console.error('[Server] Unhandled rejection:', reason?.message || reason);
});

const MASTER_SECRET_SEED =
  process.env.SESSION_SECRET?.trim() ||
  PARTNER_KEY ||
  crypto.randomBytes(32).toString('hex');

const {
  sessionSecretKey: SESSION_SECRET_KEY,
  mediaSecretKey: MEDIA_SECRET_KEY,
  gateHmacKey: GATE_HMAC_KEY,
} = createKeySet(MASTER_SECRET_SEED);

const MAX_RATE_BUCKETS = 50_000;
const MAX_CATALOG_CACHE = 2_000;
const MAX_IMAGE_CACHE = 250;
const MAX_CACHED_IMAGE_BYTES = 256 * 1024;
const IMAGE_CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_JSON_TIMEOUT_MS = 15_000;

const inFlightSessionRefresh = new Map<string, Promise<string | null>>();

interface CachedCatalogEntry {
  status: number;
  parsed: unknown;
  expiresAt: number;
}
const catalogCache = new Map<string, CachedCatalogEntry>();
const inFlightCatalogFetches = new Map<
  string,
  Promise<{ status: number; parsed: any }>
>();

interface CachedImageEntry {
  status: number;
  contentType: string;
  body: Buffer;
  expiresAt: number;
}
const imageCache = new Map<string, CachedImageEntry>();
const inFlightImageFetches = new Map<string, Promise<CachedImageEntry | null>>();

setInterval(() => {
  const now = Date.now();
  catalogCache.forEach((entry, key) => {
    if (now > entry.expiresAt) catalogCache.delete(key);
  });
  imageCache.forEach((entry, key) => {
    if (now > entry.expiresAt) imageCache.delete(key);
  });
}, 5 * 60 * 1000).unref();

function sendEncryptedJson(
  req: Request,
  res: Response,
  statusCode: number,
  channel: EncryptedChannel,
  ts: number,
  nonce: string,
  payload: unknown
): void {
  const sealed = encryptChannelResponse(channel, ts, nonce, payload);
  const jsonStr = JSON.stringify(sealed);
  const acceptEncoding = String(req.headers['accept-encoding'] || '').toLowerCase();
  if (jsonStr.length > 1024 && acceptEncoding.includes('gzip')) {
    zlib.gzip(Buffer.from(jsonStr, 'utf8'), { level: 4 }, (err, compressed) => {
      if (err || res.headersSent) {
        if (!res.headersSent) {
          res.status(statusCode).type('application/json').send(jsonStr);
        }
        return;
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(statusCode).send(compressed);
    });
    return;
  }
  res.status(statusCode).type('application/json').send(jsonStr);
}

// ============================================================================
// Server-side Upstream Edge Handshake Bridge (cookie-free for the browser)
// ============================================================================
const upstreamCookies = new Map<string, string>();
let lastHandshakeAt = 0;
let inFlightHandshake: Promise<void> | null = null;

function storeCookiesFromResponse(res: globalThis.Response): void {
  const rawList: string[] =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')
      ? [res.headers.get('set-cookie') as string]
      : [];

  for (const cookieStr of rawList) {
    if (!cookieStr) continue;
    const first = cookieStr.split(';')[0]?.trim();
    if (!first) continue;
    const eqIdx = first.indexOf('=');
    if (eqIdx > 0) {
      const name = first.slice(0, eqIdx).trim();
      const val = first.slice(eqIdx + 1).trim();
      if (val) {
        upstreamCookies.set(name, val);
      } else {
        upstreamCookies.delete(name);
      }
    }
  }
}

function getUpstreamCookieHeader(): string {
  const parts: string[] = [];
  upstreamCookies.forEach((val, name) => {
    parts.push(`${name}=${val}`);
  });
  return parts.join('; ');
}

async function ensureUpstreamHandshake(force = false): Promise<void> {
  const now = Date.now();
  if (!force && upstreamCookies.size > 0 && now - lastHandshakeAt < 40_000) {
    return;
  }
  if (inFlightHandshake) {
    return inFlightHandshake;
  }

  inFlightHandshake = (async () => {
    try {
      let currentUrl = `${UPSTREAM_ORIGIN}/?__storage_access_granted=1`;
      let hops = 0;

      while (currentUrl && hops < 8) {
        const headers: Record<string, string> = {};
        const isUpstreamDomain = currentUrl.startsWith(UPSTREAM_ORIGIN);
        if (isUpstreamDomain) {
          const existing = getUpstreamCookieHeader();
          if (existing) headers['Cookie'] = existing;
        }

        const r = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          headers,
        });
        storeCookiesFromResponse(r);

        if (r.status === 200) {
          break;
        }

        const loc = r.headers.get('location') || '';
        if (!loc) {
          break;
        }

        if (loc.startsWith('/__cookie_check.html')) {
          const checkUrl = new URL(loc, UPSTREAM_ORIGIN);
          const retStr = checkUrl.searchParams.get('return_url') || `${UPSTREAM_ORIGIN}/`;
          const retryUrl = new URL(retStr, UPSTREAM_ORIGIN);
          retryUrl.searchParams.set('__storage_access_granted', '1');
          currentUrl = retryUrl.toString();
        } else {
          currentUrl = loc.startsWith('http')
            ? loc
            : new URL(loc, UPSTREAM_ORIGIN).toString();
        }
        hops += 1;
      }

      lastHandshakeAt = Date.now();
    } catch (err: any) {
      console.error('[Server] Upstream handshake warning:', err?.message || err);
    } finally {
      inFlightHandshake = null;
    }
  })();

  return inFlightHandshake;
}

async function fetchWithRetry(
  url: string,
  options: RequestInit,
  retries = 2
): Promise<globalThis.Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, options);
    } catch (err: any) {
      lastError = err;
      if (err?.name === 'AbortError' || options.signal?.aborted) {
        throw err;
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

async function fetchUpstream(
  targetUrl: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
): Promise<globalThis.Response> {
  await ensureUpstreamHandshake(false);

  const buildHeaders = (): Record<string, string> => {
    const h: Record<string, string> = { ...init.headers };
    const cookieHeader = getUpstreamCookieHeader();
    if (cookieHeader) {
      h['Cookie'] = cookieHeader;
    }
    return h;
  };

  let res = await fetchWithRetry(targetUrl, {
    method: init.method,
    headers: buildHeaders(),
    body: init.body,
    redirect: 'manual',
    signal: init.signal,
  });
  storeCookiesFromResponse(res);

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  const loc = res.headers.get('location') || '';
  const needsRetry =
    ((res.status === 301 || res.status === 302) &&
      (loc.includes('__cookie_check.html') ||
        loc.includes('applet-auth-bridge') ||
        loc.includes('__aistudio_auth_token') ||
        loc.startsWith(UPSTREAM_ORIGIN))) ||
    (res.status === 200 && ct.includes('text/html'));

  if (needsRetry) {
    await ensureUpstreamHandshake(true);
    res = await fetchWithRetry(targetUrl, {
      method: init.method,
      headers: buildHeaders(),
      body: init.body,
      redirect: 'manual',
      signal: init.signal,
    });
    storeCookiesFromResponse(res);
  }

  return res;
}

function resolveUpstreamMediaUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    return null;
  }
  try {
    const resolved =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : new URL(trimmed, UPSTREAM_ORIGIN).toString();
    return isAllowedMediaUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function inferMediaKindFromUrl(rawUrl: string): MediaKind {
  if (rawUrl.includes('/gw/m/i/')) return 'image';
  if (rawUrl.includes('/gw/m/p/') || /\.pdf(\?|$)/i.test(rawUrl)) return 'pdf';
  return 'video';
}

function encryptMediaUrl(
  rawUrl: string,
  kind: MediaKind,
  sid: string,
  uaDigest: string,
  sessionExp: number
): string {
  const resolved = resolveUpstreamMediaUrl(rawUrl);
  if (!resolved) return '';
  const exp = Math.min(Date.now() + MEDIA_TOKEN_TTL_MS, sessionExp);
  const token = sealMediaToken(
    {
      u: resolved,
      k: kind,
      sid,
      ua: uaDigest,
      exp,
    },
    MEDIA_SECRET_KEY
  );
  return `/api/m/${token}`;
}

function encryptResponsePayload(
  node: unknown,
  sid: string,
  uaDigest: string,
  sessionExp: number,
  parentKey?: string,
  grandParentKey?: string
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) =>
      encryptResponsePayload(item, sid, uaDigest, sessionExp, parentKey, grandParentKey)
    );
  }

  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const isYoutubeQuality =
      parentKey === 'qualities' &&
      String(obj.type || '').toLowerCase() === 'youtube';

    for (const [key, val] of Object.entries(obj)) {
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (key === 'thumbnail') {
          out[key] = trimmed
            ? encryptMediaUrl(trimmed, 'image', sid, uaDigest, sessionExp)
            : '';
          continue;
        }
        if (key === 'url' && parentKey === 'pdfs') {
          out[key] = trimmed
            ? encryptMediaUrl(trimmed, 'pdf', sid, uaDigest, sessionExp)
            : '';
          continue;
        }
        if (key === 'url' && parentKey === 'qualities' && !isYoutubeQuality) {
          out[key] = trimmed
            ? encryptMediaUrl(trimmed, 'video', sid, uaDigest, sessionExp)
            : '';
          continue;
        }
        if (trimmed && (trimmed.includes('/gw/m/') || trimmed.startsWith(UPSTREAM_ORIGIN))) {
          out[key] = encryptMediaUrl(
            trimmed,
            inferMediaKindFromUrl(trimmed),
            sid,
            uaDigest,
            sessionExp
          );
          continue;
        }
        out[key] = val.split(UPSTREAM_ORIGIN).join('');
        continue;
      }

      out[key] = encryptResponsePayload(val, sid, uaDigest, sessionExp, key, parentKey);
    }
    return out;
  }

  if (typeof node === 'string') {
    const trimmed = node.trim();
    if (trimmed && (trimmed.includes('/gw/m/') || trimmed.startsWith(UPSTREAM_ORIGIN))) {
      return encryptMediaUrl(
        trimmed,
        inferMediaKindFromUrl(trimmed),
        sid,
        uaDigest,
        sessionExp
      );
    }
    return node.split(UPSTREAM_ORIGIN).join('');
  }

  return node;
}

function rewriteEncryptedPlaylist(
  playlistText: string,
  baseUpstreamUrl: string,
  sid: string,
  uaDigest: string,
  maxExp: number
): string {
  const exp = Math.min(Date.now() + MEDIA_TOKEN_TTL_MS, maxExp);
  const encryptRef = (rawRef: string): string => {
    try {
      const resolved = new URL(rawRef.trim(), baseUpstreamUrl).toString();
      if (!isAllowedMediaUrl(resolved)) return '';
      const token = sealMediaToken(
        { u: resolved, k: 'video', sid, ua: uaDigest, exp },
        MEDIA_SECRET_KEY
      );
      return `/api/m/${token}`;
    } catch {
      return '';
    }
  };

  const lines = playlistText.split(/\r?\n/);
  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        if (!trimmed.includes('URI="')) return line;
        return line.replace(/URI="([^"]+)"/g, (_full, uriVal: string) => {
          const encrypted = encryptRef(uriVal);
          return encrypted ? `URI="${encrypted}"` : 'URI=""';
        });
      }
      const encrypted = encryptRef(trimmed);
      return encrypted || line;
    })
    .join('\n');
}

const SERVICE_SESSION_KEY = '__shared_service_session__';
let sharedServiceSession: ServerSessionEntry | null = null;
let inFlightServiceLogin: Promise<ServerSessionEntry | null> | null = null;

async function ensureServiceSession(
  forceRefresh = false
): Promise<ServerSessionEntry | null> {
  if (!forceRefresh && sharedServiceSession) {
    return sharedServiceSession;
  }

  if (SERVICE_STATIC_TOKEN && !SERVICE_PHONE) {
    const now = Date.now();
    sharedServiceSession = {
      sid: 'guest_public',
      phone: 'service',
      password: '',
      upstreamToken: SERVICE_STATIC_TOKEN,
      uaDigest: 'service',
      student: { id: 'guest', verified: true, name: 'Student' },
      createdAt: now,
      lastUsedAt: now,
    };
    return sharedServiceSession;
  }

  if (!SERVICE_PHONE || !SERVICE_PASSWORD) {
    return null;
  }

  if (inFlightServiceLogin) {
    return inFlightServiceLogin;
  }

  inFlightServiceLogin = (async (): Promise<ServerSessionEntry | null> => {
    try {
      const upstreamRes = await fetchUpstream(`${UPSTREAM_ORIGIN}/gw/v1/auth/login`, {
        method: 'POST',
        headers: {
          'X-Partner-Key': PARTNER_KEY,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ phone: SERVICE_PHONE, password: SERVICE_PASSWORD }),
        signal: AbortSignal.timeout(UPSTREAM_JSON_TIMEOUT_MS),
      });

      const rawText = await upstreamRes.text();
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      const freshToken =
        typeof parsed?.sessionToken === 'string' ? parsed.sessionToken.trim() : '';

      if (upstreamRes.ok && parsed?.ok && freshToken) {
        const now = Date.now();
        sharedServiceSession = {
          sid: 'guest_public',
          phone: SERVICE_PHONE,
          password: SERVICE_PASSWORD,
          upstreamToken: freshToken,
          uaDigest: 'service',
          student: {
            id: String(parsed?.student?.id || 'guest'),
            verified: true,
            name: typeof parsed?.student?.name === 'string' ? parsed.student.name : 'Student',
          },
          createdAt: now,
          lastUsedAt: now,
        };
        return sharedServiceSession;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightServiceLogin = null;
    }
  })();

  return inFlightServiceLogin;
}

async function refreshUpstreamSession(
  sessionId: string,
  entry: ServerSessionEntry
): Promise<{ ok: boolean; invalidCredentials: boolean; upstreamToken?: string }> {
  const existingRefresh = inFlightSessionRefresh.get(sessionId);
  if (existingRefresh) {
    const token = await existingRefresh;
    return { ok: Boolean(token), invalidCredentials: false, upstreamToken: token || undefined };
  }

  let invalidCredentials = false;
  const promise = (async (): Promise<string | null> => {
    try {
      const upstreamRes = await fetchUpstream(`${UPSTREAM_ORIGIN}/gw/v1/auth/login`, {
        method: 'POST',
        headers: {
          'X-Partner-Key': PARTNER_KEY,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ phone: entry.phone, password: entry.password }),
        signal: AbortSignal.timeout(UPSTREAM_JSON_TIMEOUT_MS),
      });

      const rawText = await upstreamRes.text();
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      const freshToken =
        typeof parsed?.sessionToken === 'string' ? parsed.sessionToken.trim() : '';

      if (upstreamRes.ok && parsed?.ok && freshToken) {
        entry.upstreamToken = freshToken;
        entry.lastUsedAt = Date.now();
        setBoundedMap(sessionStore, sessionId, entry, MAX_SESSION_CACHE);
        return freshToken;
      }

      if (upstreamRes.status === 401 || upstreamRes.status === 403) {
        invalidCredentials = true;
      }
      return null;
    } catch {
      return null;
    } finally {
      inFlightSessionRefresh.delete(sessionId);
    }
  })();

  inFlightSessionRefresh.set(sessionId, promise);
  const freshToken = await promise;
  return {
    ok: Boolean(freshToken),
    invalidCredentials,
    upstreamToken: freshToken || undefined,
  };
}

function isUpstreamAuthFailure(status: number, parsed: any): boolean {
  return (
    status === 401 ||
    parsed?.error === 'LOGIN_REQUIRED' ||
    parsed?.code === 'LOGIN_REQUIRED' ||
    parsed?.loggedIn === false
  );
}

function getCatalogCacheConfig(
  upstreamPath: string,
  queryStr: string,
  sid: string
): { key: string; ttlMs: number } | null {
  switch (upstreamPath) {
    case '/batches':
      return { key: `u:${sid}:/batches`, ttlMs: 60_000 };
    case '/subjects':
    case '/chapters':
    case '/concepts':
    case '/lessons':
      return { key: `g:${upstreamPath}?${queryStr}`, ttlMs: 90_000 };
    case '/live':
      return { key: `g:/live?${queryStr}`, ttlMs: 20_000 };
    case '/stream':
      return { key: `g:/stream?${queryStr}`, ttlMs: 20_000 };
    default:
      return null;
  }
}

async function handleEncryptedPortalFetch(
  req: Request,
  res: Response,
  channel: EncryptedChannel,
  ts: number,
  nonce: string,
  upstreamPath: string,
  allowedParams: string[],
  rawParams: Record<string, unknown>
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, private');
  const uaDigest = getUserAgentDigest(req);
  const userSession = getSessionFromReq(req, SESSION_SECRET_KEY, GATE_HMAC_KEY);
  const serviceEntry = !userSession ? await ensureServiceSession(false) : null;
  const activeSession = userSession
    ? userSession
    : serviceEntry
    ? { id: SERVICE_SESSION_KEY, entry: serviceEntry }
    : null;

  if (!activeSession) {
    sendEncryptedJson(req, res, 200, channel, ts, nonce, {
      ok: false,
      code: 'SERVICE_UNCONFIGURED',
      needsAccountLink: true,
      message:
        'Connect an RWA account once from Profile to unlock live batches.',
    });
    return;
  }

  const isGuestMode = !userSession;
  const mediaSid = isGuestMode ? 'guest_public' : activeSession.entry.sid;
  const sessionExp = isGuestMode
    ? Date.now() + SESSION_TTL_MS
    : activeSession.entry.createdAt + SESSION_TTL_MS;

  if (verifyMediaGateCookie(req, GATE_HMAC_KEY) !== mediaSid) {
    issueMediaGateCookie(
      req,
      res,
      mediaSid,
      uaDigest,
      activeSession.entry.createdAt,
      GATE_HMAC_KEY
    );
  }

  try {
    const targetUrl = new URL(`${UPSTREAM_ORIGIN}/gw/v1${upstreamPath}`);
    for (const key of allowedParams) {
      const val = rawParams[key];
      if (
        (typeof val === 'string' && val.trim() !== '') ||
        (typeof val === 'number' && Number.isFinite(val))
      ) {
        targetUrl.searchParams.set(key, String(val).trim());
      }
    }

    const cacheConfig = getCatalogCacheConfig(
      upstreamPath,
      targetUrl.searchParams.toString(),
      mediaSid
    );

    if (cacheConfig) {
      const cached = catalogCache.get(cacheConfig.key);
      if (cached && Date.now() < cached.expiresAt) {
        const encryptedPayload = encryptResponsePayload(
          cached.parsed,
          mediaSid,
          uaDigest,
          sessionExp
        );
        sendEncryptedJson(req, res, cached.status, channel, ts, nonce, encryptedPayload);
        return;
      }
    }

    const fetchWithAuthRetry = async (): Promise<{
      status: number;
      parsed: any;
      authExpired?: boolean;
    }> => {
      const callUpstream = async (token: string) => {
        const upstreamRes = await fetchUpstream(targetUrl.toString(), {
          method: 'GET',
          headers: {
            'X-Partner-Key': PARTNER_KEY,
            'X-Partner-Session': token,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(UPSTREAM_JSON_TIMEOUT_MS),
        });
        const rawText = await upstreamRes.text();
        let parsed: any = null;
        try {
          parsed = rawText ? JSON.parse(rawText) : null;
        } catch {
          parsed = null;
        }
        return { status: upstreamRes.status, parsed };
      };

      let result = await callUpstream(activeSession.entry.upstreamToken);

      if (isUpstreamAuthFailure(result.status, result.parsed)) {
        if (isGuestMode) {
          const freshService = await ensureServiceSession(true);
          if (freshService?.upstreamToken) {
            result = await callUpstream(freshService.upstreamToken);
          } else {
            return { status: 200, parsed: null, authExpired: true };
          }
        } else {
          const refreshed = await refreshUpstreamSession(
            activeSession.id,
            activeSession.entry
          );
          if (refreshed.ok && refreshed.upstreamToken) {
            result = await callUpstream(refreshed.upstreamToken);
          } else if (refreshed.invalidCredentials) {
            return { status: 401, parsed: null, authExpired: true };
          } else {
            return { status: 502, parsed: null };
          }
        }
      }

      if (result.parsed && isUpstreamAuthFailure(result.status, result.parsed)) {
        return { status: 401, parsed: null, authExpired: true };
      }

      return result;
    };

    let outcome: { status: number; parsed: any; authExpired?: boolean };

    if (cacheConfig && cacheConfig.key.startsWith('g:')) {
      const inFlight = inFlightCatalogFetches.get(cacheConfig.key);
      if (inFlight) {
        outcome = await inFlight;
      } else {
        const fetchPromise = fetchWithAuthRetry().finally(() => {
          inFlightCatalogFetches.delete(cacheConfig.key);
        });
        inFlightCatalogFetches.set(cacheConfig.key, fetchPromise);
        outcome = await fetchPromise;
      }
    } else {
      outcome = await fetchWithAuthRetry();
    }

    if (outcome.authExpired) {
      if (!isGuestMode) {
        sessionStore.delete(activeSession.id);
        clearSessionCookies(req, res);
        sendEncryptedJson(req, res, 401, channel, ts, nonce, {
          ok: false,
          code: 'LOGIN_REQUIRED',
          message: 'Your linked account session expired. Please sign in again.',
        });
      } else {
        sharedServiceSession = null;
        sendEncryptedJson(req, res, 200, channel, ts, nonce, {
          ok: false,
          code: 'SERVICE_UNCONFIGURED',
          needsAccountLink: true,
          message:
            'Service session expired. Please sign in from Profile to continue.',
        });
      }
      return;
    }

    if (!outcome.parsed) {
      sendEncryptedJson(req, res, 502, channel, ts, nonce, {
        ok: false,
        message: 'Connection was interrupted while loading content. Please try again.',
      });
      return;
    }

    if (
      cacheConfig &&
      outcome.status >= 200 &&
      outcome.status < 300 &&
      outcome.parsed?.ok !== false
    ) {
      setBoundedMap(
        catalogCache,
        cacheConfig.key,
        {
          status: outcome.status,
          parsed: outcome.parsed,
          expiresAt: Date.now() + cacheConfig.ttlMs,
        },
        MAX_CATALOG_CACHE
      );
    }

    const encryptedPayload = encryptResponsePayload(
      outcome.parsed,
      mediaSid,
      uaDigest,
      sessionExp
    );
    sendEncryptedJson(req, res, outcome.status, channel, ts, nonce, encryptedPayload);
  } catch (err: any) {
    console.error(`[Server] ${upstreamPath} error:`, err?.message || err);
    sendEncryptedJson(req, res, 502, channel, ts, nonce, {
      ok: false,
      message: 'Unable to reach the learning service right now. Please try again.',
    });
  }
}

async function handleEncryptedLogin(
  req: Request,
  res: Response,
  channel: EncryptedChannel,
  ts: number,
  nonce: string,
  params: Record<string, unknown>
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');

  try {
    const rawPhone = typeof params?.phone === 'string' ? params.phone : '';
    const password = typeof params?.password === 'string' ? params.password : '';
    const phone = normalizePhone(rawPhone);

    if (!phone || !password) {
      sendEncryptedJson(req, res, 400, channel, ts, nonce, {
        ok: false,
        message: 'Please enter both your mobile number and password.',
      });
      return;
    }

    const upstreamRes = await fetchUpstream(`${UPSTREAM_ORIGIN}/gw/v1/auth/login`, {
      method: 'POST',
      headers: {
        'X-Partner-Key': PARTNER_KEY,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ phone, password }),
      signal: AbortSignal.timeout(UPSTREAM_JSON_TIMEOUT_MS),
    });

    const rawText = await upstreamRes.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!parsed) {
      sendEncryptedJson(req, res, 502, channel, ts, nonce, {
        ok: false,
        message: 'Unable to verify right now. Please try again in a moment.',
      });
      return;
    }

    const upstreamToken =
      typeof parsed?.sessionToken === 'string' ? parsed.sessionToken.trim() : '';
    if (!upstreamRes.ok || !parsed?.ok || !upstreamToken) {
      const msg =
        typeof parsed?.message === 'string' && parsed.message.trim()
          ? parsed.message.trim()
          : 'Invalid mobile number or password. Please try again.';
      const status =
        upstreamRes.status >= 400 && upstreamRes.status < 500 ? upstreamRes.status : 401;
      sendEncryptedJson(req, res, status, channel, ts, nonce, {
        ok: false,
        message: msg,
      });
      return;
    }

    const now = Date.now();
    const uaDigest = getUserAgentDigest(req);
    const sid = computeSessionId(phone, now, GATE_HMAC_KEY);
    const student = {
      id: String(parsed?.student?.id || phone),
      verified: Boolean(parsed?.student?.verified ?? true),
      name: typeof parsed?.student?.name === 'string' ? parsed.student.name : undefined,
      phone: typeof parsed?.student?.phone === 'string' ? parsed.student.phone : phone,
    };

    const portalSession = sealPortalSession(
      {
        phone,
        password,
        upstreamToken,
        uaDigest,
        student,
        createdAt: now,
      },
      SESSION_SECRET_KEY
    );

    setBoundedMap(
      sessionStore,
      portalSession,
      {
        sid,
        phone,
        password,
        upstreamToken,
        uaDigest,
        student,
        createdAt: now,
        lastUsedAt: now,
      },
      MAX_SESSION_CACHE
    );

    // Strictly store sealed session & media gate inside HttpOnly cookies (never in localStorage or response body)
    issuePortalSessionCookie(req, res, portalSession, now);
    issueMediaGateCookie(req, res, sid, uaDigest, now, GATE_HMAC_KEY);

    sendEncryptedJson(req, res, 200, channel, ts, nonce, {
      ok: true,
      loggedIn: true,
      student,
      expiresAt: now + SESSION_TTL_MS,
    });
  } catch (err: any) {
    console.error('[Server] auth.login error:', err?.message || err);
    sendEncryptedJson(req, res, 502, channel, ts, nonce, {
      ok: false,
      message: 'Unable to reach the service. Please try again in a moment.',
    });
  }
}

async function handleEncryptedSessionStatus(
  req: Request,
  res: Response,
  channel: EncryptedChannel,
  ts: number,
  nonce: string
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store, private');
  const uaDigest = getUserAgentDigest(req);
  const session = getSessionFromReq(req, SESSION_SECRET_KEY, GATE_HMAC_KEY);

  if (!session) {
    const serviceSession = await ensureServiceSession(false);
    if (serviceSession && verifyMediaGateCookie(req, GATE_HMAC_KEY) !== 'guest_public') {
      issueMediaGateCookie(
        req,
        res,
        'guest_public',
        uaDigest,
        serviceSession.createdAt,
        GATE_HMAC_KEY
      );
    }
    sendEncryptedJson(req, res, 200, channel, ts, nonce, {
      ok: true,
      loggedIn: false,
      guestAccess: true,
      serviceReady: Boolean(serviceSession),
      student: { id: 'guest', verified: true, name: 'Student' },
    });
    return;
  }

  try {
    const upstreamRes = await fetchUpstream(`${UPSTREAM_ORIGIN}/gw/v1/auth/me`, {
      method: 'GET',
      headers: {
        'X-Partner-Key': PARTNER_KEY,
        'X-Partner-Session': session.entry.upstreamToken,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(UPSTREAM_JSON_TIMEOUT_MS),
    });
    const text = await upstreamRes.text();
    let parsed: any = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (isUpstreamAuthFailure(upstreamRes.status, parsed)) {
      const refreshed = await refreshUpstreamSession(session.id, session.entry);
      if (!refreshed.ok && refreshed.invalidCredentials) {
        sessionStore.delete(session.id);
        clearSessionCookies(req, res);
        sendEncryptedJson(req, res, 401, channel, ts, nonce, {
          ok: false,
          loggedIn: false,
          code: 'LOGIN_REQUIRED',
        });
        return;
      }
    }

    if (verifyMediaGateCookie(req, GATE_HMAC_KEY) !== session.entry.sid) {
      issueMediaGateCookie(
        req,
        res,
        session.entry.sid,
        uaDigest,
        session.entry.createdAt,
        GATE_HMAC_KEY
      );
    }

    sendEncryptedJson(req, res, 200, channel, ts, nonce, {
      ok: true,
      loggedIn: true,
      student: session.entry.student,
      expiresAt: session.entry.createdAt + SESSION_TTL_MS,
    });
  } catch {
    if (verifyMediaGateCookie(req, GATE_HMAC_KEY) !== session.entry.sid) {
      issueMediaGateCookie(
        req,
        res,
        session.entry.sid,
        uaDigest,
        session.entry.createdAt,
        GATE_HMAC_KEY
      );
    }
    sendEncryptedJson(req, res, 200, channel, ts, nonce, {
      ok: true,
      loggedIn: true,
      student: session.entry.student,
      expiresAt: session.entry.createdAt + SESSION_TTL_MS,
    });
  }
}

async function handleEncryptedLogout(
  req: Request,
  res: Response,
  channel: EncryptedChannel,
  ts: number,
  nonce: string
): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const session = getSessionFromReq(req, SESSION_SECRET_KEY, GATE_HMAC_KEY);
  if (session) {
    markSidRevoked(session.entry.sid, session.entry.createdAt);
    sessionStore.delete(session.id);
    try {
      await fetchUpstream(`${UPSTREAM_ORIGIN}/gw/v1/auth/logout`, {
        method: 'POST',
        headers: {
          'X-Partner-Key': PARTNER_KEY,
          'X-Partner-Session': session.entry.upstreamToken,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      // Ignore upstream logout failure after clearing server session
    }
  }
  clearSessionCookies(req, res);
  sendEncryptedJson(req, res, 200, channel, ts, nonce, { ok: true });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.set('etag', false);

  app.use(securityHeadersMiddleware);
  app.use(antiWeb2ZipMiddleware);
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  // Sliding-window rate limit & same-origin anti-abuse shield on all /api/* routes
  const apiRateBuckets = new Map<string, { count: number; resetAt: number }>();
  setInterval(() => {
    const now = Date.now();
    apiRateBuckets.forEach((bucket, key) => {
      if (now > bucket.resetAt) apiRateBuckets.delete(key);
    });
  }, 60_000).unref();

  app.use('/api', (req: Request, res: Response, next) => {
    const reqPath = req.path || '';
    if (reqPath === '/health') {
      next();
      return;
    }

    const clientIp = getClientIp(req);
    if (isIpBanned(clientIp)) {
      res.status(403).json({ ok: false, message: 'Forbidden' });
      return;
    }

    if (!verifySameOriginRequest(req)) {
      recordSecurityStrike(clientIp, 2);
      res.status(403).json({ ok: false, message: 'Forbidden' });
      return;
    }

    const isMediaRoute = reqPath.startsWith('/m/');
    if (!isMediaRoute) {
      const gateHeader = req.headers['x-portal-gate'];
      if (gateHeader !== 'h1' && gateHeader !== 'g1') {
        recordSecurityStrike(clientIp, 2);
        res.status(403).json({ ok: false, message: 'Forbidden' });
        return;
      }
    }

    const isHandshake = reqPath === '/v1/h' && req.method === 'POST';
    const authCookieSid = verifyMediaGateCookie(req, GATE_HMAC_KEY);
    const rateIdentity = isHandshake
      ? `hs:${clientIp}`
      : authCookieSid
      ? `sid:${authCookieSid}`
      : `ip:${clientIp}`;
    const windowMs = isHandshake ? 5 * 60_000 : 60_000;
    const maxHits = isHandshake ? 150 : authCookieSid ? 800 : 600;
    const now = Date.now();
    const existing = apiRateBuckets.get(rateIdentity);

    if (!existing || now > existing.resetAt) {
      setBoundedMap(
        apiRateBuckets,
        rateIdentity,
        { count: 1, resetAt: now + windowMs },
        MAX_RATE_BUCKETS
      );
    } else if (existing.count >= maxHits) {
      res.status(429).json({
        ok: false,
        message: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    } else {
      existing.count += 1;
    }

    next();
  });

  // 1. Ephemeral ECDH P-256 Handshake Endpoint
  app.post('/api/v1/h', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const clientIp = getClientIp(req);
    if (req.headers['x-portal-gate'] !== 'h1') {
      recordSecurityStrike(clientIp, 2);
      res.status(403).json({ ok: false, message: 'Forbidden' });
      return;
    }

    const pub = typeof req.body?.p === 'string' ? req.body.p.trim() : '';
    const clientNonce = typeof req.body?.n === 'string' ? req.body.n.trim() : '';
    if (!pub || !clientNonce) {
      recordSecurityStrike(clientIp, 2);
      res.status(400).json({ ok: false, message: 'Invalid handshake' });
      return;
    }

    try {
      const uaDigest = getUserAgentDigest(req);
      const handshake = createHandshakeChannel(pub, clientNonce, uaDigest);
      res.status(200).json({
        ok: true,
        c: handshake.channelId,
        s: handshake.serverPubSpkiB64,
        t: handshake.serverTime,
        ttl: handshake.ttlMs,
      });
    } catch {
      recordSecurityStrike(clientIp, 2);
      res.status(400).json({ ok: false, message: 'Handshake failed' });
    }
  });

  // 2. Opaque Single-Route Encrypted RPC Gateway (Blocks Reqable & HTTP MITM inspection)
  app.post('/api/v1/g', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');

    const clientIp = getClientIp(req);
    if (req.headers['x-portal-gate'] !== 'g1') {
      recordSecurityStrike(clientIp, 2);
      res.status(403).json({ ok: false, message: 'Forbidden' });
      return;
    }

    const uaDigest = getUserAgentDigest(req);
    const verified = decryptAndVerifyEnvelope(req.body, uaDigest);
    if (!verified.ok) {
      if (verified.code === 'CHANNEL_EXPIRED') {
        res.status(428).json({ ok: false, code: 'CHANNEL_EXPIRED' });
        return;
      }
      recordSecurityStrike(clientIp, 2);
      res.status(403).json({ ok: false, message: 'Forbidden' });
      return;
    }

    const { channel, ts, nonce, payload } = verified;
    const action = typeof payload?.a === 'string' ? payload.a.trim() : '';
    const params =
      payload?.p && typeof payload.p === 'object' && !Array.isArray(payload.p)
        ? (payload.p as Record<string, unknown>)
        : {};

    switch (action) {
      case 'auth.status':
        await handleEncryptedSessionStatus(req, res, channel, ts, nonce);
        return;
      case 'auth.login':
        await handleEncryptedLogin(req, res, channel, ts, nonce, params);
        return;
      case 'auth.logout':
        await handleEncryptedLogout(req, res, channel, ts, nonce);
        return;
      case 'portal.batches':
        await handleEncryptedPortalFetch(req, res, channel, ts, nonce, '/batches', [], params);
        return;
      case 'portal.subjects':
        await handleEncryptedPortalFetch(
          req,
          res,
          channel,
          ts,
          nonce,
          '/subjects',
          ['batchId'],
          params
        );
        return;
      case 'portal.chapters':
        await handleEncryptedPortalFetch(
          req,
          res,
          channel,
          ts,
          nonce,
          '/chapters',
          ['batchId', 'subjectId'],
          params
        );
        return;
      case 'portal.concepts':
        await handleEncryptedPortalFetch(
          req,
          res,
          channel,
          ts,
          nonce,
          '/concepts',
          ['batchId', 'subjectId', 'chapterId'],
          params
        );
        return;
      case 'portal.lessons':
        await handleEncryptedPortalFetch(
          req,
          res,
          channel,
          ts,
          nonce,
          '/lessons',
          ['batchId', 'subjectId', 'chapterId', 'conceptId'],
          params
        );
        return;
      case 'portal.live':
        await handleEncryptedPortalFetch(
          req,
          res,
          channel,
          ts,
          nonce,
          '/live',
          ['batchId'],
          params
        );
        return;
      case 'portal.stream':
        await handleEncryptedPortalFetch(
          req,
          res,
          channel,
          ts,
          nonce,
          '/stream',
          ['batchId', 'lessonId', 'isLive'],
          params
        );
        return;
      default:
        recordSecurityStrike(clientIp, 2);
        sendEncryptedJson(req, res, 400, channel, ts, nonce, {
          ok: false,
          message: 'Unsupported action',
        });
    }
  });

  // 3. UA-Bound, Cookie-Gated, Session-Bound Media Gateway (/api/m/:token)
  app.all('/api/m/:token', async (req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).end();
      return;
    }

    const token = typeof req.params?.token === 'string' ? req.params.token.trim() : '';
    const payload = unsealMediaToken(token, MEDIA_SECRET_KEY);
    if (!payload || !isAllowedMediaUrl(payload.u)) {
      res.status(403).send('Access denied');
      return;
    }

    if (isSidRevoked(payload.sid)) {
      res.status(401).send('Session expired');
      return;
    }

    const uaDigest = getUserAgentDigest(req);
    if (payload.ua !== uaDigest) {
      recordSecurityStrike(getClientIp(req), 2);
      res.status(403).send('Client mismatch denied');
      return;
    }

    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    const secFetchMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
    const secFetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();

    if (secFetchSite === 'cross-site') {
      res.status(403).send('Cross-site access denied');
      return;
    }

    if (payload.k === 'video' || payload.k === 'pdf') {
      if (
        secFetchMode === 'navigate' ||
        secFetchDest === 'document' ||
        secFetchDest === 'iframe' ||
        secFetchDest === 'frame' ||
        secFetchDest === 'object' ||
        secFetchDest === 'embed' ||
        secFetchDest === 'fencedframe'
      ) {
        res.status(403).send('Direct playback outside portal is disabled');
        return;
      }
    }

    // Strict HttpOnly session / media gate cookie validation (blocks curl/IDM/VLC replay)
    const sessionFromCookie = getSessionFromReq(req, SESSION_SECRET_KEY, GATE_HMAC_KEY);
    const cookieSid = verifyMediaGateCookie(req, GATE_HMAC_KEY);
    const authorized =
      cookieSid === payload.sid ||
      (payload.sid !== 'guest_public' && sessionFromCookie?.entry.sid === payload.sid);

    if (!authorized) {
      res.status(401).send('Authentication required');
      return;
    }

    if (payload.k === 'image' && req.method === 'GET') {
      const cachedImg = imageCache.get(payload.u);
      if (cachedImg && Date.now() < cachedImg.expiresAt) {
        res.status(cachedImg.status);
        res.setHeader('Content-Type', cachedImg.contentType);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.setHeader('Content-Length', String(cachedImg.body.length));
        res.send(cachedImg.body);
        return;
      }

      const existingImgFetch = inFlightImageFetches.get(payload.u);
      if (existingImgFetch) {
        const shared = await existingImgFetch;
        if (shared) {
          res.status(shared.status);
          res.setHeader('Content-Type', shared.contentType);
          res.setHeader('Cache-Control', 'private, max-age=3600');
          res.setHeader('Content-Length', String(shared.body.length));
          res.send(shared.body);
          return;
        }
      }
    }

    const abortController = new AbortController();
    const onResClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onResClose);

    try {
      let currentUrl = payload.u;
      const forwardHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
      };

      if (typeof req.headers['range'] === 'string') {
        forwardHeaders['Range'] = req.headers['range'];
      }
      if (typeof req.headers['accept'] === 'string') {
        forwardHeaders['Accept'] = req.headers['accept'];
      }

      const fetchTarget = async (urlToFetch: string) => {
        if (urlToFetch.startsWith(UPSTREAM_ORIGIN)) {
          return fetchUpstream(urlToFetch, {
            method: req.method === 'HEAD' ? 'HEAD' : 'GET',
            headers: forwardHeaders,
            signal: abortController.signal,
          });
        }
        return fetchWithRetry(urlToFetch, {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: forwardHeaders,
          redirect: 'manual',
          signal: abortController.signal,
        });
      };

      let upstreamRes = await fetchTarget(currentUrl);
      let hops = 0;

      while (
        (upstreamRes.status === 301 ||
          upstreamRes.status === 302 ||
          upstreamRes.status === 307 ||
          upstreamRes.status === 308) &&
        hops < 5
      ) {
        const loc = upstreamRes.headers.get('location');
        if (!loc || loc.includes('__cookie_check') || loc.includes('applet-auth-bridge')) {
          break;
        }
        const nextUrl = loc.startsWith('http')
          ? loc
          : new URL(loc, currentUrl).toString();
        if (!isAllowedMediaUrl(nextUrl)) {
          res.status(403).send('Blocked media target');
          return;
        }
        currentUrl = nextUrl;
        upstreamRes = await fetchTarget(currentUrl);
        hops += 1;
      }

      if (abortController.signal.aborted) {
        return;
      }

      const ct = (
        upstreamRes.headers.get('content-type') || 'application/octet-stream'
      ).toLowerCase();
      const lowerUrl = currentUrl.toLowerCase();
      const isPlaylist =
        ct.includes('mpegurl') ||
        ct.includes('vnd.apple.mpegurl') ||
        lowerUrl.includes('.m3u8');

      res.status(upstreamRes.status);
      res.setHeader(
        'Content-Type',
        upstreamRes.headers.get('content-type') || 'application/octet-stream'
      );

      const acceptRanges = upstreamRes.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstreamRes.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      if (payload.k === 'video' || payload.k === 'pdf') {
        res.setHeader('Cache-Control', 'no-store, private');
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        if (payload.k === 'pdf') {
          res.setHeader('Content-Disposition', 'inline');
        }
      } else {
        res.setHeader('Cache-Control', 'private, max-age=3600');
      }

      if (req.method === 'HEAD') {
        const contentLength = upstreamRes.headers.get('content-length');
        if (contentLength) res.setHeader('Content-Length', contentLength);
        res.end();
        return;
      }

      if (isPlaylist) {
        const playlistText = await upstreamRes.text();
        res.send(
          rewriteEncryptedPlaylist(playlistText, currentUrl, payload.sid, uaDigest, payload.exp)
        );
        return;
      }

      if (payload.k === 'video' && ct.includes('text/')) {
        const textBody = await upstreamRes.text();
        if (textBody.trimStart().startsWith('#EXTM3U')) {
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.send(
            rewriteEncryptedPlaylist(textBody, currentUrl, payload.sid, uaDigest, payload.exp)
          );
          return;
        }
        res.send(textBody);
        return;
      }

      const contentLength = upstreamRes.headers.get('content-length');
      const numericLength = contentLength ? Number(contentLength) : 0;

      if (
        payload.k === 'image' &&
        req.method === 'GET' &&
        upstreamRes.status === 200 &&
        (!numericLength || numericLength <= MAX_CACHED_IMAGE_BYTES)
      ) {
        const imgPromise = (async (): Promise<CachedImageEntry | null> => {
          try {
            const buf = Buffer.from(await upstreamRes.arrayBuffer());
            const entry: CachedImageEntry = {
              status: upstreamRes.status,
              contentType: upstreamRes.headers.get('content-type') || 'image/jpeg',
              body: buf,
              expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
            };
            if (buf.length > 0 && buf.length <= MAX_CACHED_IMAGE_BYTES) {
              setBoundedMap(imageCache, payload.u, entry, MAX_IMAGE_CACHE);
            }
            return entry;
          } catch {
            return null;
          } finally {
            inFlightImageFetches.delete(payload.u);
          }
        })();
        inFlightImageFetches.set(payload.u, imgPromise);
        const imgResult = await imgPromise;
        if (!abortController.signal.aborted && !res.headersSent) {
          if (imgResult) {
            res.setHeader('Content-Length', String(imgResult.body.length));
            res.send(imgResult.body);
          } else {
            res.status(502).send('Media unavailable');
          }
        }
        return;
      }

      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (upstreamRes.body) {
        const nodeStream = Readable.fromWeb(upstreamRes.body as any);
        nodeStream.on('error', () => {
          if (!res.headersSent) {
            res.status(502).end();
          } else {
            res.end();
          }
        });
        res.on('close', () => {
          if (!res.writableEnded) {
            nodeStream.destroy();
          }
        });
        nodeStream.pipe(res);
      } else {
        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        res.send(buf);
      }
    } catch (err: any) {
      if (abortController.signal.aborted || err?.name === 'AbortError') {
        return;
      }
      const causeMsg = err?.cause?.code || err?.cause?.message || err?.message || err;
      console.error('[Server] /api/m error:', causeMsg);
      if (!res.headersSent) {
        res.status(502).send('Media unavailable');
      }
    }
  });

  // Block any legacy/unknown /api/* endpoints & penalize route probing
  app.all('/api/*', (req: Request, res: Response) => {
    recordSecurityStrike(getClientIp(req), 1);
    res.status(404).json({ ok: false, message: 'Not found' });
  });

  ensureUpstreamHandshake(true).catch(() => {});
  setInterval(() => {
    ensureUpstreamHandshake(true).catch(() => {});
  }, 38_000).unref();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader(
              'Cache-Control',
              'no-store, no-cache, must-revalidate, private'
            );
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('X-Robots-Tag', 'noarchive, nosnippet, noindex');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('X-Robots-Tag', 'noarchive, nosnippet, noindex');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

startServer();
