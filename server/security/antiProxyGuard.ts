import type { NextFunction, Request, Response } from 'express';
import { getClientIp, setBoundedMap } from './utils.js';

const MAX_STRIKE_ENTRIES = 40_000;
const STRIKE_WINDOW_MS = 2 * 60_000;
const BAN_DURATION_MS = 10 * 60_000;
const MAX_STRIKES_BEFORE_BAN = 6;

interface StrikeRecord {
  count: number;
  resetAt: number;
  bannedUntil: number;
}

const strikeBook = new Map<string, StrikeRecord>();

setInterval(() => {
  const now = Date.now();
  strikeBook.forEach((rec, key) => {
    if (now > rec.resetAt && now > rec.bannedUntil) {
      strikeBook.delete(key);
    }
  });
}, 60_000).unref();

// Known offline website archivers, scrapers, CLI downloaders, and MITM proxy inspectors
const BLOCKED_UA_PATTERNS: RegExp[] = [
  /\bweb2zip\b/i,
  /\bhttrack\b/i,
  /\bwinhttrack\b/i,
  /\bsitesucker\b/i,
  /\bwebcopier\b/i,
  /\bteleport\s*pro\b/i,
  /\boffline\s*explorer\b/i,
  /\bcyotek\b/i,
  /\bwebzip\b/i,
  /\bpagefreezer\b/i,
  /\bwget\b/i,
  /\bcurl\b/i,
  /\blibcurl\b/i,
  /\bhttpie\b/i,
  /\bpython-requests\b/i,
  /\bpython-urllib\b/i,
  /\baiohttp\b/i,
  /\bhttpx\b/i,
  /\bscrapy\b/i,
  /\bbeautifulsoup\b/i,
  /\bmechanize\b/i,
  /\bgo-http-client\b/i,
  /\bcolly\b/i,
  /\bpostmanruntime\b/i,
  /\binsomnia\b/i,
  /\bapidog\b/i,
  /\bthunder\s*client\b/i,
  /\breqable\b/i,
  /\bmitmproxy\b/i,
  /\bcharles\b/i,
  /\bfiddler\b/i,
  /\bburp\s*suite\b/i,
  /\bnikto\b/i,
  /\bsqlmap\b/i,
  /\bnuclei\b/i,
  /\bgobuster\b/i,
  /\bdirbuster\b/i,
  /\bgrabber\b/i,
  /\baxios\//i,
  /\bnode-fetch\b/i,
  /\bundici\b/i,
];

const BLOCKED_PROXY_HEADER_PREFIXES = [
  'x-reqable',
  'x-mitmproxy',
  'x-charles',
  'x-burp',
  'x-fiddler',
  'x-httrack',
  'x-web2zip',
];

export function isIpBanned(ip: string): boolean {
  const rec = strikeBook.get(ip);
  if (!rec) return false;
  if (rec.bannedUntil > Date.now()) return true;
  if (Date.now() > rec.resetAt) {
    strikeBook.delete(ip);
  }
  return false;
}

export function recordSecurityStrike(ip: string, weight = 1): boolean {
  const now = Date.now();
  const existing = strikeBook.get(ip);
  if (!existing || (now > existing.resetAt && now > existing.bannedUntil)) {
    const bannedUntil = weight >= MAX_STRIKES_BEFORE_BAN ? now + BAN_DURATION_MS : 0;
    setBoundedMap(
      strikeBook,
      ip,
      {
        count: weight,
        resetAt: now + STRIKE_WINDOW_MS,
        bannedUntil,
      },
      MAX_STRIKE_ENTRIES
    );
    return bannedUntil > 0;
  }

  existing.count += weight;
  existing.resetAt = now + STRIKE_WINDOW_MS;
  if (existing.count >= MAX_STRIKES_BEFORE_BAN) {
    existing.bannedUntil = now + BAN_DURATION_MS;
  }
  return existing.bannedUntil > now;
}

export function isSuspiciousScraperOrProxy(req: Request): boolean {
  const ua = String(req.headers['user-agent'] || '').trim();
  if (!ua || ua.length < 10) {
    return true;
  }

  for (const pattern of BLOCKED_UA_PATTERNS) {
    if (pattern.test(ua)) {
      return true;
    }
  }

  for (const headerName of Object.keys(req.headers)) {
    const lower = headerName.toLowerCase();
    if (BLOCKED_PROXY_HEADER_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      return true;
    }
  }

  const via = String(req.headers['via'] || '').toLowerCase();
  if (
    via.includes('mitmproxy') ||
    via.includes('reqable') ||
    via.includes('charles') ||
    via.includes('fiddler') ||
    via.includes('burp')
  ) {
    return true;
  }

  return false;
}

export function verifySameOriginRequest(
  req: Request,
  options: { requireOriginOrReferer?: boolean } = {}
): boolean {
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const secFetchMode = String(req.headers['sec-fetch-mode'] || '').toLowerCase();
  const secFetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();

  if (
    secFetchSite === 'cross-site' ||
    secFetchMode === 'navigate' ||
    secFetchDest === 'document' ||
    secFetchDest === 'iframe' ||
    secFetchDest === 'frame' ||
    secFetchDest === 'object' ||
    secFetchDest === 'embed' ||
    secFetchDest === 'fencedframe'
  ) {
    return false;
  }

  const allowedHosts = new Set<string>();
  const fwdHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  const rawHost = String(req.headers.host || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (fwdHost) allowedHosts.add(fwdHost);
  if (rawHost) allowedHosts.add(rawHost);

  const originHeader = req.headers.origin;
  let hasValidOrigin = false;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
        return false;
      }
      hasValidOrigin = true;
    } catch {
      return false;
    }
  }

  const refererHeader = req.headers.referer;
  let hasValidReferer = false;
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      const refHost = new URL(refererHeader).host.toLowerCase();
      if (allowedHosts.size > 0 && !allowedHosts.has(refHost)) {
        return false;
      }
      hasValidReferer = true;
    } catch {
      return false;
    }
  }

  if (options.requireOriginOrReferer && !hasValidOrigin && !hasValidReferer) {
    return false;
  }

  return true;
}

export function antiWeb2ZipMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const pathStr = req.path || '';

  // Never interfere with container healthcheck
  if (pathStr === '/api/health') {
    next();
    return;
  }

  const clientIp = getClientIp(req);
  if (isIpBanned(clientIp)) {
    res.status(403).json({ ok: false, message: 'Access denied' });
    return;
  }

  // Allow healthcheck agents on non-API root if explicitly GoogleHC/kube-probe
  const ua = String(req.headers['user-agent'] || '');
  if (
    pathStr === '/' &&
    (/GoogleHC/i.test(ua) || /kube-probe/i.test(ua))
  ) {
    next();
    return;
  }

  if (isSuspiciousScraperOrProxy(req)) {
    recordSecurityStrike(clientIp, 2);
    res.status(403).send('Automated mirroring or proxy inspection is blocked');
    return;
  }

  // Block source-map requests even if probed directly
  if (pathStr.endsWith('.map')) {
    recordSecurityStrike(clientIp, 2);
    res.status(404).end();
    return;
  }

  next();
}
