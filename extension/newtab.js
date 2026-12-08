(() => {
  const KEY_SERVER_URL = 'homepage_ext_server_url';
  const KEY_AUTH = 'homepage_ext_auth';
  const FALLBACK_TIMEOUT_MS = 5000;
  const LOCAL_OR_PRIVATE_HOST =
    /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?::\d+)?(?:\/|$)/i;

  const frame = document.getElementById('app-frame');
  const fallback = document.getElementById('fallback');
  const fallbackDesc = document.getElementById('fallback-desc');
  const serverForm = document.getElementById('server-form');
  const serverInput = document.getElementById('server-input');
  const defaultHint = document.getElementById('default-hint');
  const formError = document.getElementById('form-error');
  const retryBtn = document.getElementById('retry-btn');
  const resetBtn = document.getElementById('reset-btn');

  let defaultServerUrl = 'http://127.0.0.1:8080';
  let customServerUrl = '';
  let activeServerUrl = defaultServerUrl;
  let storedAuth = null; // { serverUrl: string, token: string }
  let fallbackTimer = 0;

  function normalizeServerOrigin(input) {
    let raw = String(input || '').trim();
    if (!raw) throw new Error('请输入服务器地址');
    if (!/^[a-z][a-z\d+.-]*:\/\//i.test(raw) && !/^[a-z][a-z\d+.-]*:(?!\d+(?:\/|$))/i.test(raw)) {
      raw = `${LOCAL_OR_PRIVATE_HOST.test(raw) ? 'http' : 'https'}://${raw}`;
    }
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      throw new Error('请输入有效的 HTTP/HTTPS 服务器地址');
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
      throw new Error('请输入不含账号密码的 HTTP/HTTPS 服务器地址');
    }
    return parsed.origin;
  }

  async function loadBundledDefault() {
    try {
      const url = chrome.runtime.getURL('config.json');
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return defaultServerUrl;
      const data = await res.json();
      if (typeof data?.defaultServerUrl === 'string' && data.defaultServerUrl.trim()) {
        return normalizeServerOrigin(data.defaultServerUrl);
      }
    } catch {
      /* keep fallback default */
    }
    return defaultServerUrl;
  }

  function showError(msg) {
    if (!msg) {
      formError.hidden = true;
      formError.textContent = '';
      return;
    }
    formError.textContent = msg;
    formError.hidden = false;
  }

  function syncFallbackUI() {
    serverInput.value = activeServerUrl;
    defaultHint.textContent = `内置默认：${defaultServerUrl}${customServerUrl ? '（当前已自定义）' : '（当前使用默认地址）'}`;
    resetBtn.disabled = !customServerUrl && serverInput.value.trim().replace(/\/+$/, '') === defaultServerUrl;
  }

  function clearFallbackTimer() {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = 0;
    }
  }

  function loadTargetFrame() {
    clearFallbackTimer();
    showError('');
    fallback.hidden = true;
    frame.classList.remove('is-ready');
    syncFallbackUI();
    frame.src = `${activeServerUrl}/?ext=1`;
    fallbackTimer = window.setTimeout(() => {
      fallbackDesc.textContent = `暂时无法加载 ${activeServerUrl}。请检查网络、服务器状态或修改服务器地址后重试。`;
      syncFallbackUI();
      fallback.hidden = false;
    }, FALLBACK_TIMEOUT_MS);
  }

  function currentToken() {
    if (storedAuth && storedAuth.serverUrl === activeServerUrl && typeof storedAuth.token === 'string') {
      return storedAuth.token;
    }
    return '';
  }

  async function applyServerUrl(raw) {
    const normalized = normalizeServerOrigin(raw);
    const changed = normalized !== activeServerUrl;
    if (normalized === defaultServerUrl) {
      customServerUrl = '';
      await chrome.storage.local.remove([KEY_SERVER_URL]);
    } else {
      customServerUrl = normalized;
      await chrome.storage.local.set({ [KEY_SERVER_URL]: normalized });
    }
    activeServerUrl = normalized;
    if (changed) {
      storedAuth = null;
      await chrome.storage.local.remove([KEY_AUTH]);
    }
    loadTargetFrame();
  }

  async function resetToDefault() {
    const changed = activeServerUrl !== defaultServerUrl;
    customServerUrl = '';
    activeServerUrl = defaultServerUrl;
    const keys = [KEY_SERVER_URL];
    if (changed) {
      storedAuth = null;
      keys.push(KEY_AUTH);
    }
    await chrome.storage.local.remove(keys);
    loadTargetFrame();
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== frame.contentWindow || event.origin !== activeServerUrl) return;
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'homepage:ext:ready': {
        clearFallbackTimer();
        fallback.hidden = true;
        frame.classList.add('is-ready');
        frame.contentWindow?.postMessage(
          {
            type: 'homepage:ext:init',
            token: currentToken(),
            serverUrl: activeServerUrl,
            defaultServerUrl,
            isCustomServer: Boolean(customServerUrl),
          },
          activeServerUrl,
        );
        break;
      }
      case 'homepage:ext:setToken': {
        if (typeof msg.token === 'string' && msg.token) {
          storedAuth = { serverUrl: activeServerUrl, token: msg.token };
          await chrome.storage.local.set({ [KEY_AUTH]: storedAuth });
        }
        break;
      }
      case 'homepage:ext:clearToken': {
        storedAuth = null;
        await chrome.storage.local.remove([KEY_AUTH]);
        break;
      }
      case 'homepage:ext:setServerUrl': {
        try {
          await applyServerUrl(msg.serverUrl);
        } catch {
          /* iframe validates before posting */
        }
        break;
      }
      case 'homepage:ext:resetServerUrl': {
        await resetToDefault();
        break;
      }
    }
  });

  serverInput.addEventListener('input', () => {
    showError('');
    resetBtn.disabled = !customServerUrl && serverInput.value.trim().replace(/\/+$/, '') === defaultServerUrl;
  });

  retryBtn.addEventListener('click', () => {
    loadTargetFrame();
  });

  resetBtn.addEventListener('click', async () => {
    await resetToDefault();
  });

  serverForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError('');
    try {
      await applyServerUrl(serverInput.value);
    } catch (err) {
      showError(err instanceof Error ? err.message : '服务器地址无效');
    }
  });

  async function bootstrap() {
    const [bundled, saved] = await Promise.all([
      loadBundledDefault(),
      chrome.storage.local.get([KEY_SERVER_URL, KEY_AUTH]),
    ]);
    defaultServerUrl = bundled;
    if (typeof saved[KEY_SERVER_URL] === 'string' && saved[KEY_SERVER_URL]) {
      try {
        const normalized = normalizeServerOrigin(saved[KEY_SERVER_URL]);
        customServerUrl = normalized === defaultServerUrl ? '' : normalized;
      } catch {
        customServerUrl = '';
      }
    }
    activeServerUrl = customServerUrl || defaultServerUrl;
    const auth = saved[KEY_AUTH];
    if (auth && typeof auth === 'object' && typeof auth.serverUrl === 'string' && typeof auth.token === 'string') {
      storedAuth = auth;
    }
    loadTargetFrame();
  }

  void bootstrap();
})();
