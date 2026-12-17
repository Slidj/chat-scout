import { 
  collection, getDocs, getDoc, doc, setDoc, deleteDoc, addDoc, 
  onSnapshot, query, orderBy, limit, increment, Unsubscribe, where,
  writeBatch, getCountFromServer, runTransaction
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { Provider, AiModel, Agent } from '../types';
import {
  addDeletedChatTombstones,
  cleanupExpiredLocalChats,
  clearLocalUserChats,
  deleteLocalChat,
  getCachedCatalog,
  getCloudFailoverRetryDelayMs,
  getDeletedChatTombstones,
  getLocalChatsByUser,
  getUnsyncedLocalChats,
  isCloudFailoverActive,
  LocalChatRecord,
  markLocalChatSynced,
  removeDeletedChatTombstone,
  resetCloudFailover,
  saveCachedCatalog,
  saveLocalChat,
  subscribeLocalChats,
  tripCloudFailover,
} from './localChatStore';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Sanitizes object prior to Firestore write by removing keys with `undefined` values.
 * Firestore setDoc/updateDoc throws unsupported field value error if any value is `undefined`.
 */
export function sanitizeForFirestore<T extends Record<string, any>>(data: T): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined) {
      if (value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
        clean[key] = sanitizeForFirestore(value);
      } else if (Array.isArray(value)) {
        clean[key] = value
          .filter(item => item !== undefined)
          .map(item =>
            item !== null && typeof item === 'object' && !Array.isArray(item) && !(item instanceof Date)
              ? sanitizeForFirestore(item)
              : item
          );
      } else {
        clean[key] = value;
      }
    }
  }
  return clean;
}

export const getProviders = async (): Promise<Provider[]> => {
  const cached = getCachedCatalog<Provider>('providers');
  if (isCloudFailoverActive() && cached.length > 0) {
    return cached;
  }
  try {
    const snapshot = await getDocs(collection(db, 'providers'));
    const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Provider));
    resetCloudFailover();
    saveCachedCatalog('providers', list);
    return list;
  } catch (err) {
    tripCloudFailover(err);
    if (cached.length > 0) return cached;
    throw err;
  }
};

export const getModels = async (): Promise<AiModel[]> => {
  const cached = getCachedCatalog<AiModel>('models');
  if (isCloudFailoverActive() && cached.length > 0) {
    return cached;
  }
  try {
    const snapshot = await getDocs(collection(db, 'models'));
    const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as AiModel));
    resetCloudFailover();
    saveCachedCatalog('models', list);
    return list;
  } catch (err) {
    tripCloudFailover(err);
    if (cached.length > 0) return cached;
    throw err;
  }
};

export const saveProvider = async (provider: Omit<Provider, 'id'>) => {
  const docRef = await addDoc(collection(db, 'providers'), provider);
  return { ...provider, id: docRef.id } as Provider;
};

export const updateProvider = async (provider: Provider) => {
  const { id, ...data } = provider;
  await setDoc(doc(db, 'providers', id), data);
};

export const deleteProvider = async (id: string) => {
  await deleteDoc(doc(db, 'providers', id));
};

export const saveModel = async (model: Omit<AiModel, 'id'>) => {
  const clean = sanitizeForFirestore(model);
  const docRef = await addDoc(collection(db, 'models'), clean);
  return { ...clean, id: docRef.id } as AiModel;
};

export const updateModel = async (model: AiModel) => {
  const { id, ...data } = model;
  await setDoc(doc(db, 'models', id), sanitizeForFirestore(data));
};

export const deleteModel = async (id: string) => {
  await deleteDoc(doc(db, 'models', id));
};

export interface AppUser {
  id: string;
  telegramId?: number;
  firstName?: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  lastActive: string;
  firstSeen: string;
  totalQueries?: number;
  lastModelUsed?: string;
  platform?: string;
  isBlocked?: boolean;
  blockedAt?: string;
  blockedReason?: string;
}

export interface ActivityEvent {
  id?: string;
  type: 'visit' | 'query' | 'model_change' | 'admin_action' | 'topup_request' | 'coupon_sent';
  description: string;
  timestamp: string;
  user?: string;
  userId?: string;
  details?: any;
}

export interface QueryLog {
  id?: string;
  userId: string;
  userName: string;
  modelId: string;
  promptSnippet?: string;
  timestamp: string;
  durationMs: number;
  status: 'success' | 'error';
  errorMessage?: string;
}

export const getOrInitClientId = (): string => {
  let id = localStorage.getItem('app_client_uid');
  if (!id) {
    id = 'user_' + Math.random().toString(36).substring(2, 10);
    localStorage.setItem('app_client_uid', id);
  }
  return id;
};

export interface UserSessionAccessResult {
  allowed: boolean;
  isNewUser: boolean;
  limitReached: boolean;
  limitMessage?: string;
  maxNewUsers?: number;
  acceptedNewUsers?: number;
}

const KNOWN_REGISTERED_KEY_PREFIX = 'app_known_registered_uid_';

function isTransactionContentionError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code.includes('aborted') ||
    code.includes('failed-precondition') ||
    msg.includes('aborted') ||
    msg.includes('contention') ||
    msg.includes('transaction')
  );
}

export const trackUserSession = async (
  user?: any,
  options?: { bypassNewUserLimit?: boolean }
): Promise<UserSessionAccessResult> => {
  const isTg = !!user?.id;
  const userId = isTg ? String(user.id) : getOrInitClientId();
  const userRef = doc(db, 'users', userId);
  const controlRef = doc(db, 'settings', 'onboarding');
  const bypassLimit = Boolean(options?.bypassNewUserLimit);
  const now = new Date().toISOString();

  const baseProfile: Partial<AppUser> = {
    id: userId,
    lastActive: now,
    platform: (window as any)?.Telegram?.WebApp?.platform || (isTg ? 'telegram' : 'web')
  };

  if (isTg) {
    baseProfile.telegramId = user.id;
    if (user.first_name) baseProfile.firstName = user.first_name;
    if (user.last_name) baseProfile.lastName = user.last_name;
    if (user.username) baseProfile.username = user.username;
    if (user.photo_url) baseProfile.photoUrl = user.photo_url;
  } else {
    baseProfile.firstName = 'Web User';
    baseProfile.username = userId.slice(0, 8);
  }

  const MAX_CONTENTION_ATTEMPTS = 5;
  for (let attempt = 0; attempt < MAX_CONTENTION_ATTEMPTS; attempt++) {
    try {
      const result = await runTransaction(db, async (tx): Promise<UserSessionAccessResult> => {
        const userSnap = await tx.get(userRef);

        // Existing users in DB are NEVER affected by the new-user onboarding limit
        if (userSnap.exists()) {
          tx.set(userRef, sanitizeForFirestore(baseProfile), { merge: true });
          return {
            allowed: true,
            isNewUser: false,
            limitReached: false,
          };
        }

        const controlSnap = await tx.get(controlRef);
        const controlData = controlSnap.exists()
          ? (controlSnap.data() as Partial<NewUserControlSettings>)
          : {};
        const maxNewUsers = Math.max(0, Math.floor(Number(controlData.maxNewUsers || 0) || 0));
        const acceptedNewUsers = Math.max(0, Math.floor(Number(controlData.acceptedNewUsers || 0) || 0));
        const customText = typeof controlData.limitText === 'string' ? controlData.limitText.trim() : '';
        const limitMessage = customText || DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText;

        if (!bypassLimit && maxNewUsers > 0 && acceptedNewUsers >= maxNewUsers) {
          // Do NOT create users/{userId} doc so rejected users remain non-registered
          return {
            allowed: false,
            isNewUser: true,
            limitReached: true,
            limitMessage,
            maxNewUsers,
            acceptedNewUsers,
          };
        }

        tx.set(userRef, sanitizeForFirestore({
          firstSeen: now,
          totalQueries: 0,
          isBlocked: false,
          ...baseProfile
        }));

        let nextAccepted = acceptedNewUsers;
        if (!bypassLimit && maxNewUsers > 0) {
          nextAccepted = acceptedNewUsers + 1;
          tx.set(controlRef, sanitizeForFirestore({
            maxNewUsers,
            acceptedNewUsers: nextAccepted,
            limitText: controlData.limitText ?? DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText,
          }), { merge: true });
        }

        return {
          allowed: true,
          isNewUser: true,
          limitReached: false,
          maxNewUsers,
          acceptedNewUsers: nextAccepted,
        };
      });

      if (!result.allowed) {
        return result;
      }

      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(`${KNOWN_REGISTERED_KEY_PREFIX}${userId}`, '1');
        } catch {}
      }

      // Log active session event only for admitted users
      await writeCappedActivityEvent({
        type: 'visit',
        description: `Активна сесія: ${isTg ? (user.first_name || user.username || user.id) : 'Web відвідувач'}`,
        user: isTg ? (user.first_name || `@${user.username}`) : 'Web User',
        userId,
        timestamp: now
      }).catch(() => {});

      return result;
    } catch (err) {
      if (isTransactionContentionError(err) && attempt < MAX_CONTENTION_ATTEMPTS - 1) {
        const jitterMs = 80 + Math.floor(Math.random() * 160) * (attempt + 1);
        await new Promise((r) => setTimeout(r, jitterMs));
        continue;
      }
      console.warn('Could not track user session:', err);
      return {
        allowed: true,
        isNewUser: false,
        limitReached: false,
      };
    }
  }

  return {
    allowed: true,
    isNewUser: false,
    limitReached: false,
  };
};

export const deleteUser = async (userId: string) => {
  try {
    await deleteDoc(doc(db, 'users', userId));
    await writeCappedActivityEvent({
      type: 'admin_action',
      description: `Видалено користувача ID: ${userId}`,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error('Error deleting user:', err);
    throw err;
  }
};

export const toggleBlockUser = async (userId: string, isBlocked: boolean, reason?: string) => {
  try {
    const userRef = doc(db, 'users', userId);
    const now = new Date().toISOString();
    await setDoc(userRef, {
      isBlocked,
      blockedAt: isBlocked ? now : null,
      blockedReason: isBlocked ? (reason || 'Обмеження доступу за рішенням адміністрації') : null
    }, { merge: true });

    await writeCappedActivityEvent({
      type: 'admin_action',
      description: isBlocked ? `Заблоковано користувача ${userId}` : `Розблоковано користувача ${userId}`,
      timestamp: now
    });
  } catch (err) {
    console.error('Error toggling block on user:', err);
    throw err;
  }
};

export const subscribeToCurrentUser = (userId: string, callback: (user: AppUser | null) => void): Unsubscribe => {
  const userRef = doc(db, 'users', userId);
  return onSnapshot(userRef, (docSnap) => {
    if (docSnap.exists()) {
      callback({ id: docSnap.id, ...docSnap.data() } as AppUser);
    } else {
      callback(null);
    }
  }, (err) => {
    console.warn('Current user subscription error:', err);
  });
};

export const logQueryEvent = async (data: {
  userId: string;
  userName: string;
  modelId: string;
  promptSnippet?: string;
  durationMs: number;
  status: 'success' | 'error';
  errorMessage?: string;
}) => {
  try {
    const now = new Date().toISOString();
    
    // 1. Add query record & prune expired (> 31 days) / excess records
    await addDoc(collection(db, 'queries'), sanitizeForFirestore({
      ...data,
      timestamp: now
    }));
    void pruneOldQueries();

    // 2. Add capped activity record
    const statusText = data.status === 'success' ? 'успішно' : 'помилка';
    await writeCappedActivityEvent({
      type: 'query',
      description: `Запит до ${data.modelId} (${statusText}, ${data.durationMs}мс)`,
      user: data.userName || 'Користувач',
      userId: data.userId,
      timestamp: now
    });

    // 3. Increment user stats
    const userRef = doc(db, 'users', data.userId);
    await setDoc(userRef, {
      totalQueries: increment(1),
      lastActive: now,
      lastModelUsed: data.modelId
    }, { merge: true });
  } catch (err) {
    console.warn('Error logging query event:', err);
  }
};

export const getUsers = async (): Promise<AppUser[]> => {
  try {
    const snapshot = await getDocs(collection(db, 'users'));
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as AppUser));
  } catch (e) {
    console.error('Error fetching users:', e);
    return [];
  }
};

export const QUERY_RETENTION_DAYS = 31;
export const QUERY_RETENTION_MS = QUERY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_QUERY_LOG_ENTRIES = 2500;
let activeQueryPrunePromise: Promise<void> | null = null;

export const pruneOldQueries = async (
  retentionMs = QUERY_RETENTION_MS,
  maxEntries = MAX_QUERY_LOG_ENTRIES
): Promise<void> => {
  if (activeQueryPrunePromise) return activeQueryPrunePromise;

  activeQueryPrunePromise = (async () => {
    try {
      const queriesCol = collection(db, 'queries');
      const cutoffIso = new Date(Date.now() - retentionMs).toISOString();

      // 1. Delete query records older than the 31-day monthly window
      for (let round = 0; round < 5; round++) {
        const expiredSnap = await getDocs(
          query(
            queriesCol,
            where('timestamp', '<', cutoffIso),
            orderBy('timestamp', 'asc'),
            limit(400)
          )
        );
        if (expiredSnap.empty) break;

        const batch = writeBatch(db);
        expiredSnap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
        await batch.commit();
        if (expiredSnap.size < 400) break;
      }

      // 2. Enforce safety ceiling within the monthly window
      const countSnap = await getCountFromServer(queriesCol);
      let excess = countSnap.data().count - maxEntries;
      if (excess <= 0) return;

      for (let round = 0; round < 5 && excess > 0; round++) {
        const batchSize = Math.min(excess, 400);
        const oldestSnap = await getDocs(
          query(queriesCol, orderBy('timestamp', 'asc'), limit(batchSize))
        );
        if (oldestSnap.empty) break;

        const batch = writeBatch(db);
        oldestSnap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
        await batch.commit();
        excess -= oldestSnap.size;
      }
    } catch (err) {
      console.warn('Query pruning skipped:', err);
    } finally {
      activeQueryPrunePromise = null;
    }
  })();

  return activeQueryPrunePromise;
};

export const getQueries = async (): Promise<QueryLog[]> => {
  try {
    void pruneOldQueries();
    const cutoffIso = new Date(Date.now() - QUERY_RETENTION_MS).toISOString();
    const q = query(
      collection(db, 'queries'),
      where('timestamp', '>=', cutoffIso),
      orderBy('timestamp', 'desc'),
      limit(MAX_QUERY_LOG_ENTRIES)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as QueryLog));
  } catch (e) {
    console.error('Error fetching queries:', e);
    return [];
  }
};

export const MAX_ACTIVITY_LOG_ENTRIES = 30;
let activePrunePromise: Promise<void> | null = null;

export const pruneOldActivities = async (maxEntries = MAX_ACTIVITY_LOG_ENTRIES): Promise<void> => {
  if (activePrunePromise) return activePrunePromise;

  activePrunePromise = (async () => {
    try {
      const activityCol = collection(db, 'activity');
      const countSnap = await getCountFromServer(activityCol);
      let excess = countSnap.data().count - maxEntries;
      if (excess <= 0) return;

      for (let round = 0; round < 5 && excess > 0; round++) {
        const batchSize = Math.min(excess, 400);
        let oldestSnap = await getDocs(
          query(activityCol, orderBy('timestamp', 'asc'), limit(batchSize))
        );

        // Fallback if legacy documents are missing timestamp field
        if (oldestSnap.empty) {
          oldestSnap = await getDocs(query(activityCol, limit(batchSize)));
        }
        if (oldestSnap.empty) break;

        const batch = writeBatch(db);
        oldestSnap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
        await batch.commit();
        excess -= oldestSnap.size;
      }
    } catch (err) {
      console.warn('Activity pruning skipped:', err);
    } finally {
      activePrunePromise = null;
    }
  })();

  return activePrunePromise;
};

const writeCappedActivityEvent = async (
  event: Omit<ActivityEvent, 'id' | 'timestamp'> & { timestamp?: string }
) => {
  const payload = sanitizeForFirestore({
    ...event,
    timestamp: event.timestamp || new Date().toISOString()
  });
  await addDoc(collection(db, 'activity'), payload);
  void pruneOldActivities(MAX_ACTIVITY_LOG_ENTRIES);
};

export const logActivityEvent = async (event: Omit<ActivityEvent, 'id' | 'timestamp'>) => {
  try {
    await writeCappedActivityEvent(event);
  } catch (err) {
    console.warn('Activity logging skipped:', err);
  }
};

export const getRecentActivities = async (): Promise<ActivityEvent[]> => {
  try {
    void pruneOldActivities(MAX_ACTIVITY_LOG_ENTRIES);
    const q = query(
      collection(db, 'activity'),
      orderBy('timestamp', 'desc'),
      limit(MAX_ACTIVITY_LOG_ENTRIES)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ActivityEvent));
  } catch (e) {
    return [];
  }
};

// -------------------------------------------------------------
// Real-time Subscriptions (Live updating!)
// -------------------------------------------------------------
export const subscribeToUsers = (callback: (users: AppUser[]) => void): Unsubscribe => {
  return onSnapshot(collection(db, 'users'), (snapshot) => {
    const users = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as AppUser));
    users.sort((a, b) => new Date(b.lastActive || 0).getTime() - new Date(a.lastActive || 0).getTime());
    callback(users);
  }, (err) => {
    console.warn('Users subscription error:', err);
  });
};

export const subscribeToQueries = (callback: (queries: QueryLog[]) => void): Unsubscribe => {
  const cutoffIso = new Date(Date.now() - QUERY_RETENTION_MS).toISOString();
  const q = query(
    collection(db, 'queries'),
    where('timestamp', '>=', cutoffIso),
    orderBy('timestamp', 'desc'),
    limit(MAX_QUERY_LOG_ENTRIES)
  );
  return onSnapshot(q, (snapshot) => {
    const queries = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as QueryLog));
    callback(queries);
  }, (err) => {
    console.warn('Queries subscription error:', err);
  });
};

export const subscribeToActivities = (callback: (events: ActivityEvent[]) => void): Unsubscribe => {
  const q = query(
    collection(db, 'activity'),
    orderBy('timestamp', 'desc'),
    limit(MAX_ACTIVITY_LOG_ENTRIES)
  );
  return onSnapshot(q, (snapshot) => {
    const events = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ActivityEvent));
    callback(events);
  }, (err) => {
    console.warn('Activities subscription error:', err);
  });
};

// -------------------------------------------------------------
// Chat History Persistence & Auto-Cleanup (Retention: 3 days)
// -------------------------------------------------------------
export interface ChatSession {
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
}

export const CHAT_RETENTION_DAYS = 3;
export const CHAT_RETENTION_MS = CHAT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/**
 * Strips any oversized inline base64 data (>120KB) from messages before writing to Firestore
 * so documents always stay safely below Firestore's 1MB limit while keeping URLs and tiny thumbnails.
 */
function sanitizeMessagesForFirestore(messages: any[]): any[] {
  if (!Array.isArray(messages)) return [];
  return messages.map((msg) => {
    if (!msg || typeof msg !== 'object') return msg;
    let safeText = typeof msg.text === 'string' ? msg.text : '';
    // Strip accidental huge inline data:image/video base64 blocks in raw markdown text
    if (safeText.length > 80000 && /data:(?:image|video)\/[^;]+;base64,/i.test(safeText)) {
      safeText = safeText.replace(/!\[([^\]]*)\]\(data:(?:image|video)\/[^)]+\)/gi, '[$1: збережено локально]');
      safeText = safeText.replace(/data:(?:image|video)\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{1000,}/gi, '[медіа збережено локально]');
    }

    const safeMediaItems = Array.isArray(msg.mediaItems)
      ? msg.mediaItems.map((item: any) => {
          if (!item || typeof item !== 'object') return item;
          const urlStr = typeof item.url === 'string' ? item.url : '';
          // Drop oversized data URLs from Firestore doc (full version lives in IndexedDB via localRef)
          const safeUrl = urlStr.startsWith('data:') && urlStr.length > 90000 ? '' : urlStr;
          return {
            ...item,
            url: safeUrl
          };
        })
      : undefined;

    const safeAttachments = Array.isArray(msg.attachments)
      ? msg.attachments.map((att: any) => {
          if (!att || typeof att !== 'object') return att;
          const rawDataUrl = typeof att.dataUrl === 'string' ? att.dataUrl : '';
          const safeDataUrl = rawDataUrl.length <= 45000 ? rawDataUrl : undefined;
          const rawExtracted = typeof att.extractedText === 'string' ? att.extractedText : '';
          const safeExtractedText = rawExtracted
            ? (rawExtracted.length > 8000 ? `${rawExtracted.slice(0, 8000)}\n[...скорочено в історії]` : rawExtracted)
            : undefined;
          return {
            id: att.id,
            kind: att.kind,
            name: att.name,
            mimeType: att.mimeType,
            size: att.size,
            ...(att.localRef ? { localRef: att.localRef } : {}),
            ...(safeDataUrl ? { dataUrl: safeDataUrl } : {}),
            ...(safeExtractedText ? { extractedText: safeExtractedText } : {}),
            ...(att.note ? { note: att.note } : {})
          };
        })
      : undefined;

    return {
      ...msg,
      text: safeText,
      ...(safeMediaItems ? { mediaItems: safeMediaItems } : {}),
      ...(safeAttachments ? { attachments: safeAttachments } : {})
    };
  });
}

function toTimeMs(val: string | number | undefined): number {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const ms = new Date(val).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function mergeCloudAndLocalChats(
  cloudChats: ChatSession[],
  localChats: LocalChatRecord[],
  tombstones: Set<string>
): ChatSession[] {
  const merged = new Map<string, ChatSession>();

  for (const chat of cloudChats) {
    if (!chat?.id || tombstones.has(chat.id)) continue;
    merged.set(chat.id, chat);
  }

  for (const local of localChats) {
    if (!local?.id || tombstones.has(local.id)) continue;
    const cloud = merged.get(local.id);
    if (!cloud) {
      merged.set(local.id, local);
      continue;
    }
    const localMs = toTimeMs(local.updatedAt);
    const cloudMs = toTimeMs(cloud.updatedAt);
    // Keep richer local copy (full attachments/context) when local is unsynced, newer, or same timestamp
    if (!local.syncedToCloud || localMs >= cloudMs) {
      merged.set(local.id, local);
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => toTimeMs(b.updatedAt) - toTimeMs(a.updatedAt)
  );
}

let activeCloudSyncPromise: Promise<void> | null = null;

async function syncPendingCloudChats(userId: string): Promise<void> {
  if (activeCloudSyncPromise || isCloudFailoverActive()) return;

  activeCloudSyncPromise = (async () => {
    try {
      // 1. Flush pending deletions first
      const tombstones = getDeletedChatTombstones();
      for (const chatId of tombstones) {
        if (isCloudFailoverActive()) return;
        try {
          await deleteDoc(doc(db, 'chats', chatId));
          removeDeletedChatTombstone(chatId);
        } catch (err) {
          tripCloudFailover(err);
          return;
        }
      }

      // 2. Push unsynced local sessions back to Firestore
      const unsynced = await getUnsyncedLocalChats(userId);
      for (const localChat of unsynced) {
        if (isCloudFailoverActive()) return;
        try {
          const payload = sanitizeForFirestore({
            id: localChat.id,
            userId: localChat.userId,
            title: localChat.title,
            modelId: localChat.modelId,
            agentId: localChat.agentId,
            agentName: localChat.agentName,
            messages: sanitizeMessagesForFirestore(localChat.messages),
            createdAt: localChat.createdAt,
            updatedAt: localChat.updatedAt,
            expiresAt: localChat.expiresAt,
          });
          await setDoc(doc(db, 'chats', localChat.id), payload, { merge: true });
          await markLocalChatSynced(localChat.id);
        } catch (err) {
          tripCloudFailover(err);
          return;
        }
      }
    } finally {
      activeCloudSyncPromise = null;
    }
  })();

  return activeCloudSyncPromise;
}

/**
 * Saves or updates a chat session locally first (fail-safe IndexedDB backup)
 * and syncs to Firestore when available. Automatically switches to local-only
 * when Firestore is offline or quota-exhausted, and syncs back on recovery.
 */
export const saveChatSession = async (session: Omit<ChatSession, 'expiresAt'>): Promise<void> => {
  // Always persist locally immediately so context, files & photos are never lost
  await saveLocalChat(session, false).catch((err) => {
    console.warn('Local chat backup save failed:', err);
  });

  if (isCloudFailoverActive()) {
    return;
  }

  try {
    const expiresAt = new Date(Date.now() + CHAT_RETENTION_MS).toISOString();
    const chatRef = doc(db, 'chats', session.id);
    const payload = sanitizeForFirestore({
      ...session,
      messages: sanitizeMessagesForFirestore(session.messages),
      expiresAt
    });
    await setDoc(chatRef, payload, { merge: true });
    resetCloudFailover();
    await markLocalChatSynced(session.id).catch(() => {});
  } catch (e) {
    tripCloudFailover(e);
    console.warn('Firestore unavailable, chat saved locally for auto-sync:', e);
  }
};

/**
 * Subscribes to all chat sessions for a user with automatic Cloud <-> Local failover.
 * Emits local IndexedDB chats immediately and stays functional even if Firestore fails.
 */
export const subscribeUserChats = (userId: string, callback: (chats: ChatSession[]) => void): Unsubscribe => {
  let isDisposed = false;
  let cloudUnsub: Unsubscribe | null = null;
  let reconnectTimer: number | null = null;
  let latestCloudChats: ChatSession[] = [];
  let latestLocalChats: LocalChatRecord[] = [];
  let hasCloudData = false;

  const emitMerged = () => {
    if (isDisposed) return;
    const tombstones = new Set(getDeletedChatTombstones());
    const merged = hasCloudData
      ? mergeCloudAndLocalChats(latestCloudChats, latestLocalChats, tombstones)
      : latestLocalChats.filter((c) => !tombstones.has(c.id));
    callback(merged);
  };

  // 1. Load local chats immediately + subscribe to local edits/deletes
  void getLocalChatsByUser(userId).then((local) => {
    if (isDisposed) return;
    latestLocalChats = local;
    emitMerged();
  });

  const localUnsub = subscribeLocalChats(userId, (local) => {
    latestLocalChats = local;
    emitMerged();
  });

  const scheduleReconnect = () => {
    if (isDisposed || reconnectTimer !== null) return;
    const delay = getCloudFailoverRetryDelayMs();
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (!isDisposed) {
        attachCloudListener();
      }
    }, delay);
  };

  const attachCloudListener = () => {
    if (isDisposed) return;
    if (cloudUnsub) {
      cloudUnsub();
      cloudUnsub = null;
    }

    if (isCloudFailoverActive()) {
      scheduleReconnect();
      return;
    }

    const q = query(
      collection(db, 'chats'),
      where('userId', '==', userId),
      limit(50)
    );

    cloudUnsub = onSnapshot(
      q,
      (snapshot) => {
        if (isDisposed) return;
        resetCloudFailover();
        hasCloudData = true;
        latestCloudChats = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as ChatSession));

        void (async () => {
          const currentLocal = await getLocalChatsByUser(userId);
          const localMap = new Map(currentLocal.map((c) => [c.id, c]));
          const tombstones = new Set(getDeletedChatTombstones());

          // Cache cloud-only or newer cloud chats locally without triggering loops
          for (const cloudChat of latestCloudChats) {
            if (!cloudChat?.id || tombstones.has(cloudChat.id)) continue;
            const localMatch = localMap.get(cloudChat.id);
            const cloudMs = toTimeMs(cloudChat.updatedAt);
            const localMs = localMatch ? toTimeMs(localMatch.updatedAt) : -1;
            if (!localMatch || (localMatch.syncedToCloud && cloudMs > localMs)) {
              await saveLocalChat(cloudChat, true, { silent: true }).catch(() => {});
            }
          }

          latestLocalChats = await getLocalChatsByUser(userId);
          emitMerged();

          // Schedule guarded background sync outside onSnapshot if anything is pending
          const hasPending =
            tombstones.size > 0 ||
            latestLocalChats.some((c) => !c.syncedToCloud);
          if (hasPending) {
            window.setTimeout(() => {
              if (!isDisposed) {
                void syncPendingCloudChats(userId);
              }
            }, 250);
          }
        })();
      },
      (err) => {
        if (isDisposed) return;
        tripCloudFailover(err);
        hasCloudData = false;
        if (cloudUnsub) {
          cloudUnsub();
          cloudUnsub = null;
        }
        console.warn('Firestore chats listener switched to local mode:', err);
        emitMerged();
        scheduleReconnect();
      }
    );
  };

  const handleOnline = () => {
    if (isDisposed) return;
    resetCloudFailover();
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    attachCloudListener();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }

  attachCloudListener();

  return () => {
    isDisposed = true;
    localUnsub();
    if (cloudUnsub) cloudUnsub();
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
  };
};

/**
 * Deletes a single chat session locally and in Firestore (records tombstone on cloud failure).
 */
export const deleteChatSession = async (chatId: string): Promise<void> => {
  await deleteLocalChat(chatId).catch(() => {});

  if (isCloudFailoverActive()) {
    addDeletedChatTombstones([chatId]);
    return;
  }

  try {
    await deleteDoc(doc(db, 'chats', chatId));
    removeDeletedChatTombstone(chatId);
    resetCloudFailover();
  } catch (e) {
    tripCloudFailover(e);
    addDeletedChatTombstones([chatId]);
    console.warn('Cloud chat delete queued via tombstone:', e);
  }
};

/**
 * Clears all chat sessions for a specific user locally and in Firestore.
 */
export const clearUserChats = async (userId: string): Promise<void> => {
  const removedLocalIds = await clearLocalUserChats(userId).catch(() => [] as string[]);

  if (isCloudFailoverActive()) {
    addDeletedChatTombstones(removedLocalIds);
    return;
  }

  try {
    const q = query(collection(db, 'chats'), where('userId', '==', userId), limit(100));
    const snapshot = await getDocs(q);
    const deletePromises = snapshot.docs.map(d => deleteDoc(d.ref));
    await Promise.all(deletePromises);
    resetCloudFailover();
  } catch (e) {
    tripCloudFailover(e);
    addDeletedChatTombstones(removedLocalIds);
    console.warn('Cloud clearUserChats queued locally:', e);
  }
};

/**
 * Background auto-cleanup: deletes chats older than the retention threshold (>3 days)
 * from both local IndexedDB and Firestore.
 */
export const cleanupExpiredChats = async (): Promise<number> => {
  const localRemoved = await cleanupExpiredLocalChats().catch(() => 0);

  if (isCloudFailoverActive()) {
    return localRemoved;
  }

  try {
    const nowIso = new Date().toISOString();
    const q = query(collection(db, 'chats'), where('expiresAt', '<', nowIso), limit(50));
    const snapshot = await getDocs(q);
    if (snapshot.empty) return localRemoved;
    const deletePromises = snapshot.docs.map(d => deleteDoc(d.ref));
    await Promise.all(deletePromises);
    resetCloudFailover();
    console.log(`Auto-cleaned ${snapshot.size} expired cloud chat(s) and ${localRemoved} local chat(s)`);
    return snapshot.size + localRemoved;
  } catch (e) {
    tripCloudFailover(e);
    console.warn('Cleanup expired cloud chats skipped:', e);
    return localRemoved;
  }
};

// -------------------------------------------------------------
// Top-up & Payment Requests + Admin Coupon Communications
// -------------------------------------------------------------
export interface TopupRequest {
  id: string;
  userId: string;
  userName: string;
  userUsername?: string;
  userPhotoUrl?: string;
  telegramId?: number;
  amount: number | string;
  currency: string;
  userComment?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  attachmentType?: string;
  status: 'pending' | 'completed' | 'rejected';
  adminReplyMessage?: string;
  adminCouponCode?: string;
  adminCouponAmount?: number | string;
  createdAt: string;
  updatedAt: string;
}

export const COUPON_RETENTION_DAYS = 3;

export interface UserCoupon {
  id: string;
  topupId?: string;
  userId: string;
  userName?: string;
  couponCode: string;
  amount: number | string;
  currency: string;
  message?: string;
  isRead: boolean;
  isClaimed?: boolean;
  createdAt: string;
  expiresAt?: string;
}

export const createTopupRequest = async (
  data: Omit<TopupRequest, 'id' | 'createdAt' | 'updatedAt' | 'status'>
): Promise<string> => {
  const now = new Date().toISOString();
  const docRef = await addDoc(collection(db, 'topups'), {
    ...data,
    status: 'pending',
    createdAt: now,
    updatedAt: now
  });
  
  await logActivityEvent({
    type: 'topup_request',
    description: `Заявка на поповнення: ${data.amount} ${data.currency} від ${data.userName}`,
    user: data.userName || data.userId
  }).catch(console.warn);

  return docRef.id;
};

export const subscribeToTopups = (callback: (requests: TopupRequest[]) => void): Unsubscribe => {
  const q = query(collection(db, 'topups'), orderBy('createdAt', 'desc'), limit(100));
  return onSnapshot(q, (snapshot) => {
    const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as TopupRequest));
    callback(list);
  }, (err) => {
    console.warn('Topups subscription error:', err);
  });
};

export const updateTopupStatus = async (
  topupId: string,
  status: 'completed' | 'rejected',
  adminData?: {
    adminReplyMessage?: string;
    adminCouponCode?: string;
    adminCouponAmount?: number | string;
  }
): Promise<void> => {
  const ref = doc(db, 'topups', topupId);
  const payload = sanitizeForFirestore({
    status,
    ...adminData,
    updatedAt: new Date().toISOString()
  });
  await setDoc(ref, payload, { merge: true });
};

export const sendCouponToUser = async (
  couponData: Omit<UserCoupon, 'id' | 'createdAt' | 'isRead' | 'expiresAt'>
): Promise<string> => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + COUPON_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  
  const payload = sanitizeForFirestore({
    ...couponData,
    isRead: false,
    createdAt: now.toISOString(),
    expiresAt
  });

  const docRef = await addDoc(collection(db, 'coupons'), payload);

  await logActivityEvent({
    type: 'coupon_sent',
    description: `Купон ${couponData.couponCode} надіслано користувачу ${couponData.userName || couponData.userId}`,
    user: couponData.userName || couponData.userId
  }).catch(console.warn);

  return docRef.id;
};

/**
 * Removes coupons older than 3 days (COUPON_RETENTION_DAYS) from the database
 */
export const cleanupExpiredCoupons = async (userId?: string): Promise<number> => {
  try {
    const cutoffTime = Date.now() - COUPON_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const couponsRef = collection(db, 'coupons');
    const q = userId 
      ? query(couponsRef, where('userId', '==', userId))
      : couponsRef;

    const snapshot = await getDocs(q);
    let deletedCount = 0;

    for (const d of snapshot.docs) {
      const data = d.data();
      const createdAtMs = new Date(data.createdAt || 0).getTime();
      const expiresAtMs = data.expiresAt ? new Date(data.expiresAt).getTime() : 0;
      
      const isExpired = (expiresAtMs > 0 && expiresAtMs < Date.now()) || (createdAtMs > 0 && createdAtMs < cutoffTime);
      if (isExpired) {
        await deleteDoc(d.ref);
        deletedCount++;
      }
    }

    return deletedCount;
  } catch (e) {
    console.warn('Cleanup expired coupons skipped:', e);
    return 0;
  }
};

export const deleteUserCoupon = async (couponId: string): Promise<void> => {
  try {
    await deleteDoc(doc(db, 'coupons', couponId));
  } catch (e) {
    console.error('Error deleting coupon:', e);
  }
};

export const subscribeUserCoupons = (
  userId: string,
  callback: (coupons: UserCoupon[]) => void
): Unsubscribe => {
  // Fire background cleanup for this user
  cleanupExpiredCoupons(userId).catch(console.warn);

  const q = query(collection(db, 'coupons'), where('userId', '==', userId));
  return onSnapshot(q, (snapshot) => {
    const cutoffTime = Date.now() - COUPON_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const now = Date.now();

    // Map and filter out expired coupons
    const list = snapshot.docs
      .map(doc => ({ id: doc.id, ...doc.data() } as UserCoupon))
      .filter(c => {
        const cTime = new Date(c.createdAt || 0).getTime();
        const expTime = c.expiresAt ? new Date(c.expiresAt).getTime() : 0;
        if (expTime > 0 && expTime < now) return false;
        if (cTime > 0 && cTime < cutoffTime) return false;
        return true;
      });

    list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    callback(list);
  }, (err) => {
    console.warn('User coupons subscription error:', err);
  });
};

export const markCouponAsRead = async (couponId: string): Promise<void> => {
  try {
    const ref = doc(db, 'coupons', couponId);
    await setDoc(ref, { isRead: true }, { merge: true });
  } catch (e) {
    console.error('Error marking coupon as read:', e);
  }
};

export const markCouponAsClaimed = async (couponId: string): Promise<void> => {
  try {
    const ref = doc(db, 'coupons', couponId);
    await setDoc(ref, { isClaimed: true, isRead: true }, { merge: true });
  } catch (e) {
    console.error('Error marking coupon as claimed:', e);
  }
};

// -------------------------------------------------------------
// Dynamic Payment Requisites / Bank Card Settings
// -------------------------------------------------------------
export interface PaymentSettings {
  cardNumber: string;
  bankName?: string;
  recipientName?: string;
  note?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  cardNumber: '4441 1144 5555 8888',
  bankName: 'Monobank / ПриватБанк',
  recipientName: 'Адміністратор сервісу',
  note: 'Вказуйте ваш нікнейм або надсилайте скріншот оплати через форму'
};

export const getPaymentSettings = async (): Promise<PaymentSettings> => {
  try {
    const docSnap = await getDoc(doc(db, 'settings', 'payment'));
    if (docSnap.exists()) {
      return { ...DEFAULT_PAYMENT_SETTINGS, ...docSnap.data() } as PaymentSettings;
    }
    return DEFAULT_PAYMENT_SETTINGS;
  } catch (e) {
    console.warn('Error reading payment settings:', e);
    return DEFAULT_PAYMENT_SETTINGS;
  }
};

export const updatePaymentSettings = async (
  settings: Partial<PaymentSettings>,
  adminName?: string
): Promise<void> => {
  const ref = doc(db, 'settings', 'payment');
  const now = new Date().toISOString();
  const payload = sanitizeForFirestore({
    ...settings,
    updatedAt: now,
    updatedBy: adminName || 'Admin'
  });
  await setDoc(ref, payload, { merge: true });

  await logActivityEvent({
    type: 'admin_action',
    description: `Оновлено банківські реквізити: картка ${settings.cardNumber ? settings.cardNumber.slice(-4).padStart(16, '•') : 'без змін'}`,
    user: adminName || 'Admin'
  }).catch(console.warn);
};

export const subscribePaymentSettings = (
  callback: (settings: PaymentSettings) => void
): Unsubscribe => {
  const ref = doc(db, 'settings', 'payment');
  return onSnapshot(ref, (docSnap) => {
    if (docSnap.exists()) {
      callback({ ...DEFAULT_PAYMENT_SETTINGS, ...docSnap.data() } as PaymentSettings);
    } else {
      callback(DEFAULT_PAYMENT_SETTINGS);
    }
  }, (err) => {
    console.warn('Payment settings subscription error:', err);
    callback(DEFAULT_PAYMENT_SETTINGS);
  });
};

// -------------------------------------------------------------
// Dynamic Custom Preloader & Video/GIF Splash Settings
// -------------------------------------------------------------
export interface PreloaderSettings {
  isEnabled: boolean;
  // Primary (Featured) media: Video or GIF
  mediaType: 'video' | 'gif' | 'image' | 'none';
  mediaUrl: string; // URL (mp4, webm, gif, etc.) or base64
  mediaPosterUrl?: string; // Optional poster image
  durationSeconds: number; // e.g. 10, 15, 30, 50s
  versionId: string; // Timestamp or hash identifying this video campaign; when changed, all users see the new video
  title?: string;
  subtext?: string;
  allowSkip: boolean;
  
  // Secondary (Return visitor) preloader with stylish wave
  secondaryImageUrl?: string;
  secondaryDurationSeconds: number; // 2, 3, 5s
  secondaryText?: string;

  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_PRELOADER_SETTINGS: PreloaderSettings = {
  isEnabled: true,
  mediaType: 'none',
  mediaUrl: '',
  mediaPosterUrl: '',
  durationSeconds: 15,
  versionId: 'v1_init',
  title: 'AI Studio Chats',
  subtext: 'Підключення передових моделей штучного інтелекту...',
  allowSkip: true,
  secondaryImageUrl: '',
  secondaryDurationSeconds: 3,
  secondaryText: 'Завантаження застосунку...'
};

export const getCachedPreloaderSettings = (): PreloaderSettings => {
  if (typeof window === 'undefined') return DEFAULT_PRELOADER_SETTINGS;
  try {
    const raw = localStorage.getItem('cached_preloader_settings');
    if (raw) {
      return { ...DEFAULT_PRELOADER_SETTINGS, ...JSON.parse(raw) };
    }
  } catch (e) {
    console.warn('Failed to parse cached preloader settings:', e);
  }
  return DEFAULT_PRELOADER_SETTINGS;
};

export const getPreloaderSettings = async (): Promise<PreloaderSettings> => {
  try {
    const docSnap = await getDoc(doc(db, 'settings', 'preloader'));
    if (docSnap.exists()) {
      const data = { ...DEFAULT_PRELOADER_SETTINGS, ...docSnap.data() } as PreloaderSettings;
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('cached_preloader_settings', JSON.stringify(data));
        } catch (e) {}
      }
      return data;
    }
    return DEFAULT_PRELOADER_SETTINGS;
  } catch (e) {
    console.warn('Error reading preloader settings:', e);
    return DEFAULT_PRELOADER_SETTINGS;
  }
};

export const updatePreloaderSettings = async (
  settings: Partial<PreloaderSettings>,
  adminName?: string
): Promise<void> => {
  if (settings.mediaUrl && settings.mediaUrl.startsWith('data:') && settings.mediaUrl.length > 800 * 1024) {
    throw new Error('Розмір завантаженого файлу перевищує ліміт бази даних (макс. 800 КБ). Будь ласка, використовуйте посилання на Pinterest (наприклад https://pin.it/...) замість прямого важкого файлу.');
  }
  const ref = doc(db, 'settings', 'preloader');
  const now = new Date().toISOString();

  const payload = sanitizeForFirestore({
    ...settings,
    updatedAt: now,
    updatedBy: adminName || 'Admin'
  });

  await setDoc(ref, payload, { merge: true });

  await logActivityEvent({
    type: 'admin_action',
    description: `Оновлено прелоадер (тип: ${settings.mediaType || 'налаштування'}, тривалість: ${settings.durationSeconds ?? 'звичайна'}с)`,
    user: adminName || 'Admin'
  }).catch(console.warn);
};

export const subscribePreloaderSettings = (
  callback: (settings: PreloaderSettings) => void
): Unsubscribe => {
  const ref = doc(db, 'settings', 'preloader');
  return onSnapshot(ref, (docSnap) => {
    if (docSnap.exists()) {
      const data = { ...DEFAULT_PRELOADER_SETTINGS, ...docSnap.data() } as PreloaderSettings;
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('cached_preloader_settings', JSON.stringify(data));
        } catch (e) {}
      }
      callback(data);
    } else {
      callback(DEFAULT_PRELOADER_SETTINGS);
    }
  }, (err) => {
    console.warn('Preloader settings subscription error:', err);
    callback(DEFAULT_PRELOADER_SETTINGS);
  });
};

// -------------------------------------------------------------
// Dynamic New User Onboarding Access Control Settings
// -------------------------------------------------------------
export interface NewUserControlSettings {
  maxNewUsers: number;
  acceptedNewUsers: number;
  limitText: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_NEW_USER_CONTROL_SETTINGS: NewUserControlSettings = {
  maxNewUsers: 0,
  acceptedNewUsers: 0,
  limitText: 'Наразі ми запускаємо сервіс поетапно і вільні місця для нових користувачів на цей етап уже зайняті. Спробуйте увійти трохи пізніше.'
};

function normalizeNewUserControlDoc(raw: any): NewUserControlSettings {
  const maxNewUsers = Math.max(0, Math.floor(Number(raw?.maxNewUsers || 0) || 0));
  const acceptedNewUsers = Math.max(0, Math.floor(Number(raw?.acceptedNewUsers || 0) || 0));
  const limitText = typeof raw?.limitText === 'string'
    ? raw.limitText
    : DEFAULT_NEW_USER_CONTROL_SETTINGS.limitText;
  return {
    maxNewUsers,
    acceptedNewUsers,
    limitText,
    ...(raw?.updatedAt ? { updatedAt: raw.updatedAt } : {}),
    ...(raw?.updatedBy ? { updatedBy: raw.updatedBy } : {}),
  };
}

export const getNewUserControlSettings = async (): Promise<NewUserControlSettings> => {
  try {
    const docSnap = await getDoc(doc(db, 'settings', 'onboarding'));
    if (docSnap.exists()) {
      return normalizeNewUserControlDoc(docSnap.data());
    }
    return DEFAULT_NEW_USER_CONTROL_SETTINGS;
  } catch (e) {
    console.warn('Error reading new user control settings:', e);
    return DEFAULT_NEW_USER_CONTROL_SETTINGS;
  }
};

export const subscribeNewUserControlSettings = (
  callback: (settings: NewUserControlSettings) => void
): Unsubscribe => {
  const ref = doc(db, 'settings', 'onboarding');
  return onSnapshot(ref, (docSnap) => {
    if (docSnap.exists()) {
      callback(normalizeNewUserControlDoc(docSnap.data()));
    } else {
      callback(DEFAULT_NEW_USER_CONTROL_SETTINGS);
    }
  }, (err) => {
    console.warn('New user control settings subscription error:', err);
    callback(DEFAULT_NEW_USER_CONTROL_SETTINGS);
  });
};

export const updateNewUserControlSettings = async (
  settings: {
    maxNewUsers?: number;
    limitText?: string;
    resetCounter?: boolean;
  },
  adminName?: string
): Promise<NewUserControlSettings> => {
  const ref = doc(db, 'settings', 'onboarding');
  const now = new Date().toISOString();

  const updated = await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.exists()
      ? normalizeNewUserControlDoc(snap.data())
      : DEFAULT_NEW_USER_CONTROL_SETTINGS;

    const nextMax =
      settings.maxNewUsers !== undefined
        ? Math.max(0, Math.floor(Number(settings.maxNewUsers) || 0))
        : prev.maxNewUsers;

    let nextAccepted = prev.acceptedNewUsers;
    if (nextMax === 0 || settings.resetCounter || (prev.maxNewUsers === 0 && nextMax > 0)) {
      nextAccepted = 0;
    }

    const nextText =
      settings.limitText !== undefined
        ? settings.limitText.trim()
        : prev.limitText;

    const nextPayload: NewUserControlSettings = {
      maxNewUsers: nextMax,
      acceptedNewUsers: nextAccepted,
      limitText: nextText,
      updatedAt: now,
      updatedBy: adminName || 'Admin',
    };

    tx.set(ref, sanitizeForFirestore(nextPayload), { merge: true });
    return nextPayload;
  });

  await logActivityEvent({
    type: 'admin_action',
    description: updated.maxNewUsers > 0
      ? `Оновлено контроль нових користувачів: ліміт ${updated.maxNewUsers} (пропущено: ${updated.acceptedNewUsers})`
      : 'Контроль нових користувачів: обмеження знято (без ліміту)',
    user: adminName || 'Admin'
  }).catch(console.warn);

  return updated;
};

// -------------------------------------------------------------
// Custom AI Agents (LibreChat-style)
// -------------------------------------------------------------
export const DEFAULT_AGENT_SEARCH_URL = 'https://search-engine-el09.onrender.com/search';

export const getAgents = async (): Promise<Agent[]> => {
  const cached = getCachedCatalog<Agent>('agents');
  if (isCloudFailoverActive() && cached.length > 0) {
    return cached;
  }
  try {
    const snapshot = await getDocs(collection(db, 'agents'));
    const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Agent));
    list.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
    resetCloudFailover();
    saveCachedCatalog('agents', list);
    return list;
  } catch (error) {
    tripCloudFailover(error);
    if (cached.length > 0) return cached;
    handleFirestoreError(error, OperationType.GET, 'agents');
  }
};

export const subscribeToAgents = (callback: (agents: Agent[]) => void): Unsubscribe => {
  const cached = getCachedCatalog<Agent>('agents');
  if (cached.length > 0) {
    callback(cached);
  }

  const agentsRef = collection(db, 'agents');
  return onSnapshot(agentsRef, (snapshot) => {
    const list = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as Agent));
    list.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0).getTime() - new Date(a.updatedAt || a.createdAt || 0).getTime());
    resetCloudFailover();
    saveCachedCatalog('agents', list);
    callback(list);
  }, (error) => {
    tripCloudFailover(error);
    console.warn('Agents subscription switched to local cache:', error);
    const fallback = getCachedCatalog<Agent>('agents');
    callback(fallback);
  });
};

export const saveAgent = async (
  agent: Omit<Agent, 'id' | 'createdAt' | 'updatedAt'>,
  adminName?: string
): Promise<Agent> => {
  const now = new Date().toISOString();
  const payload = sanitizeForFirestore({
    ...agent,
    searchUrl: (agent.searchUrl || DEFAULT_AGENT_SEARCH_URL).trim(),
    createdAt: now,
    updatedAt: now,
    createdBy: adminName || 'Admin'
  });

  try {
    const docRef = await addDoc(collection(db, 'agents'), payload);
    await logActivityEvent({
      type: 'admin_action',
      description: `Створено агента «${agent.name}» (модель: ${agent.modelId})`,
      user: adminName || 'Admin'
    }).catch(console.warn);

    return { ...payload, id: docRef.id } as Agent;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'agents');
  }
};

export const updateAgent = async (agent: Agent, adminName?: string): Promise<void> => {
  const { id, ...rest } = agent;
  const now = new Date().toISOString();
  const payload = sanitizeForFirestore({
    ...rest,
    searchUrl: (rest.searchUrl || DEFAULT_AGENT_SEARCH_URL).trim(),
    updatedAt: now
  });

  try {
    await setDoc(doc(db, 'agents', id), payload, { merge: true });
    await logActivityEvent({
      type: 'admin_action',
      description: `Оновлено агента «${agent.name}»`,
      user: adminName || 'Admin'
    }).catch(console.warn);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `agents/${id}`);
  }
};

export const deleteAgent = async (id: string, agentName?: string, adminName?: string): Promise<void> => {
  try {
    await deleteDoc(doc(db, 'agents', id));
    await logActivityEvent({
      type: 'admin_action',
      description: `Видалено агента ${agentName ? `«${agentName}»` : id}`,
      user: adminName || 'Admin'
    }).catch(console.warn);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `agents/${id}`);
  }
};




