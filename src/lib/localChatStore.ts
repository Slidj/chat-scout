import { getTempMediaDataUrl } from './mediaCache';

export const LOCAL_CHAT_RETENTION_DAYS = 3;
export const LOCAL_CHAT_RETENTION_MS = LOCAL_CHAT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const DB_NAME = 'scout_local_chats';
const STORE_NAME = 'chats';
const DB_VERSION = 1;

const LS_CHATS_FALLBACK_KEY = 'scout_local_chats_fallback_v1';
const LS_TOMBSTONES_KEY = 'scout_deleted_chat_tombstones_v1';
const LS_CATALOG_CACHE_PREFIX = 'scout_catalog_cache_';

export interface LocalChatRecord {
  id: string;
  userId: string;
  title: string;
  modelId: string;
  agentId?: string;
  agentName?: string;
  messages: any[];
  createdAt: string | number;
  updatedAt: string | number;
  expiresAt: string | number;
  syncedToCloud: boolean;
}

// ---------------------------------------------------------------------------
// Automatic Cloud <-> Local Circuit Breaker
// ---------------------------------------------------------------------------
let cloudFailoverUntil = 0;

function isQuotaError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error || '');
  return /(resource-exhausted|quota exceeded|free daily)/i.test(raw);
}

export function isCloudFailoverActive(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  return Date.now() < cloudFailoverUntil;
}

export function getCloudFailoverRetryDelayMs(): number {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 15000;
  }
  return Math.max(5000, cloudFailoverUntil - Date.now());
}

export function tripCloudFailover(error?: unknown): void {
  const cooldownMs = isQuotaError(error) ? 5 * 60 * 1000 : 45 * 1000;
  cloudFailoverUntil = Math.max(cloudFailoverUntil, Date.now() + cooldownMs);
}

export function resetCloudFailover(): void {
  cloudFailoverUntil = 0;
}

// ---------------------------------------------------------------------------
// Reactive Local Subscriber Registry
// ---------------------------------------------------------------------------
type LocalSubscriber = {
  userId: string;
  callback: (chats: LocalChatRecord[]) => void;
};

const localSubscribers = new Set<LocalSubscriber>();

function notifyLocalSubscribers(targetUserId?: string): void {
  if (localSubscribers.size === 0) return;
  const userGroups = new Map<string, LocalSubscriber[]>();
  localSubscribers.forEach((sub) => {
    if (targetUserId && sub.userId !== targetUserId) return;
    const arr = userGroups.get(sub.userId) || [];
    arr.push(sub);
    userGroups.set(sub.userId, arr);
  });

  userGroups.forEach((subs, uid) => {
    void getLocalChatsByUser(uid).then((chats) => {
      subs.forEach((s) => s.callback(chats));
    });
  });
}

export function subscribeLocalChats(
  userId: string,
  callback: (chats: LocalChatRecord[]) => void
): () => void {
  const entry: LocalSubscriber = { userId, callback };
  localSubscribers.add(entry);
  return () => {
    localSubscribers.delete(entry);
  };
}

// ---------------------------------------------------------------------------
// IndexedDB + localStorage Safe Helpers
// ---------------------------------------------------------------------------
function openLocalChatsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('userId', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local chats DB'));
  });
}

function sanitizeLocalMessages(messages: any[]): any[] {
  if (!Array.isArray(messages)) return [];
  return messages.map((msg) => {
    if (!msg || typeof msg !== 'object') return msg;
    const safeAttachments = Array.isArray(msg.attachments)
      ? msg.attachments.map((att: any) => {
          if (!att || typeof att !== 'object') return att;
          // IndexedDB can hold reasonable images & full extractedText safely;
          // cap raw dataUrl at 950KB when localRef already points to mediaCache
          const rawUrl = typeof att.dataUrl === 'string' ? att.dataUrl : '';
          const keepUrl = att.localRef && rawUrl.length > 950000 ? undefined : rawUrl || undefined;
          return {
            ...att,
            ...(keepUrl ? { dataUrl: keepUrl } : { dataUrl: undefined }),
          };
        })
      : undefined;

    return {
      ...msg,
      ...(safeAttachments ? { attachments: safeAttachments } : {}),
    };
  });
}

function readFallbackMap(): Record<string, LocalChatRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LS_CHATS_FALLBACK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeFallbackMap(map: Record<string, LocalChatRecord>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LS_CHATS_FALLBACK_KEY, JSON.stringify(map));
  } catch {}
}

function toTimestamp(val: string | number | undefined): number {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const parsed = new Date(val).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function isExpiredRecord(rec: LocalChatRecord, now = Date.now()): boolean {
  const exp = toTimestamp(rec.expiresAt);
  return exp > 0 && exp < now;
}

export async function saveLocalChat(
  session: Omit<LocalChatRecord, 'expiresAt' | 'syncedToCloud'>,
  syncedToCloud: boolean,
  options?: { silent?: boolean }
): Promise<void> {
  const expiresAt = new Date(Date.now() + LOCAL_CHAT_RETENTION_MS).toISOString();
  const record: LocalChatRecord = {
    ...session,
    messages: sanitizeLocalMessages(session.messages),
    expiresAt,
    syncedToCloud,
  };

  try {
    const db = await openLocalChatsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    // Strip heavy base64 when falling back to 5MB localStorage
    map[record.id] = {
      ...record,
      messages: record.messages.map((m: any) => ({
        ...m,
        attachments: Array.isArray(m.attachments)
          ? m.attachments.map((a: any) => ({
              ...a,
              dataUrl: a?.dataUrl && a.dataUrl.length <= 20000 ? a.dataUrl : undefined,
            }))
          : undefined,
      })),
    };
    writeFallbackMap(map);
  }

  if (!options?.silent) {
    notifyLocalSubscribers(record.userId);
  }
}

export async function getLocalChatsByUser(userId: string): Promise<LocalChatRecord[]> {
  const now = Date.now();
  let items: LocalChatRecord[] = [];

  try {
    const db = await openLocalChatsDb();
    items = await new Promise<LocalChatRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('userId');
      const req = index.getAll(userId);
      req.onsuccess = () => resolve((req.result as LocalChatRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    items = Object.values(map).filter((c) => c && c.userId === userId);
  }

  const tombstones = new Set(getDeletedChatTombstones());
  return items
    .filter((c) => c && !tombstones.has(c.id) && !isExpiredRecord(c, now))
    .sort((a, b) => toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt));
}

export async function getUnsyncedLocalChats(userId: string): Promise<LocalChatRecord[]> {
  const chats = await getLocalChatsByUser(userId);
  return chats.filter((c) => !c.syncedToCloud);
}

export async function markLocalChatSynced(chatId: string): Promise<void> {
  try {
    const db = await openLocalChatsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(chatId);
      getReq.onsuccess = () => {
        const existing = getReq.result as LocalChatRecord | undefined;
        if (existing) {
          store.put({ ...existing, syncedToCloud: true });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    if (map[chatId]) {
      map[chatId] = { ...map[chatId], syncedToCloud: true };
      writeFallbackMap(map);
    }
  }
}

export async function deleteLocalChat(chatId: string, userId?: string): Promise<void> {
  try {
    const db = await openLocalChatsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(chatId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    if (map[chatId]) {
      delete map[chatId];
      writeFallbackMap(map);
    }
  }
  notifyLocalSubscribers(userId);
}

export async function clearLocalUserChats(userId: string): Promise<string[]> {
  const existing = await getLocalChatsByUser(userId);
  const removedIds = existing.map((c) => c.id);

  try {
    const db = await openLocalChatsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of removedIds) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    for (const id of removedIds) {
      delete map[id];
    }
    writeFallbackMap(map);
  }

  notifyLocalSubscribers(userId);
  return removedIds;
}

export async function cleanupExpiredLocalChats(): Promise<number> {
  const now = Date.now();
  let removed = 0;

  try {
    const db = await openLocalChatsDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        const val = cursor.value as LocalChatRecord;
        if (isExpiredRecord(val, now)) {
          cursor.delete();
          removed++;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    const map = readFallbackMap();
    let changed = false;
    for (const [id, rec] of Object.entries(map)) {
      if (!rec || isExpiredRecord(rec, now)) {
        delete map[id];
        removed++;
        changed = true;
      }
    }
    if (changed) writeFallbackMap(map);
  }

  return removed;
}

// ---------------------------------------------------------------------------
// Pending Cloud Deletion Tombstones
// ---------------------------------------------------------------------------
export function getDeletedChatTombstones(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LS_TOMBSTONES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function addDeletedChatTombstones(chatIds: string[]): void {
  if (typeof window === 'undefined' || chatIds.length === 0) return;
  try {
    const existing = new Set(getDeletedChatTombstones());
    chatIds.forEach((id) => {
      if (id) existing.add(id);
    });
    localStorage.setItem(LS_TOMBSTONES_KEY, JSON.stringify(Array.from(existing).slice(-100)));
  } catch {}
}

export function removeDeletedChatTombstone(chatId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const next = getDeletedChatTombstones().filter((id) => id !== chatId);
    localStorage.setItem(LS_TOMBSTONES_KEY, JSON.stringify(next));
  } catch {}
}

// ---------------------------------------------------------------------------
// Catalog Fallback Cache (providers / models / agents)
// ---------------------------------------------------------------------------
export function saveCachedCatalog<T>(key: 'providers' | 'models' | 'agents', items: T[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${LS_CATALOG_CACHE_PREFIX}${key}`, JSON.stringify(items));
  } catch {}
}

export function getCachedCatalog<T>(key: 'providers' | 'models' | 'agents'): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${LS_CATALOG_CACHE_PREFIX}${key}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Hydrate Saved Attachment Images From Local Media Cache For Multi-Turn AI Context
// ---------------------------------------------------------------------------
export async function hydrateMessagesAttachments(messages: any[]): Promise<any[]> {
  if (!Array.isArray(messages) || messages.length === 0) return messages;

  return await Promise.all(
    messages.map(async (msg) => {
      if (!msg || !Array.isArray(msg.attachments) || msg.attachments.length === 0) {
        return msg;
      }

      const hydratedAttachments = await Promise.all(
        msg.attachments.map(async (att: any) => {
          if (!att || att.kind !== 'image' || att.dataUrl || !att.localRef) {
            return att;
          }
          const restoredDataUrl = await getTempMediaDataUrl(att.localRef);
          return restoredDataUrl ? { ...att, dataUrl: restoredDataUrl } : att;
        })
      );

      return {
        ...msg,
        attachments: hydratedAttachments,
      };
    })
  );
}
