import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { X, LoaderCircle, Trash2, ExternalLink } from 'lucide-react';
import { api, normalizeURL, type Bookmark, type Library, type Settings, type User } from './logic';

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === ref.current) { const box = ref.current!.getBoundingClientRect(); if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close(); } }}>
    <header className="dialog-header"><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" onClick={close} aria-label="关闭"><X size={20} /></button></header>{children}
  </dialog>;
}
export function Login({ loggedIn }: { loggedIn: (user: User) => void }) {
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget); setBusy(true); setError('');
    try { loggedIn(await api<User>('/login', 'POST', Object.fromEntries(form))); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return <main className="login"><div className="login-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M9 6h14v21l-7-5-7 5z" /></svg></div><h1>好网站，留在这里。</h1><p>登录你的收藏，继续探索。</p><form onSubmit={submit}>
    <label>用户名<input name="username" autoComplete="username" required maxLength={32} autoFocus /></label>
    <label>密码<input name="password" type="password" autoComplete="current-password" required maxLength={72} /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="primary full" disabled={busy}>{busy ? <LoaderCircle size={18} className="spin" /> : null}{busy ? '正在登录…' : '登录'}</button>
  </form><small>私人收藏空间 · 账号由管理员创建</small></main>;
}
export function BookmarkEditor({ bookmark, library, close, save, locate }: { bookmark?: Bookmark; library: Library; close: () => void; save: (bookmark: Bookmark, position?: number) => Promise<boolean>; locate: (id: string) => void }) {
  const [url, setURL] = useState(bookmark?.url || ''); const [title, setTitle] = useState(bookmark?.title || ''); const [icon, setIcon] = useState(bookmark?.icon || ''); const [tags, setTags] = useState(bookmark?.tags.join(', ') || '');
  const [position, setPosition] = useState(bookmark ? library.bookmarks.findIndex(b => b.id === bookmark.id) + 1 : library.bookmarks.length + 1);
  const [error, setError] = useState(''); const [warning, setWarning] = useState(''); const [loading, setLoading] = useState(false); const [saving, setSaving] = useState(false); const [duplicate, setDuplicate] = useState<Bookmark>();
  const latestURL = useRef(url); latestURL.current = url; const titleTouched = useRef(!!bookmark); const iconTouched = useRef(!!bookmark); const requestID = useRef(0); const fetchedURL = useRef('');
  useEffect(() => () => { requestID.current++; }, []);
  async function metadata(force = false) {
    let normalized: string; try { normalized = normalizeURL(url); } catch { return; }
    if (!force && (normalized === fetchedURL.current || normalized === bookmark?.url)) return;
    const duplicate = library.bookmarks.find(b => b.url === normalized && b.id !== bookmark?.id);
    if (duplicate) { setDuplicate(duplicate); return; }
    setDuplicate(undefined); setLoading(true); setWarning(''); const request = ++requestID.current; const original = url;
    try {
      const data = await api<{ title: string; icon: string; warning: string }>('/metadata', 'POST', { url: normalized });
      if (request !== requestID.current || original !== latestURL.current) return;
      fetchedURL.current = normalized;
      if (!titleTouched.current) setTitle(data.title); if (!iconTouched.current) setIcon(data.icon); setWarning(data.warning);
    } catch (err) { if (request === requestID.current) setWarning((err as Error).message); }
    finally { if (request === requestID.current) setLoading(false); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    try {
      const normalized = normalizeURL(url); const existing = library.bookmarks.find(b => b.url === normalized && b.id !== bookmark?.id);
      if (existing) { setDuplicate(existing); return; }
      const next: Bookmark = { id: bookmark?.id || crypto.randomUUID(), url: normalized, title: title.trim() || new URL(normalized).hostname, icon: icon.trim() ? normalizeURL(icon) : '', tags: [...new Set(tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))] };
      setSaving(true); if (await save(next, position - 1)) close();
    } catch (err) { setError((err as Error).message); } finally { setSaving(false); }
  }
  return <Modal title={bookmark ? '编辑书签' : '添加书签'} close={saving ? () => {} : close}><form onSubmit={submit}>
    <label>网址<input name="url" value={url} placeholder="https://example.com" required maxLength={4096} autoFocus onChange={e => { setURL(e.target.value); setDuplicate(undefined); }} onBlur={() => void metadata()} autoComplete="url" /></label>
    <div className="field-note"><span>粘贴网址，自动获取标题和图标</span><button type="button" className="text-button" disabled={loading || !url} onClick={() => void metadata(true)}>{loading ? '获取中…' : '重新获取'}</button></div>
    {duplicate && <div className="notice">这个网址已收藏为「{duplicate.title}」。<button type="button" className="text-button" onClick={() => { locate(duplicate.id); close(); }}>定位已有书签</button><small>定位后可拖动它，或在编辑中修改排列位置。</small></div>}
    <label>标题<input value={title} maxLength={200} placeholder="网站名称" onChange={e => { titleTouched.current = true; setTitle(e.target.value); }} /></label>
    <label>标签<input value={tags} maxLength={1500} placeholder="例如：开发, 工具" onChange={e => setTags(e.target.value)} list="existing-tags" /></label>
    <datalist id="existing-tags">{[...new Set(library.bookmarks.flatMap(b => b.tags))].map(tag => <option key={tag} value={tag} />)}</datalist><small>多个标签用逗号分隔。</small>
    <details><summary>图标与排列位置</summary><label>图标网址<input value={icon} maxLength={4096} placeholder="留空时使用首字作为图标" onChange={e => { iconTouched.current = true; setIcon(e.target.value); }} /></label><label>排列位置<input type="number" min={1} max={library.bookmarks.length + (bookmark ? 0 : 1)} value={position} required onChange={e => setPosition(Number(e.target.value))} /></label><small>共享顺序中的位置；页码会根据设备容量自动计算。</small></details>
    {warning && <p className="notice" role="status">{warning}</p>}{error && <p className="form-error" role="alert">{error}</p>}
    <footer className="dialog-actions"><button type="button" onClick={close} disabled={saving}>取消</button><button className="primary" disabled={saving}>{saving ? '保存中…' : '保存书签'}</button></footer>
  </form></Modal>;
}
export function SettingsDialog({ settings, close, save }: { settings: Settings; close: () => void; save: (settings: Settings) => Promise<boolean> }) {
  const [value, setValue] = useState(settings); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); if (await save(value)) close(); setBusy(false); }
  return <Modal title="布局设置" close={busy ? () => {} : close}><form onSubmit={submit}><p className="subtle">电脑和手机共用书签顺序，各自按网格容量分页。</p>
    {(['desktop', 'mobile'] as const).map(device => <fieldset key={device}><legend>{device === 'desktop' ? '电脑' : '手机'}<small>每页 {value[device].columns * value[device].rows} 个</small></legend><div className="columns">
      {(['columns','rows'] as const).map(field => <label key={field}>{field === 'columns' ? '列数' : '行数'}<input type="number" min={field === 'columns' ? 2 : 1} max={field === 'rows' ? 8 : device === 'mobile' ? 6 : 12} required value={value[device][field]} onChange={e => setValue({ ...value, [device]: { ...value[device], [field]: Number(e.target.value) } })} /></label>)}
    </div></fieldset>)}<p className="notice">更改容量只会重新分页，不会改变排列顺序或删除书签。</p><footer className="dialog-actions"><button type="button" onClick={close} disabled={busy}>取消</button><button className="primary" disabled={busy}>{busy ? '保存中…' : '保存布局'}</button></footer></form></Modal>;
}
export function AccountDialog({ user, close, signedOut }: { user: User; close: () => void; signedOut: () => void }) {
  const [mode, setMode] = useState<'password' | 'create'>('password'); const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget; setBusy(true); setError(''); setMessage('');
    try { await api(mode === 'create' ? '/users' : '/password', 'POST', Object.fromEntries(new FormData(form))); if (mode === 'password') signedOut(); else { setMessage('账号已创建，可以使用新账号登录。'); form.reset(); } } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  return <Modal title={`账号 · ${user.username}`} close={busy ? () => {} : close}><div className="tabs"><button aria-pressed={mode === 'password'} onClick={() => { setMode('password'); setError(''); setMessage(''); }}>修改密码</button>{user.admin && <button aria-pressed={mode === 'create'} onClick={() => { setMode('create'); setError(''); setMessage(''); }}>创建账号</button>}</div><form key={mode} onSubmit={submit}>
    {mode === 'create' ? <label>新用户名<input name="username" autoComplete="off" pattern="[a-zA-Z0-9_.\-]{3,32}" required placeholder="3–32 位字母、数字、点、横线或下划线" /></label> : <label>当前密码<input name="current" type="password" autoComplete="current-password" required /></label>}
    <label>{mode === 'create' ? '初始密码' : '新密码'}<input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required /></label><small>密码至少 10 字节、最多 72 字节。修改后所有设备需重新登录。</small>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}
    <footer className="dialog-actions"><button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await api('/logout','POST',{}); signedOut(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); } }}>退出登录</button><button className="primary" disabled={busy}>{busy ? '提交中…' : mode === 'create' ? '创建账号' : '更新密码'}</button></footer>
  </form></Modal>;
}
export function DeleteDialog({ bookmark, close, remove }: { bookmark: Bookmark; close: () => void; remove: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  return <Modal title="删除书签" close={busy ? () => {} : close}><p>确定删除「{bookmark.title}」？其他设备也会同步删除，此操作不可撤销。</p><a className="delete-url" href={bookmark.url} target="_blank" rel="noreferrer">{bookmark.url}<ExternalLink size={14} /></a><footer className="dialog-actions"><button disabled={busy} onClick={close}>取消</button><button className="danger" disabled={busy} onClick={async () => { setBusy(true); if (await remove()) close(); setBusy(false); }}><Trash2 size={16} />{busy ? '删除中…' : '删除书签'}</button></footer></Modal>;
}
