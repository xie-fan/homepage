import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X, LoaderCircle, Trash2, ExternalLink, Download } from 'lucide-react';
import {
  api,
  collectPanes,
  getLayout,
  groupBookmarksByRegion,
  normalizeURL,
  paneDisplayName,
  resolveRegionId,
  utf8Length,
  type Bookmark,
  type Library,
  type SaveResult,
  type SessionBootstrap,
  type Settings,
  type User,
} from './logic';
import {
  IS_EXTENSION,
  getDefaultServerUrl,
  getServerUrl,
  isCustomServerUrl,
  resetServerUrl,
  saveAuthSession,
  saveServerUrl,
} from './runtime';

const USERNAME_PATTERN = /^[a-zA-Z0-9_.-]{3,32}$/;
const supportsClosedBy = typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
function isOutsideDialog(event: { clientX: number; clientY: number }, dialog: HTMLDialogElement): boolean {
  const box = dialog.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
}

export function Modal({
  title,
  children,
  close,
  className,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const titleId = useId();
  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={event => {
        event.preventDefault();
        close();
      }}
      onPointerDown={event => {
        if (supportsClosedBy) return;
        const dialog = ref.current;
        pressedOutside.current =
          !!dialog && event.isPrimary && event.button === 0 && event.target === dialog && isOutsideDialog(event, dialog);
      }}
      onPointerCancel={() => {
        pressedOutside.current = false;
      }}
      onPointerUp={event => {
        if (supportsClosedBy) return;
        const wasOutside = pressedOutside.current;
        pressedOutside.current = false;
        const dialog = ref.current;
        if (
          wasOutside &&
          dialog &&
          event.isPrimary &&
          event.button === 0 &&
          event.target === dialog &&
          isOutsideDialog(event, dialog)
        ) {
          close();
        }
      }}
    >
      <header className="dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" onClick={close} aria-label="关闭">
          <X size={20} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Login({ loggedIn, notice }: { loggedIn: (session: SessionBootstrap) => void; notice?: string }) {
  const serverInputId = useId();
  const defaultServerUrl = IS_EXTENSION ? getDefaultServerUrl() : '';
  const [serverInput, setServerInput] = useState(() => (IS_EXTENSION ? getServerUrl() : ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canResetServer =
    IS_EXTENSION && (serverInput.trim().replace(/\/+$/, '') !== defaultServerUrl || isCustomServerUrl());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = String(form.get('username') || '').trim();
    const password = String(form.get('password') || '');
    if (IS_EXTENSION) {
      try {
        const res = await saveServerUrl(serverInput);
        setServerInput(res.serverUrl);
        if (res.changed) return;
      } catch (err) {
        setError((err as Error).message);
        return;
      }
    }
    if (!username) {
      setError('请输入用户名');
      return;
    }
    if (!password) {
      setError('请输入密码');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload = IS_EXTENSION ? { username, password, tokenAuth: true } : { username, password };
      const session = await api<SessionBootstrap>('/login', 'POST', payload);
      await saveAuthSession(session);
      loggedIn(session);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login">
      <div className="login-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <path d="M9 6h14v21l-7-5-7 5z" />
        </svg>
      </div>
      <h1>好网站，留在这里。</h1>
      <p>登录你的收藏，继续探索。</p>
      <form noValidate onSubmit={submit}>
        {IS_EXTENSION ? (
          <>
            <div className="field-group">
              <div className="field-label-row">
                <label htmlFor={serverInputId}>服务器地址</label>
                {canResetServer ? (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={async () => {
                      const res = await resetServerUrl();
                      setServerInput(res.serverUrl);
                      setError('');
                    }}
                  >
                    恢复默认
                  </button>
                ) : null}
              </div>
              <input
                id={serverInputId}
                name="serverUrl"
                type="url"
                value={serverInput}
                placeholder={defaultServerUrl}
                autoComplete="url"
                required
                onChange={e => {
                  setServerInput(e.target.value);
                  setError('');
                }}
              />
            </div>
            <small>默认：{defaultServerUrl}</small>
          </>
        ) : null}
        <label>
          用户名
          <input name="username" autoComplete="username" required maxLength={32} autoFocus={!IS_EXTENSION} />
        </label>
        <label>
          密码
          <input name="password" type="password" autoComplete="current-password" required maxLength={72} />
        </label>
        {notice && !error && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary full" disabled={busy}>
          {busy ? <LoaderCircle size={18} className="spin" /> : null}
          {busy ? '正在登录…' : '登录'}
        </button>
      </form>
      <small>私人收藏空间 · 账号由管理员创建</small>
    </main>
  );
}

export function BookmarkEditor({
  bookmark,
  defaultRegionId,
  library,
  close,
  save,
  locate,
}: {
  bookmark?: Bookmark;
  defaultRegionId?: string;
  library: Library;
  close: () => void;
  save: (bookmark: Bookmark, regionId: string, position: number) => Promise<SaveResult>;
  locate: (id: string) => void;
}) {
  const panes = useMemo(() => collectPanes(getLayout(library.settings)), [library.settings]);
  const grouped = useMemo(() => groupBookmarksByRegion(library.bookmarks, panes), [library.bookmarks, panes]);
  const originalRegionId = bookmark ? resolveRegionId(bookmark, panes) : '';
  const initialRegionId = bookmark
    ? originalRegionId
    : defaultRegionId && panes.some(p => p.id === defaultRegionId)
      ? defaultRegionId
      : panes[0].id;

  const [regionId, setRegionId] = useState(initialRegionId);
  const regionList = grouped.get(regionId) || [];
  const sameRegionEdit = Boolean(bookmark && regionId === originalRegionId);
  const maxPosition = regionList.length + (sameRegionEdit ? 0 : 1);

  const [url, setURL] = useState(bookmark?.url || '');
  const [title, setTitle] = useState(bookmark?.title || '');
  const [icon, setIcon] = useState(bookmark?.icon || '');
  const [tags, setTags] = useState(bookmark?.tags.join(', ') || '');
  const [position, setPosition] = useState(() =>
    String(sameRegionEdit && bookmark ? regionList.findIndex(b => b.id === bookmark.id) + 1 : maxPosition),
  );
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [duplicate, setDuplicate] = useState<Bookmark>();
  const latestURL = useRef(url);
  latestURL.current = url;
  const titleTouched = useRef(!!bookmark);
  const iconTouched = useRef(!!bookmark);
  const requestID = useRef(0);
  const fetchedURL = useRef('');
  const inFlightURL = useRef('');
  const pasted = useRef(false);
  useEffect(() => () => {
    requestID.current++;
  }, []);

  const handleRegionChange = (nextRegionId: string) => {
    setRegionId(nextRegionId);
    const list = grouped.get(nextRegionId) || [];
    if (bookmark && nextRegionId === originalRegionId) {
      setPosition(String(list.findIndex(b => b.id === bookmark.id) + 1));
    } else {
      setPosition(String(list.length + 1));
    }
    setError('');
  };

  const metadata = useCallback(
    async (force = false, rawInput?: string) => {
      const raw = rawInput ?? latestURL.current;
      let normalized: string;
      try {
        normalized = normalizeURL(raw);
      } catch {
        return;
      }
      if (!force && (normalized === fetchedURL.current || normalized === inFlightURL.current || normalized === bookmark?.url)) {
        return;
      }
      const existing = library.bookmarks.find(b => b.url === normalized && b.id !== bookmark?.id);
      if (existing) {
        setDuplicate(existing);
        return;
      }
      setDuplicate(undefined);
      setLoading(true);
      setWarning('');
      const request = ++requestID.current;
      const original = raw;
      inFlightURL.current = normalized;
      try {
        const data = await api<{ title: string; icon: string; warning: string }>('/metadata', 'POST', { url: normalized });
        if (request !== requestID.current || original !== latestURL.current) return;
        fetchedURL.current = normalized;
        if (force || !titleTouched.current) setTitle(data.title);
        if (force || !iconTouched.current) setIcon(data.icon);
        setWarning(data.warning);
      } catch (err) {
        if (request === requestID.current) setWarning((err as Error).message);
      } finally {
        if (inFlightURL.current === normalized) inFlightURL.current = '';
        if (request === requestID.current) setLoading(false);
      }
    },
    [bookmark?.id, bookmark?.url, library.bookmarks],
  );

  useEffect(() => {
    const trimmed = url.trim();
    if (!trimmed) return;
    let normalized: string;
    try {
      normalized = normalizeURL(trimmed);
    } catch {
      return;
    }
    const existing = library.bookmarks.find(b => b.url === normalized && b.id !== bookmark?.id);
    if (existing) {
      setDuplicate(existing);
      return;
    }
    if (normalized === fetchedURL.current || normalized === inFlightURL.current || normalized === bookmark?.url) return;
    const delay = pasted.current ? 120 : 600;
    pasted.current = false;
    const timer = setTimeout(() => {
      void metadata(false, url);
    }, delay);
    return () => clearTimeout(timer);
  }, [url, bookmark?.id, bookmark?.url, library.bookmarks, metadata]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!url.trim()) {
      setError('请输入网址');
      return;
    }
    let normalized: string;
    try {
      normalized = normalizeURL(url);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    const existing = library.bookmarks.find(b => b.url === normalized && b.id !== bookmark?.id);
    if (existing) {
      setDuplicate(existing);
      return;
    }
    const finalTitle = title.trim() || new URL(normalized).hostname;
    if (utf8Length(finalTitle) > 600) {
      setError('标题不能超过 600 字节');
      return;
    }
    let normalizedIcon = '';
    if (icon.trim()) {
      try {
        normalizedIcon = normalizeURL(icon);
      } catch (err) {
        setError((err as Error).message);
        return;
      }
    }
    const parsedTags = [...new Set(tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))];
    if (parsedTags.length > 30) {
      setError('每条书签最多 30 个标签');
      return;
    }
    if (parsedTags.some(tag => utf8Length(tag) > 80)) {
      setError('单个标签不能超过 80 字节');
      return;
    }
    const posNum = Number(position.trim());
    if (!position.trim() || !Number.isInteger(posNum) || posNum < 1 || posNum > maxPosition) {
      setError(`排列位置需为 1–${maxPosition} 之间的整数`);
      return;
    }
    const next: Bookmark = {
      id: bookmark?.id || crypto.randomUUID(),
      url: normalized,
      title: finalTitle,
      icon: normalizedIcon,
      tags: parsedTags,
      regionId,
    };
    setSaving(true);
    try {
      const result = await save(next, regionId, posNum - 1);
      if (result.ok) close();
      else if (result.error) setError(result.error);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={bookmark ? '编辑书签' : '添加书签'} close={saving ? () => {} : close}>
      <form noValidate onSubmit={submit}>
        <label>
          网址
          <input
            name="url"
            value={url}
            placeholder="https://example.com"
            required
            maxLength={4096}
            autoFocus
            onPaste={() => {
              pasted.current = true;
            }}
            onChange={e => {
              setURL(e.target.value);
              setDuplicate(undefined);
              setError('');
            }}
            onBlur={() => void metadata()}
            autoComplete="url"
          />
        </label>
        <div className="field-note">
          {loading ? (
            <span className="fetch-status" role="status">
              <LoaderCircle size={13} className="spin" />
              正在获取网站信息…
            </span>
          ) : (
            <span>输入或粘贴网址，自动获取标题和图标</span>
          )}
          <button type="button" className="text-button" disabled={loading || !url.trim()} onClick={() => void metadata(true)}>
            {loading ? '获取中…' : '重新获取'}
          </button>
        </div>
        {duplicate && (
          <div className="notice">
            这个网址已收藏为「{duplicate.title}」。
            <button
              type="button"
              className="text-button"
              onClick={() => {
                locate(duplicate.id);
                close();
              }}
            >
              定位已有书签
            </button>
            <small>定位后可拖动它，或在编辑中调整区域与排列位置。</small>
          </div>
        )}
        <label>
          标题
          <input
            value={title}
            maxLength={200}
            placeholder="网站名称"
            onChange={e => {
              titleTouched.current = true;
              setTitle(e.target.value);
            }}
          />
        </label>
        {panes.length > 1 ? (
          <label>
            所属区域
            <select value={regionId} onChange={e => handleRegionChange(e.target.value)}>
              {panes.map((pane, idx) => (
                <option key={pane.id} value={pane.id}>
                  {paneDisplayName(pane, idx)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          标签
          <input
            value={tags}
            maxLength={1500}
            placeholder="例如：开发, 工具"
            onChange={e => setTags(e.target.value)}
            list="existing-tags"
          />
        </label>
        <datalist id="existing-tags">
          {[...new Set(library.bookmarks.flatMap(b => b.tags))].map(tag => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
        <small>多个标签用逗号分隔。</small>
        <details>
          <summary>图标与排列位置</summary>
          <label>
            图标网址
            <input
              value={icon}
              maxLength={4096}
              placeholder="留空时使用首字作为图标"
              onChange={e => {
                iconTouched.current = true;
                setIcon(e.target.value);
              }}
            />
          </label>
          <label>
            排列位置
            <input
              type="number"
              min={1}
              max={maxPosition}
              value={position}
              required
              onChange={e => setPosition(e.target.value)}
            />
          </label>
          <small>{panes.length > 1 ? '当前所选区域内的顺序位置。' : '当前区域的顺序位置。'}</small>
        </details>
        {warning && (
          <p className="notice" role="status">
            {warning}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-actions">
          <button type="button" onClick={close} disabled={saving}>
            取消
          </button>
          <button className="primary" disabled={saving}>
            {saving ? '保存中…' : bookmark ? '保存修改' : '保存书签'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function parseIntInRange(raw: string, min: number, max: number): number | null {
  if (!raw.trim()) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

export function SettingsDialog({
  settings,
  close,
  save,
}: {
  settings: Settings;
  close: () => void;
  save: (settings: Settings) => Promise<SaveResult>;
}) {
  const [desktopCols, setDesktopCols] = useState(String(settings.desktop.columns));
  const [mobileCols, setMobileCols] = useState(String(settings.mobile.columns));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    const dc = parseIntInRange(desktopCols, 2, 12);
    if (dc === null) {
      setError('电脑默认列数支持 2–12 列');
      return;
    }
    const mc = parseIntInRange(mobileCols, 2, 6);
    if (mc === null) {
      setError('手机列数支持 2–6 列');
      return;
    }
    setBusy(true);
    try {
      const result = await save({
        ...settings,
        desktop: { ...settings.desktop, columns: dc },
        mobile: { ...settings.mobile, columns: mc },
      });
      if (result.ok) close();
      else if (result.error) setError(result.error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="默认列数" close={busy ? () => {} : close}>
      <form noValidate onSubmit={submit}>
        <p className="subtle">单区模式默认使用电脑列数；多区模式各区域默认按宽度自动排布，也可在「编辑界面」中为单个区域分别指定列数和可视行数。</p>
        <div className="columns settings-columns">
          <label>
            电脑单区列数
            <input
              type="number"
              min={2}
              max={12}
              required
              autoFocus
              value={desktopCols}
              onChange={e => {
                setError('');
                setDesktopCols(e.target.value);
              }}
            />
            <small>支持 2–12 列</small>
          </label>
          <label>
            手机列数
            <input
              type="number"
              min={2}
              max={6}
              required
              value={mobileCols}
              onChange={e => {
                setError('');
                setMobileCols(e.target.value);
              }}
            />
            <small>支持 2–6 列</small>
          </label>
        </div>
        <p className="notice">超出区域可视高度的书签可在各自区域内通过滚轮或触控独立滚动，不显示滚动条。</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-actions">
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            {busy ? '保存中…' : '保存列数'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function AccountDialog({
  user,
  close,
  signedOut,
}: {
  user: User;
  close: () => void;
  signedOut: (notice?: string) => void;
}) {
  const [mode, setMode] = useState<'password' | 'create' | 'server'>('password');
  const defaultServerUrl = IS_EXTENSION ? getDefaultServerUrl() : '';
  const [serverInput, setServerInput] = useState(() => (IS_EXTENSION ? getServerUrl() : ''));
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setError('');
    setMessage('');
    if (mode === 'server') {
      setBusy(true);
      try {
        const res = await saveServerUrl(serverInput);
        setServerInput(res.serverUrl);
        if (res.changed) {
          close();
          signedOut('服务器地址已更新，请重新登录');
        } else {
          setMessage('当前已连接此服务器。');
        }
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === 'create') {
      const username = String(data.get('username') || '').trim();
      const password = String(data.get('password') || '');
      if (!USERNAME_PATTERN.test(username)) {
        setError('用户名需为 3–32 位字母、数字、点、横线或下划线');
        return;
      }
      const pwdLen = utf8Length(password);
      if (pwdLen < 10 || pwdLen > 72) {
        setError('初始密码需为 10–72 字节');
        return;
      }
      setBusy(true);
      try {
        await api('/users', 'POST', { username, password });
        setMessage('账号已创建，可以使用新账号登录。');
        form.reset();
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    } else {
      const current = String(data.get('current') || '');
      const password = String(data.get('password') || '');
      if (!current) {
        setError('请输入当前密码');
        return;
      }
      const pwdLen = utf8Length(password);
      if (pwdLen < 10 || pwdLen > 72) {
        setError('新密码需为 10–72 字节');
        return;
      }
      setBusy(true);
      try {
        await api('/password', 'POST', { current, password });
        signedOut('密码已更新，请使用新密码重新登录');
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    }
  }
  return (
    <Modal title={`账号 · ${user.username}`} close={busy ? () => {} : close}>
      <div className="tabs">
        <button
          aria-pressed={mode === 'password'}
          onClick={() => {
            setMode('password');
            setError('');
            setMessage('');
          }}
        >
          修改密码
        </button>
        {user.admin && (
          <button
            aria-pressed={mode === 'create'}
            onClick={() => {
              setMode('create');
              setError('');
              setMessage('');
            }}
          >
            创建账号
          </button>
        )}
        {IS_EXTENSION && (
          <button
            aria-pressed={mode === 'server'}
            onClick={() => {
              setMode('server');
              setServerInput(getServerUrl());
              setError('');
              setMessage('');
            }}
          >
            服务器
          </button>
        )}
      </div>
      <form key={mode} noValidate onSubmit={submit}>
        {mode === 'server' ? (
          <>
            <label>
              服务器地址
              <input
                name="serverUrl"
                type="url"
                value={serverInput}
                placeholder={defaultServerUrl}
                autoComplete="url"
                required
                onChange={e => {
                  setServerInput(e.target.value);
                  setError('');
                  setMessage('');
                }}
              />
            </label>
            <small>
              内置默认：{defaultServerUrl}
              {isCustomServerUrl() ? '（当前已自定义）' : '（当前使用默认地址）'}
            </small>
          </>
        ) : mode === 'create' ? (
          <>
            <label>
              新用户名
              <input
                name="username"
                autoComplete="off"
                pattern="[a-zA-Z0-9_.\-]{3,32}"
                required
                placeholder="3–32 位字母、数字、点、横线或下划线"
              />
            </label>
            <label>
              初始密码
              <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required />
            </label>
            <small>密码至少 10 字节、最多 72 字节。修改后所有设备需重新登录。</small>
          </>
        ) : (
          <>
            <label>
              当前密码
              <input name="current" type="password" autoComplete="current-password" required />
            </label>
            <label>
              新密码
              <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required />
            </label>
            <small>密码至少 10 字节、最多 72 字节。修改后所有设备需重新登录。</small>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="notice" role="status">
            {message}
          </p>
        )}
        <footer className="dialog-actions">
          {mode === 'server' ? (
            <>
              <button
                type="button"
                disabled={busy || (!isCustomServerUrl() && serverInput.trim().replace(/\/+$/, '') === defaultServerUrl)}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  setMessage('');
                  try {
                    const res = await resetServerUrl();
                    setServerInput(res.serverUrl);
                    if (res.changed) {
                      close();
                      signedOut('已恢复默认服务器地址，请重新登录');
                    } else {
                      setMessage('已恢复为默认服务器地址。');
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                恢复默认
              </button>
              <button className="primary" disabled={busy}>
                {busy ? '保存中…' : '保存并切换'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api('/logout', 'POST', {});
                    signedOut('已退出登录');
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                退出登录
              </button>
              <button className="primary" disabled={busy}>
                {busy ? '提交中…' : mode === 'create' ? '创建账号' : '更新密码'}
              </button>
            </>
          )}
        </footer>
      </form>
    </Modal>
  );
}

export function DeleteDialog({
  bookmark,
  close,
  remove,
}: {
  bookmark: Bookmark;
  close: () => void;
  remove: () => Promise<SaveResult>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Modal title="删除书签" close={busy ? () => {} : close}>
      <p>确定删除「{bookmark.title}」？其他设备也会同步删除，此操作不可撤销。</p>
      <a className="delete-url" href={bookmark.url} target="_blank" rel="noreferrer">
        {bookmark.url}
        <ExternalLink size={14} />
      </a>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer className="dialog-actions">
        <button autoFocus disabled={busy} onClick={close}>
          取消
        </button>
        <button
          className="danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            const result = await remove();
            if (result.ok) close();
            else if (result.error) setError(result.error);
            setBusy(false);
          }}
        >
          <Trash2 size={16} />
          {busy ? '删除中…' : '删除书签'}
        </button>
      </footer>
    </Modal>
  );
}

export function ExtensionDialog({ close }: { close: () => void }) {
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <Modal title="浏览器扩展" close={close}>
      <p className="subtle">
        将当前收藏页设为 Edge / Chrome 新标签页，保留浏览器原生地址栏聚焦与历史自动补全；点击书签直接在当前页打开。
      </p>
      <div className="notice">
        扩展采用轻量壳模式，已自动内置当前服务器地址（<code>{currentOrigin}</code>），安装后也可随时修改或恢复默认。之后服务端更新页面和功能时，新标签页会自动同步最新界面，无需重新下载安装。
      </div>
      <ol className="ext-steps">
        <li>
          下载压缩包并解压到一个<strong>固定文件夹</strong>（日常不要删除）。
        </li>
        <li>
          打开 <code>edge://extensions</code>（或 <code>chrome://extensions</code>），开启<strong>开发人员模式</strong>，点击<strong>加载解压缩的扩展</strong>并选中解压目录。
        </li>
        <li>
          在浏览器<strong>设置 → 开始、主页和新建标签页</strong>中，将启动时设为<strong>打开新标签页</strong>。
        </li>
      </ol>
      <footer className="dialog-actions">
        <button type="button" onClick={close}>
          关闭
        </button>
        <a
          className="button-link primary"
          href="/api/extension.zip"
          download="homepage-newtab-extension.zip"
          autoFocus
        >
          <Download size={16} aria-hidden="true" />
          下载扩展包 (.zip)
        </a>
      </footer>
    </Modal>
  );
}
