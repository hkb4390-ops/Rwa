import {
  encryptedRpcCall,
  resetEncryptedChannel,
} from '../security/transportCrypto';
import { sanitizePortalMediaUrl } from '../security/secureMediaGuard';

const BOOKMARKS_STORAGE_KEY = 'hrry_rwa_saved_batch_ids_v2';

export const BRAND_NAME = 'HRRY RWA';
export const BRAND_LOGO_URL = '/assets/aistudio/hrry-logo_20a2e5c1_20a2e5c1.png';
export const BRAND_BANNER_URL = '/assets/aistudio/IMG_20261213_190232_201_787311a5.jpg';
export const TELEGRAM_CHANNEL_URL = 'https://t.me/hrbseb10thallcorse';
export const TELEGRAM_HANDLE = '@hrbseb10thallcorse';
export const YOUTUBE_CHANNEL_URL = 'https://youtube.com/@aaappmaker';
export const YOUTUBE_HANDLE = '@aaappmaker';

export interface StudentProfile {
  id: string;
  verified: boolean;
  name?: string;
  phone?: string;
}

export interface LoginResponse {
  ok: boolean;
  loggedIn: boolean;
  student: StudentProfile;
}

export interface SessionStatusResponse {
  ok: boolean;
  loggedIn: boolean;
  guestAccess?: boolean;
  serviceReady?: boolean;
  student: StudentProfile;
}

export interface BatchItem {
  id: string;
  title: string;
  thumbnail: string;
}

export interface SubjectItem {
  id: string;
  name: string;
  thumbnail: string;
}

export interface ChapterItem {
  id: string;
  name: string;
  thumbnail: string;
}

export interface ConceptItem {
  id: string;
  name: string;
  thumbnail: string;
}

export interface PdfAttachment {
  label: string;
  url: string;
}

export interface LessonItem {
  id: string;
  title: string;
  type: 'video' | 'pdf';
  thumbnail: string;
  duration?: string;
  date?: string;
  pdfs: PdfAttachment[];
}

export interface LiveClassItem {
  id: string;
  title: string;
  thumbnail: string;
  status?: string;
  startsAt?: string;
  pdfs: PdfAttachment[];
}

export interface LiveClassesResponse {
  ok: boolean;
  batchId: string;
  live: LiveClassItem[];
  upcoming: LiveClassItem[];
  recorded: LiveClassItem[];
}

export interface StreamQualityOption {
  quality: string;
  type: 'stream' | 'youtube';
  url?: string;
  youtubeId?: string;
}

export interface StreamResponse {
  ok: boolean;
  title: string;
  isLive: boolean;
  qualities: StreamQualityOption[];
  pdfs: PdfAttachment[];
}

export class PortalRequestError extends Error {
  status: number;
  code?: string;
  needsAccountLink?: boolean;

  constructor(
    message: string,
    status = 500,
    code?: string,
    needsAccountLink = false
  ) {
    super(message);
    this.name = 'PortalRequestError';
    this.status = status;
    this.code = code;
    this.needsAccountLink = needsAccountLink;
  }
}

let sessionAuthenticated = false;

type UnauthorizedHandler = () => void;
let unauthorizedHandlers: UnauthorizedHandler[] = [];

export function onUnauthorized(handler: UnauthorizedHandler): () => void {
  unauthorizedHandlers.push(handler);
  return () => {
    unauthorizedHandlers = unauthorizedHandlers.filter((h) => h !== handler);
  };
}

export function setSessionAuthenticated(authenticated: boolean): void {
  sessionAuthenticated = Boolean(authenticated);
}

export function isSessionAuthenticated(): boolean {
  return sessionAuthenticated;
}

function notifyUnauthorized(): void {
  setSessionAuthenticated(false);
  unauthorizedHandlers.forEach((handler) => handler());
}

export function resolveMediaUrl(raw?: string | null): string {
  return sanitizePortalMediaUrl(raw);
}

function normalizePdfs(raw: unknown): PdfAttachment[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PdfAttachment[] = [];
  raw.forEach((item: any, idx: number) => {
    if (!item || typeof item !== 'object') return;
    const url = resolveMediaUrl(item.url);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({
      label: String(item.label || `Class Notes ${idx + 1}`).trim(),
      url,
    });
  });
  return out;
}

export function normalizePhoneInput(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length === 10) {
    return digits;
  }
  return trimmed;
}

const inFlightRpcRequests = new Map<string, Promise<unknown>>();

async function executeRpc<T>(
  action: string,
  params: Record<string, unknown>,
  isRetryable: boolean
): Promise<T> {
  const maxAttempts = isRetryable ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let result: { httpStatus: number; data: any };
    try {
      result = await encryptedRpcCall(action, params);
    } catch (err: any) {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 320 + Math.floor(Math.random() * 200)));
        continue;
      }
      throw new PortalRequestError(
        err?.message || 'Unable to reach the service. Please check your connection and try again.',
        0
      );
    }

    const { httpStatus, data } = result;
    if (
      attempt < maxAttempts &&
      (httpStatus === 429 || httpStatus === 502 || httpStatus === 503)
    ) {
      await new Promise((r) => setTimeout(r, 380 + Math.floor(Math.random() * 260)));
      continue;
    }

    if (!data || typeof data !== 'object') {
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300));
        continue;
      }
      throw new PortalRequestError(
        'Connection was interrupted while contacting the server. Please reload and try again.',
        httpStatus || 502
      );
    }

    if (httpStatus === 401 || data?.code === 'LOGIN_REQUIRED') {
      if (sessionAuthenticated) {
        notifyUnauthorized();
      }
      throw new PortalRequestError(
        data?.message || 'Session expired. Please sign in again.',
        401,
        'LOGIN_REQUIRED'
      );
    }

    if (data?.code === 'SERVICE_UNCONFIGURED' || data?.needsAccountLink) {
      throw new PortalRequestError(
        typeof data?.message === 'string' && data.message.trim()
          ? data.message.trim()
          : 'Connect an RWA account once from Profile to unlock live batches.',
        200,
        'SERVICE_UNCONFIGURED',
        true
      );
    }

    if (httpStatus >= 400 || data?.ok === false) {
      const friendlyMessage =
        typeof data?.message === 'string' && data.message.trim()
          ? data.message.trim()
          : 'Unable to load content. Please try again.';
      throw new PortalRequestError(friendlyMessage, httpStatus || 400, data?.code);
    }

    return data as T;
  }

  throw new PortalRequestError('Unable to load content. Please try again.', 502);
}

async function rpcRequest<T>(
  action: string,
  params: Record<string, unknown> = {},
  options: { dedupe?: boolean } = {}
): Promise<T> {
  const { dedupe = true } = options;
  if (dedupe) {
    const key = `${sessionAuthenticated ? 'auth' : 'guest'}:${action}:${JSON.stringify(params)}`;
    const existing = inFlightRpcRequests.get(key);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = executeRpc<T>(action, params, true).finally(() => {
      inFlightRpcRequests.delete(key);
    });
    inFlightRpcRequests.set(key, promise);
    return promise;
  }

  return executeRpc<T>(action, params, false);
}

// ============================================================================
// SESSION & AUTHENTICATION (ENCRYPTED ECDH RPC + HTTPONLY SESSION COOKIE)
// ============================================================================

export async function verifyStudentLogin(
  phone: string,
  password: string
): Promise<LoginResponse> {
  const cleanedPhone = normalizePhoneInput(phone);
  const res = await rpcRequest<any>(
    'auth.login',
    { phone: cleanedPhone, password },
    { dedupe: false }
  );

  if (!res?.ok || !res?.loggedIn) {
    throw new PortalRequestError(
      res?.message || 'Invalid mobile number or password. Please try again.',
      401
    );
  }

  setSessionAuthenticated(true);

  return {
    ok: true,
    loggedIn: true,
    student: {
      id: String(res?.student?.id || cleanedPhone),
      verified: Boolean(res?.student?.verified ?? true),
      name: typeof res?.student?.name === 'string' ? res.student.name : undefined,
      phone: typeof res?.student?.phone === 'string' ? res.student.phone : cleanedPhone,
    },
  };
}

export async function fetchSessionStatus(): Promise<SessionStatusResponse> {
  try {
    const { httpStatus, data } = await encryptedRpcCall('auth.status', {});
    if (httpStatus === 401 || data?.code === 'LOGIN_REQUIRED') {
      setSessionAuthenticated(false);
      return {
        ok: true,
        loggedIn: false,
        guestAccess: true,
        student: { id: 'guest', verified: true, name: 'Student' },
      };
    }

    if (!data?.ok) {
      return {
        ok: true,
        loggedIn: sessionAuthenticated,
        guestAccess: !sessionAuthenticated,
        student: {
          id: sessionAuthenticated ? 'student' : 'guest',
          verified: true,
          name: 'Student',
        },
      };
    }

    const loggedIn = Boolean(data?.loggedIn);
    setSessionAuthenticated(loggedIn);

    return {
      ok: true,
      loggedIn,
      guestAccess: Boolean(data?.guestAccess ?? !loggedIn),
      serviceReady: Boolean(data?.serviceReady),
      student: {
        id: String(data?.student?.id || 'guest'),
        verified: Boolean(data?.student?.verified ?? true),
        name: typeof data?.student?.name === 'string' ? data.student.name : 'Student',
        phone: typeof data?.student?.phone === 'string' ? data.student.phone : undefined,
      },
    };
  } catch {
    return {
      ok: true,
      loggedIn: sessionAuthenticated,
      guestAccess: !sessionAuthenticated,
      student: {
        id: sessionAuthenticated ? 'student' : 'guest',
        verified: true,
        name: 'Student',
      },
    };
  }
}

export async function logoutSession(): Promise<void> {
  try {
    await encryptedRpcCall('auth.logout', {});
  } catch {
    // Clear client state even if server call fails
  } finally {
    setSessionAuthenticated(false);
    resetEncryptedChannel();
  }
}

// ============================================================================
// BATCHES & COURSE HIERARCHY (ENCRYPTED OVER ECDH + AES-256-GCM)
// ============================================================================

export async function fetchBatches(): Promise<BatchItem[]> {
  const res = await rpcRequest<any>('portal.batches', {});
  const list: any[] = Array.isArray(res?.batches) ? res.batches : [];
  return list.map((b) => ({
    id: String(b?.id ?? ''),
    title: String(b?.title ?? 'Untitled Batch'),
    thumbnail: resolveMediaUrl(b?.thumbnail),
  }));
}

export async function fetchSubjects(batchId: string): Promise<SubjectItem[]> {
  const res = await rpcRequest<any>('portal.subjects', { batchId });
  const list: any[] = Array.isArray(res?.subjects) ? res.subjects : [];
  return list.map((s) => ({
    id: String(s?.id ?? ''),
    name: String(s?.name ?? 'Untitled Subject'),
    thumbnail: resolveMediaUrl(s?.thumbnail),
  }));
}

export async function fetchChapters(
  batchId: string,
  subjectId: string
): Promise<ChapterItem[]> {
  const res = await rpcRequest<any>('portal.chapters', { batchId, subjectId });
  const list: any[] = Array.isArray(res?.chapters) ? res.chapters : [];
  return list.map((c) => ({
    id: String(c?.id ?? ''),
    name: String(c?.name ?? 'Untitled Chapter'),
    thumbnail: resolveMediaUrl(c?.thumbnail),
  }));
}

export async function fetchConcepts(
  batchId: string,
  subjectId: string,
  chapterId: string
): Promise<ConceptItem[]> {
  const res = await rpcRequest<any>('portal.concepts', {
    batchId,
    subjectId,
    chapterId,
  });
  const list: any[] = Array.isArray(res?.concepts) ? res.concepts : [];
  return list.map((c) => ({
    id: String(c?.id ?? ''),
    name: String(c?.name ?? 'Untitled Folder'),
    thumbnail: resolveMediaUrl(c?.thumbnail),
  }));
}

export async function fetchLessons(
  batchId: string,
  subjectId: string,
  chapterId: string,
  conceptId?: string
): Promise<LessonItem[]> {
  const res = await rpcRequest<any>('portal.lessons', {
    batchId,
    subjectId,
    chapterId,
    conceptId: conceptId || undefined,
  });
  const list: any[] = Array.isArray(res?.lessons) ? res.lessons : [];
  return list.map((item) => {
    const type: 'video' | 'pdf' =
      String(item?.type || '').toLowerCase() === 'pdf' ? 'pdf' : 'video';
    return {
      id: String(item?.id ?? ''),
      title: String(item?.title ?? 'Untitled Lesson'),
      type,
      thumbnail: resolveMediaUrl(item?.thumbnail),
      duration: item?.duration ? String(item.duration) : undefined,
      date: item?.date ? String(item.date) : undefined,
      pdfs: normalizePdfs(item?.pdfs),
    };
  });
}

export async function fetchLiveClasses(batchId: string): Promise<LiveClassesResponse> {
  const res = await rpcRequest<any>('portal.live', { batchId });

  const mapLiveItem = (item: any, defaultStatus: string): LiveClassItem => ({
    id: String(item?.id ?? ''),
    title: String(item?.title ?? 'Live Session'),
    thumbnail: resolveMediaUrl(item?.thumbnail),
    status: item?.status ? String(item.status) : defaultStatus,
    startsAt: item?.startsAt ? String(item.startsAt) : undefined,
    pdfs: normalizePdfs(item?.pdfs),
  });

  return {
    ok: Boolean(res?.ok ?? true),
    batchId: String(res?.batchId ?? batchId),
    live: Array.isArray(res?.live) ? res.live.map((i: any) => mapLiveItem(i, 'live')) : [],
    upcoming: Array.isArray(res?.upcoming)
      ? res.upcoming.map((i: any) => mapLiveItem(i, 'upcoming'))
      : [],
    recorded: Array.isArray(res?.recorded)
      ? res.recorded.map((i: any) => mapLiveItem(i, 'recorded'))
      : [],
  };
}

export async function fetchStreamDetails(
  batchId: string,
  lessonId: string,
  isLive: boolean
): Promise<StreamResponse> {
  const res = await rpcRequest<any>('portal.stream', {
    batchId,
    lessonId,
    isLive: isLive ? 1 : 0,
  });

  const rawQualities: any[] = Array.isArray(res?.qualities) ? res.qualities : [];
  const qualities: StreamQualityOption[] = rawQualities
    .map((q) => {
      const qType: 'stream' | 'youtube' =
        String(q?.type || '').toLowerCase() === 'youtube' ? 'youtube' : 'stream';
      return {
        quality: String(q?.quality || 'Auto'),
        type: qType,
        url: q?.url ? resolveMediaUrl(q.url) : undefined,
        youtubeId: q?.youtubeId ? String(q.youtubeId).trim() : undefined,
      };
    })
    .filter((q) => (q.type === 'youtube' ? Boolean(q.youtubeId) : Boolean(q.url)));

  return {
    ok: Boolean(res?.ok ?? true),
    title: String(res?.title ?? 'Class Video'),
    isLive: Boolean(res?.isLive ?? isLive),
    qualities,
    pdfs: normalizePdfs(res?.pdfs),
  };
}

export async function fetchPdfBlob(pdfUrl: string): Promise<Blob> {
  const resolved = resolveMediaUrl(pdfUrl);
  if (!resolved) {
    throw new PortalRequestError('Document link is unavailable.', 400);
  }

  const res = await fetch(resolved, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      Accept: 'application/pdf',
    },
  });
  if (res.status === 401) {
    if (sessionAuthenticated) {
      notifyUnauthorized();
    }
    throw new PortalRequestError(
      'Document access expired. Please reload and try again.',
      401,
      'LOGIN_REQUIRED'
    );
  }
  if (!res.ok) {
    throw new PortalRequestError('Unable to load the PDF document. Please try again.', res.status);
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    throw new PortalRequestError(
      'Unable to load the PDF document. Please reload and try again.',
      502
    );
  }
  return await res.blob();
}

// ============================================================================
// LOCAL BOOKMARKS (My Batches — non-sensitive UI preference only)
// ============================================================================

export function getBookmarkedBatchIds(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.map((id) => String(id ?? '').trim()).filter(Boolean))
    );
  } catch {
    return [];
  }
}

export function toggleBookmarkedBatchId(batchId: string): string[] {
  const id = String(batchId);
  const current = getBookmarkedBatchIds();
  const next = current.includes(id) ? current.filter((item) => item !== id) : [id, ...current];
  try {
    window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}
