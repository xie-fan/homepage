import {
  configureApiClient,
  normalizeServerOrigin,
  type Library,
  type SessionBootstrap,
  type User,
} from './logic';

const KEY_SERVER_URL = 'homepage_ext_server_url';
const KEY_AUTH_TOKEN = 'homepage_ext_auth_token';
const KEY_CACHED_SESSION = 'homepage_ext_cached_session';

type CachedEntry = {
  serverUrl: string;
  session: SessionBootstrap;
};

type ChromeStorageArea = {
  get: (keys: string[]) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string[]) => Promise<void>;
};

function getChromeStorage(): ChromeStorageArea | null {
  const g = globalThis as { chrome?: { storage?: { local?: ChromeStorageArea } } };
  return g.chrome?.storage?.local ?? null;
}

async function storageGet(keys: string[]): Promise<Record<string, unknown>> {
  const chromeStorage = getChromeStorage();
  if (chromeStorage) return chromeStorage.get(keys);
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) out[key] = JSON.parse(raw);
    } catch {
      /* ignore corrupt local fallback */
    }
  }
  return out;
}

async function storageSet(items: Record<string, unknown>): Promise<void> {
  const chromeStorage = getChromeStorage();
  if (chromeStorage) {
    await chromeStorage.set(items);
    return;
  }
  for (const [key, value] of Object.entries(items)) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore quota errors */
    }
  }
}

async function storageRemove(keys: string[]): Promise<void> {
  const chromeStorage = getChromeStorage();
  if (chromeStorage) {
    await chromeStorage.remove(keys);
    return;
  }
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

function resolveDefaultServerUrl(): string {
  const raw = typeof __DEFAULT_SERVER_URL__ !== 'undefined' ? __DEFAULT_SERVER_URL__ : '';
  if (!raw) return 'http://127.0.0.1:8080';
  try {
    return normalizeServerOrigin(raw);
  } catch {
    return 'http://127.0.0.1:8080';
  }
}

export const IS_EXTENSION = typeof __EXTENSION__ !== 'undefined' && __EXTENSION__;
export const OPEN_BOOKMARKS_IN_CURRENT_TAB = IS_EXTENSION;

let defaultServerUrl = resolveDefaultServerUrl();
let customServerUrl = '';
let authToken = '';

async function loadBundledDefaultServerUrl(): Promise<string> {
  const g = globalThis as { chrome?: { runtime?: { getURL?: (path: string) => string } } };
  const configUrl = g.chrome?.runtime?.getURL ? g.chrome.runtime.getURL('config.json') : './config.json';
  try {
    const res = await fetch(configUrl, { cache: 'no-store' });
    if (!res.ok) return defaultServerUrl;
    const data = (await res.json()) as { defaultServerUrl?: unknown };
    if (typeof data?.defaultServerUrl === 'string' && data.defaultServerUrl.trim()) {
      return normalizeServerOrigin(data.defaultServerUrl);
    }
  } catch {
    /* keep compile-time fallback when config.json is unavailable */
  }
  return defaultServerUrl;
}

export function getDefaultServerUrl(): string {
  return defaultServerUrl;
}

export function getServerUrl(): string {
  return customServerUrl || defaultServerUrl;
}

export function isCustomServerUrl(url?: string): boolean {
  const target = url !== undefined ? url : getServerUrl();
  return target !== defaultServerUrl;
}

export type RuntimeInitResult = {
  serverUrl: string;
  isCustomServer: boolean;
  hasToken: boolean;
  cachedSession?: SessionBootstrap;
};

export async function initRuntime(): Promise<RuntimeInitResult> {
  if (!IS_EXTENSION) {
    return { serverUrl: '', isCustomServer: false, hasToken: false };
  }
  configureApiClient({
    getBaseUrl: () => getServerUrl(),
    getToken: () => authToken,
  });

  const [bundledDefault, data] = await Promise.all([
    loadBundledDefaultServerUrl(),
    storageGet([KEY_SERVER_URL, KEY_AUTH_TOKEN, KEY_CACHED_SESSION]),
  ]);
  defaultServerUrl = bundledDefault;

  if (typeof data[KEY_SERVER_URL] === 'string' && data[KEY_SERVER_URL]) {
    try {
      const normalized = normalizeServerOrigin(data[KEY_SERVER_URL]);
      customServerUrl = normalized === defaultServerUrl ? '' : normalized;
    } catch {
      customServerUrl = '';
    }
  } else {
    customServerUrl = '';
  }

  authToken = typeof data[KEY_AUTH_TOKEN] === 'string' ? data[KEY_AUTH_TOKEN] : '';

  const activeServer = getServerUrl();
  let cachedSession: SessionBootstrap | undefined;
  const cached = data[KEY_CACHED_SESSION] as CachedEntry | undefined;
  if (
    authToken &&
    cached &&
    typeof cached === 'object' &&
    cached.serverUrl === activeServer &&
    cached.session &&
    typeof cached.session.username === 'string' &&
    Array.isArray(cached.session.library?.bookmarks)
  ) {
    cachedSession = cached.session;
  }

  return {
    serverUrl: activeServer,
    isCustomServer: Boolean(customServerUrl),
    hasToken: Boolean(authToken),
    cachedSession,
  };
}

export async function saveServerUrl(raw: string): Promise<{ serverUrl: string; changed: boolean }> {
  const normalized = normalizeServerOrigin(raw);
  const prev = getServerUrl();
  const changed = normalized !== prev;
  if (normalized === defaultServerUrl) {
    customServerUrl = '';
    await storageRemove([KEY_SERVER_URL]);
  } else {
    customServerUrl = normalized;
    await storageSet({ [KEY_SERVER_URL]: normalized });
  }
  if (changed) {
    authToken = '';
    await storageRemove([KEY_AUTH_TOKEN, KEY_CACHED_SESSION]);
  }
  return { serverUrl: normalized, changed };
}

export async function resetServerUrl(): Promise<{ serverUrl: string; changed: boolean }> {
  const prev = getServerUrl();
  const changed = prev !== defaultServerUrl;
  customServerUrl = '';
  const toRemove = [KEY_SERVER_URL];
  if (changed) {
    authToken = '';
    toRemove.push(KEY_AUTH_TOKEN, KEY_CACHED_SESSION);
  }
  await storageRemove(toRemove);
  return { serverUrl: defaultServerUrl, changed };
}

export async function saveAuthSession(session: SessionBootstrap): Promise<void> {
  if (!IS_EXTENSION) return;
  const sanitized: SessionBootstrap = {
    id: session.id,
    username: session.username,
    admin: session.admin,
    library: session.library,
  };
  const updates: Record<string, unknown> = {
    [KEY_CACHED_SESSION]: { serverUrl: getServerUrl(), session: sanitized } satisfies CachedEntry,
  };
  if (session.token) {
    authToken = session.token;
    updates[KEY_AUTH_TOKEN] = session.token;
  }
  await storageSet(updates);
}

export async function updateCachedLibrary(user: User, library: Library): Promise<void> {
  if (!IS_EXTENSION || !authToken) return;
  const sanitized: SessionBootstrap = {
    id: user.id,
    username: user.username,
    admin: user.admin,
    library,
  };
  await storageSet({
    [KEY_CACHED_SESSION]: { serverUrl: getServerUrl(), session: sanitized } satisfies CachedEntry,
  });
}

export async function clearAuthSession(): Promise<void> {
  if (!IS_EXTENSION) return;
  authToken = '';
  await storageRemove([KEY_AUTH_TOKEN, KEY_CACHED_SESSION]);
}
