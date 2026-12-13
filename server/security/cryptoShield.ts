import crypto from 'crypto';
import { setBoundedMap } from './utils.js';

export type MediaKind = 'image' | 'video' | 'pdf';

export interface MediaTokenPayload {
  u: string;
  k: MediaKind;
  sid: string;
  ua: string;
  exp: number;
}

export interface EncryptedChannel {
  id: string;
  encKey: Buffer;
  macKey: Buffer;
  uaDigest: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number;
}

export interface ClientEncryptedEnvelope {
  c: string; // channelId
  ts: number; // epoch ms
  n: string; // single-use nonce
  iv: string; // base64url 12-byte IV
  ct: string; // base64url AES-256-GCM ciphertext || 16-byte tag
  sig: string; // base64url HMAC-SHA256 signature
}

export interface ServerEncryptedEnvelope {
  e: 1;
  iv: string;
  d: string;
}

const CHANNEL_TTL_MS = 20 * 60 * 1000;
const MAX_CHANNELS = 30_000;
const MAX_NONCES = 120_000;
const CLOCK_SKEW_MS = 45_000;
const HKDF_INFO = Buffer.from('HRRY_RWA_E2EE_V1', 'utf8');

const channelStore = new Map<string, EncryptedChannel>();
const usedNonces = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  channelStore.forEach((ch, id) => {
    if (now > ch.expiresAt) channelStore.delete(id);
  });
  usedNonces.forEach((exp, nonce) => {
    if (now > exp) usedNonces.delete(nonce);
  });
}, 60_000).unref();

export function createKeySet(masterSeed: string) {
  const sessionSecretKey = crypto
    .createHash('sha256')
    .update(`rwa_portal_seal_v2:${masterSeed}`)
    .digest();

  const mediaMaster = process.env.MEDIA_SECRET?.trim() || masterSeed;
  const mediaSecretKey = crypto
    .createHash('sha256')
    .update(`rwa_media_seal_v3:${mediaMaster}`)
    .digest();

  const gateHmacKey = crypto
    .createHash('sha256')
    .update(`rwa_gate_hmac_v3:${masterSeed}`)
    .digest();

  return { sessionSecretKey, mediaSecretKey, gateHmacKey };
}

export function createHandshakeChannel(
  clientPubSpkiB64: string,
  clientNonce: string,
  uaDigest: string
): {
  channelId: string;
  serverPubSpkiB64: string;
  serverTime: number;
  ttlMs: number;
} {
  const cleanNonce = clientNonce.trim();
  if (!cleanNonce || cleanNonce.length < 12 || cleanNonce.length > 96) {
    throw new Error('INVALID_NONCE');
  }

  const spkiBytes = Buffer.from(clientPubSpkiB64, 'base64url');
  if (spkiBytes.length < 60 || spkiBytes.length > 200) {
    throw new Error('INVALID_PUBLIC_KEY');
  }

  const clientPublicKey = crypto.createPublicKey({
    key: spkiBytes,
    format: 'der',
    type: 'spki',
  });

  if (
    clientPublicKey.asymmetricKeyType !== 'ec' ||
    clientPublicKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1'
  ) {
    throw new Error('UNSUPPORTED_KEY_CURVE');
  }

  const serverKeys = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });

  const sharedSecret = crypto.diffieHellman({
    privateKey: serverKeys.privateKey,
    publicKey: clientPublicKey,
  });

  const channelId = crypto.randomBytes(18).toString('base64url');
  const salt = Buffer.from(`${channelId}|${cleanNonce}`, 'utf8');
  const derived = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, salt, HKDF_INFO, 64)
  );

  const encKey = derived.subarray(0, 32);
  const macKey = derived.subarray(32, 64);
  const now = Date.now();

  setBoundedMap(
    channelStore,
    channelId,
    {
      id: channelId,
      encKey,
      macKey,
      uaDigest,
      createdAt: now,
      expiresAt: now + CHANNEL_TTL_MS,
      lastUsedAt: now,
    },
    MAX_CHANNELS
  );

  const serverSpki = serverKeys.publicKey.export({
    format: 'der',
    type: 'spki',
  }) as Buffer;

  return {
    channelId,
    serverPubSpkiB64: serverSpki.toString('base64url'),
    serverTime: now,
    ttlMs: CHANNEL_TTL_MS,
  };
}

export function decryptAndVerifyEnvelope(
  rawBody: unknown,
  uaDigest: string
):
  | {
      ok: true;
      channel: EncryptedChannel;
      ts: number;
      nonce: string;
      payload: any;
    }
  | {
      ok: false;
      code:
        | 'CHANNEL_EXPIRED'
        | 'MALFORMED_ENVELOPE'
        | 'REPLAY_DETECTED'
        | 'TIMESTAMP_SKEW'
        | 'INVALID_SIGNATURE'
        | 'UA_MISMATCH'
        | 'DECRYPT_FAILED';
    } {
  if (!rawBody || typeof rawBody !== 'object') {
    return { ok: false, code: 'MALFORMED_ENVELOPE' };
  }

  const env = rawBody as Partial<ClientEncryptedEnvelope>;
  const c = typeof env.c === 'string' ? env.c.trim() : '';
  const n = typeof env.n === 'string' ? env.n.trim() : '';
  const ivStr = typeof env.iv === 'string' ? env.iv.trim() : '';
  const ctStr = typeof env.ct === 'string' ? env.ct.trim() : '';
  const sigStr = typeof env.sig === 'string' ? env.sig.trim() : '';
  const ts = Number(env.ts);

  if (!c || !n || !ivStr || !ctStr || !sigStr || !Number.isFinite(ts)) {
    return { ok: false, code: 'MALFORMED_ENVELOPE' };
  }
  if (n.length < 12 || n.length > 96) {
    return { ok: false, code: 'MALFORMED_ENVELOPE' };
  }

  const channel = channelStore.get(c);
  const now = Date.now();
  if (!channel || now > channel.expiresAt) {
    if (channel) channelStore.delete(c);
    return { ok: false, code: 'CHANNEL_EXPIRED' };
  }

  if (channel.uaDigest !== uaDigest) {
    return { ok: false, code: 'UA_MISMATCH' };
  }

  if (Math.abs(now - ts) > CLOCK_SKEW_MS) {
    return { ok: false, code: 'TIMESTAMP_SKEW' };
  }

  const nonceKey = `${c}:${n}`;
  const existingExp = usedNonces.get(nonceKey);
  if (existingExp !== undefined && now <= existingExp) {
    return { ok: false, code: 'REPLAY_DETECTED' };
  }

  const macInput = `${c}|${ts}|${n}|${ivStr}|${ctStr}`;
  const expectedMac = crypto
    .createHmac('sha256', channel.macKey)
    .update(macInput)
    .digest();
  const actualMac = Buffer.from(sigStr, 'base64url');

  if (
    actualMac.length !== expectedMac.length ||
    !crypto.timingSafeEqual(actualMac, expectedMac)
  ) {
    return { ok: false, code: 'INVALID_SIGNATURE' };
  }

  // Record nonce strictly after HMAC passes so unauthenticated garbage cannot pollute nonce cache
  setBoundedMap(usedNonces, nonceKey, now + CLOCK_SKEW_MS * 2, MAX_NONCES);

  try {
    const iv = Buffer.from(ivStr, 'base64url');
    const combined = Buffer.from(ctStr, 'base64url');
    if (iv.length !== 12 || combined.length < 17) {
      return { ok: false, code: 'DECRYPT_FAILED' };
    }
    const ciphertext = combined.subarray(0, combined.length - 16);
    const authTag = combined.subarray(combined.length - 16);
    const aad = Buffer.from(`${c}|${ts}|${n}`, 'utf8');

    const decipher = crypto.createDecipheriv('aes-256-gcm', channel.encKey, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    const plain = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString('utf8');
    const payload = JSON.parse(plain);

    channel.lastUsedAt = now;
    return { ok: true, channel, ts, nonce: n, payload };
  } catch {
    return { ok: false, code: 'DECRYPT_FAILED' };
  }
}

export function encryptChannelResponse(
  channel: EncryptedChannel,
  ts: number,
  nonce: string,
  payload: unknown
): ServerEncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', channel.encKey, iv);
  const aad = Buffer.from(`${channel.id}|${ts}|${nonce}|resp`, 'utf8');
  cipher.setAAD(aad);
  const plain = JSON.stringify(payload);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    e: 1,
    iv: iv.toString('base64url'),
    d: Buffer.concat([enc, tag]).toString('base64url'),
  };
}

export function sealMediaToken(
  payload: MediaTokenPayload,
  mediaSecretKey: Buffer
): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', mediaSecretKey, iv);
  const json = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `m2.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealMediaToken(
  token: string,
  mediaSecretKey: Buffer
): MediaTokenPayload | null {
  if (!token || !token.startsWith('m2.')) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const encrypted = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', mediaSecretKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString('utf8');
    const parsed = JSON.parse(decrypted);
    if (
      !parsed ||
      typeof parsed.u !== 'string' ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.ua !== 'string' ||
      (parsed.k !== 'image' && parsed.k !== 'video' && parsed.k !== 'pdf')
    ) {
      return null;
    }
    const exp = Number(parsed.exp);
    if (!Number.isFinite(exp) || Date.now() > exp) {
      return null;
    }
    return {
      u: parsed.u,
      k: parsed.k,
      sid: parsed.sid,
      ua: parsed.ua,
      exp,
    };
  } catch {
    return null;
  }
}
