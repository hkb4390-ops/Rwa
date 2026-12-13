const HANDSHAKE_PATH = '/api/v1/h';
const GATE_RPC_PATH = '/api/v1/g';
const HKDF_INFO = 'HRRY_RWA_E2EE_V1';

interface ClientChannel {
  id: string;
  encKey: CryptoKey;
  macKey: CryptoKey;
  expiresAt: number;
  skewMs: number;
}

export interface EncryptedRpcHttpResult {
  httpStatus: number;
  data: any;
}

let activeChannel: ClientChannel | null = null;
let inFlightHandshake: Promise<ClientChannel> | null = null;

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const b64 = padded + '='.repeat(padLen);
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomBase64Url(byteLen: number): string {
  const buf = new Uint8Array(byteLen);
  window.crypto.getRandomValues(buf);
  return toBase64Url(buf);
}

function getLocalOrigin(): string {
  return typeof window !== 'undefined' && window.location?.origin
    ? window.location.origin
    : 'http://localhost:3000';
}

function ensureSubtleCrypto(): SubtleCrypto {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error('Secure browser cryptography is unavailable in this environment.');
  }
  return window.crypto.subtle;
}

async function performHandshake(): Promise<ClientChannel> {
  const subtle = ensureSubtleCrypto();
  const encoder = new TextEncoder();

  const clientKp = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  const clientSpki = new Uint8Array(await subtle.exportKey('spki', clientKp.publicKey));
  const clientNonce = randomBase64Url(18);
  const startedAt = Date.now();

  const res = await fetch(`${getLocalOrigin()}${HANDSHAKE_PATH}`, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Portal-Gate': 'h1',
    },
    body: JSON.stringify({
      p: toBase64Url(clientSpki),
      n: clientNonce,
    }),
  });

  if (!res.ok) {
    throw new Error('Unable to establish an encrypted connection to the server.');
  }

  const payload = await res.json().catch(() => null);
  if (!payload?.ok || !payload?.c || !payload?.s) {
    throw new Error('Invalid security handshake response from server.');
  }

  const channelId = String(payload.c);
  const serverSpkiBytes = fromBase64Url(String(payload.s));
  const serverTime = Number(payload.t) || Date.now();
  const ttlMs = Number(payload.ttl) || 20 * 60 * 1000;
  const finishedAt = Date.now();
  const estimatedRttHalf = Math.floor((finishedAt - startedAt) / 2);
  const skewMs = serverTime - (finishedAt - estimatedRttHalf);

  const serverPubKey = await subtle.importKey(
    'spki',
    serverSpkiBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: serverPubKey },
    clientKp.privateKey,
    256
  );

  const hkdfBase = await subtle.importKey('raw', sharedBits, 'HKDF', false, [
    'deriveBits',
  ]);

  const derivedBits = await subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(`${channelId}|${clientNonce}`),
      info: encoder.encode(HKDF_INFO),
    },
    hkdfBase,
    512
  );

  const derivedBytes = new Uint8Array(derivedBits);
  const encRaw = derivedBytes.slice(0, 32);
  const macRaw = derivedBytes.slice(32, 64);

  const [encKey, macKey] = await Promise.all([
    subtle.importKey('raw', encRaw, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]),
    subtle.importKey(
      'raw',
      macRaw,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    ),
  ]);

  const channel: ClientChannel = {
    id: channelId,
    encKey,
    macKey,
    expiresAt: Date.now() + ttlMs - 45_000,
    skewMs,
  };

  activeChannel = channel;
  return channel;
}

async function getActiveChannel(forceRefresh = false): Promise<ClientChannel> {
  if (!forceRefresh && activeChannel && Date.now() < activeChannel.expiresAt) {
    return activeChannel;
  }
  if (forceRefresh) {
    activeChannel = null;
  }
  if (inFlightHandshake) {
    return inFlightHandshake;
  }
  inFlightHandshake = performHandshake().finally(() => {
    inFlightHandshake = null;
  });
  return inFlightHandshake;
}

export function resetEncryptedChannel(): void {
  activeChannel = null;
}

export async function encryptedRpcCall(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<EncryptedRpcHttpResult> {
  const subtle = ensureSubtleCrypto();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  for (let attempt = 0; attempt < 2; attempt++) {
    const channel = await getActiveChannel(attempt > 0);
    const ts = Math.round(Date.now() + channel.skewMs);
    const nonce = randomBase64Url(16);
    const iv = new Uint8Array(new ArrayBuffer(12));
    window.crypto.getRandomValues(iv);

    const plaintext = encoder.encode(JSON.stringify({ a: action, p: payload }));
    const aad = encoder.encode(`${channel.id}|${ts}|${nonce}`);

    const cipherBuf = await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      channel.encKey,
      plaintext
    );

    const ivStr = toBase64Url(iv);
    const ctStr = toBase64Url(new Uint8Array(cipherBuf));
    const macInput = encoder.encode(`${channel.id}|${ts}|${nonce}|${ivStr}|${ctStr}`);
    const sigBuf = await subtle.sign('HMAC', channel.macKey, macInput);
    const sigStr = toBase64Url(new Uint8Array(sigBuf));

    const response = await fetch(`${getLocalOrigin()}${GATE_RPC_PATH}`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-Portal-Gate': 'g1',
      },
      body: JSON.stringify({
        c: channel.id,
        ts,
        n: nonce,
        iv: ivStr,
        ct: ctStr,
        sig: sigStr,
      }),
    });

    const rawJson = await response.json().catch(() => null);
    if (
      attempt === 0 &&
      (response.status === 428 || rawJson?.code === 'CHANNEL_EXPIRED')
    ) {
      resetEncryptedChannel();
      continue;
    }

    if (rawJson?.e === 1 && typeof rawJson.iv === 'string' && typeof rawJson.d === 'string') {
      const respIv = fromBase64Url(rawJson.iv);
      const respCipher = fromBase64Url(rawJson.d);
      const respAad = encoder.encode(`${channel.id}|${ts}|${nonce}|resp`);
      const plainBuf = await subtle.decrypt(
        { name: 'AES-GCM', iv: respIv, additionalData: respAad },
        channel.encKey,
        respCipher
      );
      const parsed = JSON.parse(decoder.decode(plainBuf));
      return {
        httpStatus: response.status,
        data: parsed,
      };
    }

    return {
      httpStatus: response.status,
      data: rawJson,
    };
  }

  throw new Error('Unable to complete encrypted request.');
}
