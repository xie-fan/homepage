import { configureApiClient, normalizeServerOrigin, type SessionBootstrap } from './logic';

const EXTENSION_ORIGIN_PATTERN = /^chrome-extension:\/\/[a-p]{32}$/;
const HANDSHAKE_TIMEOUT_MS = 2000;

function detectExtensionEmbed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top && new URLSearchParams(window.location.search).get('ext') === '1';
  } catch {
    return false;
  }
}

export const IS_EXTENSION = detectExtensionEmbed();
export const BOOKMARK_LINK_TARGET = IS_EXTENSION ? '_top' : '_blank';

let parentOrigin = '';
let authToken = '';
let activeServerUrl = typeof window !== 'undefined' ? window.location.origin : '';
let defaultServerUrl = activeServerUrl;
let customServer = false;

export function getDefaultServerUrl(): string {
  return defaultServerUrl;
}

export function getServerUrl(): string {
  return activeServerUrl;
}

export function isCustomServerUrl(url?: string): boolean {
  if (url !== undefined) return url !== defaultServerUrl;
  return customServer || activeServerUrl !== defaultServerUrl;
}

function postToShell(message: Record<string, unknown>): boolean {
  if (!IS_EXTENSION || !parentOrigin) return false;
  window.parent.postMessage(message, parentOrigin);
  return true;
}

export type RuntimeInitResult = {
  isExtension: boolean;
  serverUrl: string;
  isCustomServer: boolean;
  hasToken: boolean;
};

export async function initRuntime(): Promise<RuntimeInitResult> {
  if (!IS_EXTENSION) {
    return { isExtension: false, serverUrl: '', isCustomServer: false, hasToken: false };
  }

  configureApiClient({
    getBaseUrl: () => '',
    getToken: () => authToken,
  });

  await new Promise<void>(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve();
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      if (!EXTENSION_ORIGIN_PATTERN.test(event.origin)) return;
      const msg = event.data as {
        type?: unknown;
        token?: unknown;
        serverUrl?: unknown;
        defaultServerUrl?: unknown;
        isCustomServer?: unknown;
      } | null;
      if (!msg || typeof msg !== 'object' || msg.type !== 'homepage:ext:init') return;

      parentOrigin = event.origin;
      authToken = typeof msg.token === 'string' ? msg.token : '';
      if (typeof msg.serverUrl === 'string' && msg.serverUrl) {
        activeServerUrl = msg.serverUrl;
      }
      if (typeof msg.defaultServerUrl === 'string' && msg.defaultServerUrl) {
        defaultServerUrl = msg.defaultServerUrl;
      }
      customServer = Boolean(msg.isCustomServer);
      finish();
    };

    window.addEventListener('message', onMessage);
    const timer = window.setTimeout(finish, HANDSHAKE_TIMEOUT_MS);
    window.parent.postMessage({ type: 'homepage:ext:ready' }, '*');
  });

  return {
    isExtension: true,
    serverUrl: activeServerUrl,
    isCustomServer: customServer,
    hasToken: Boolean(authToken),
  };
}

export async function saveServerUrl(raw: string): Promise<{ serverUrl: string; changed: boolean }> {
  const normalized = normalizeServerOrigin(raw);
  const changed = normalized !== activeServerUrl;
  if (changed) {
    authToken = '';
    postToShell({ type: 'homepage:ext:setServerUrl', serverUrl: normalized });
  }
  return { serverUrl: normalized, changed };
}

export async function resetServerUrl(): Promise<{ serverUrl: string; changed: boolean }> {
  const changed = activeServerUrl !== defaultServerUrl || customServer;
  if (changed) {
    authToken = '';
    postToShell({ type: 'homepage:ext:resetServerUrl' });
  }
  return { serverUrl: defaultServerUrl, changed };
}

export async function saveAuthSession(session: SessionBootstrap): Promise<void> {
  if (!IS_EXTENSION || !session.token) return;
  authToken = session.token;
  postToShell({ type: 'homepage:ext:setToken', token: session.token });
}

export async function clearAuthSession(): Promise<void> {
  if (!IS_EXTENSION) return;
  authToken = '';
  postToShell({ type: 'homepage:ext:clearToken' });
}
