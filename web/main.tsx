import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { DndContext, DragOverlay, MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, useDroppable, closestCenter, pointerWithin, type DragEndEvent, type DragMoveEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, rectSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Search, Tags, Plus, Settings2, UserRound, ChevronLeft, ChevronRight, X, Bookmark as BookmarkIcon, LoaderCircle, RefreshCw, Ellipsis, Pencil, ArrowLeft } from 'lucide-react';
import { api, APIError, searchBookmarks, moveBookmark, pageSlice, type Bookmark, type Library, type SaveResult, type SessionBootstrap, type User } from './logic';
import { Login, BookmarkEditor, SettingsDialog, AccountDialog, DeleteDialog } from './dialogs';
import './styles.css';

type Dialog = { type: 'add' | 'settings' | 'account' } | { type: 'edit' | 'delete'; bookmark: Bookmark };
const supportsPopover = typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');
function shortLabel(text: string): string {
  return text.length > 48 ? `${text.slice(0, 48)}…` : text;
}
function EditOverlayIcon() {
  return <svg className="site-icon-edit-glyph" viewBox="0 0 28 28" aria-hidden="true">
    <rect className="edit-frame" x="3.5" y="3.5" width="21" height="21" rx="5.5" strokeWidth="2.1" strokeDasharray="5.8 3.52" strokeLinecap="round" />
    <path d="M16.9 9.05a1.485 1.485 0 0 1 2.1 2.1l-6.6 6.6-3.05.95.95-3.05 6.6-6.6Z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    <path d="m15.4 10.55 2.1 2.1" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
  </svg>;
}
function SiteIcon({ bookmark, editing = false }: { bookmark: Bookmark; editing?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [bookmark.icon]);
  const hasImage = Boolean(bookmark.icon && !failed);
  return <span className={`site-icon ${hasImage ? 'has-image' : 'is-fallback'}`} aria-hidden="true">
    {hasImage ? <img src={bookmark.icon} alt="" loading="lazy" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} /> : <span>{bookmark.title.slice(0,1).toLocaleUpperCase()}</span>}
    {editing ? <span className="site-icon-edit"><EditOverlayIcon /></span> : null}
  </span>;
}
function BookmarkTile({ bookmark, disabled, editMode, canEdit, enterEdit, edit, remove, highlighted, draggingRef }: { bookmark: Bookmark; disabled: boolean; editMode: boolean; canEdit: boolean; enterEdit: () => void; edit: () => void; remove: () => void; highlighted: boolean; draggingRef: React.RefObject<boolean> }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: bookmark.id, disabled });
  const label = shortLabel(bookmark.title);
  return <article ref={setNodeRef} data-bookmark-id={bookmark.id} className={`bookmark ${editMode ? 'is-editing' : ''} ${highlighted ? 'highlighted' : ''} ${isDragging ? 'dragging' : ''}`} style={{ transform: CSS.Transform.toString(transform), transition }}>
    <div className="bookmark-inner" onContextMenu={e => { e.preventDefault(); if (!editMode && canEdit && !draggingRef.current) enterEdit(); }}>
      {editMode ? <>
        <button type="button" className="bookmark-link bookmark-edit-trigger" aria-label={`编辑 ${label}`} title={`编辑 ${bookmark.title}`} onClick={edit}>
          <SiteIcon bookmark={bookmark} editing /><span className="bookmark-title">{bookmark.title}</span>
        </button>
        <button type="button" className="bookmark-delete" aria-label={`删除 ${label}`} title={`删除 ${bookmark.title}`} onClick={e => { e.stopPropagation(); remove(); }}>
          <X size={13} strokeWidth={2.5} aria-hidden="true" />
        </button>
      </> : <a className="bookmark-link" href={bookmark.url} target="_blank" rel="noreferrer" title={`${bookmark.title}\n${bookmark.url}`} {...(disabled ? {} : attributes)} {...listeners} role="link" aria-roledescription={disabled ? undefined : '可排序书签'} onClick={e => { if (draggingRef.current) e.preventDefault(); }} onDragStart={e => e.preventDefault()}>
        <SiteIcon bookmark={bookmark} /><span className="bookmark-title">{bookmark.title}</span>
      </a>}
    </div>
  </article>;
}
function Edge({ direction, active }: { direction: 'previous' | 'next'; active: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `edge-${direction}`, disabled: !active });
  return <div ref={setNodeRef} className={`drag-edge ${direction} ${active ? 'enabled' : ''} ${isOver ? 'over' : ''}`} aria-hidden="true">{direction === 'previous' ? <ChevronLeft /> : <ChevronRight />}</div>;
}
function Empty({ filtered, add, clear }: { filtered: boolean; add: () => void; clear: () => void }) {
  return <div className="empty"><BookmarkIcon size={38} strokeWidth={1.25} /><h2>{filtered ? '还没有找到匹配的收藏' : '给常去的网站，留个位置。'}</h2><p>{filtered ? '试试更短的关键词，或取消部分标签。' : '从一个网址开始。之后直接输入，就能快速找到它。'}</p><button className={filtered ? '' : 'primary'} onClick={filtered ? clear : add}>{filtered ? '清空筛选' : <><Plus size={18} />添加第一个书签</>}</button></div>;
}
function Workspace({ user, initialLibrary, signedOut }: { user: User; initialLibrary: Library; signedOut: (notice?: string) => void }) {
  const [library, setLibrary] = useState<Library>(initialLibrary); const current = useRef<Library>(initialLibrary);
  const [error, setError] = useState(''); const [conflict, setConflict] = useState(false); const [busy, setBusy] = useState(false); const busyRef = useRef(false);
  const [query, setQuery] = useState(''); const [inputQuery, setInputQuery] = useState(''); const composing = useRef(false); const [searchFocused, setSearchFocused] = useState(false); const [selected, setSelected] = useState<string[]>([]); const [menuOpen, setMenuOpen] = useState(false); const menuOpenRef = useRef(false); menuOpenRef.current = menuOpen; const [menuView, setMenuView] = useState<'main' | 'tags'>('main'); const [tagQuery, setTagQuery] = useState('');
  const [page, setPage] = useState(0); const [resultPage, setResultPage] = useState(0); const [dialog, setDialog] = useState<Dialog>(); const [editMode, setEditMode] = useState(false);
  const dialogOpenRef = useRef(false); dialogOpenRef.current = !!dialog;
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 700px)').matches);
  const [draft, setDraft] = useState<Bookmark[]>(); const draftRef = useRef<Bookmark[] | undefined>(undefined); const [dragID, setDragID] = useState<string>(); const dragging = useRef(false);
  const [highlight, setHighlight] = useState(''); const searchRef = useRef<HTMLInputElement>(null); const menuRef = useRef<HTMLDivElement>(null); const menuTriggerRef = useRef<HTMLButtonElement>(null); const tagsEntryRef = useRef<HTMLButtonElement>(null); const tagsBackRef = useRef<HTMLButtonElement>(null); const popoverDismissedAt = useRef(0); const surface = useRef<HTMLElement>(null);
  const edgeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined); const edgeDirection = useRef(''); const pointer = useRef({ x:0, y:0 });
  const touchStart = useRef<{ x:number; y:number; time:number } | undefined>(undefined); const visiblePageRef = useRef(0); const maxPageRef = useRef(1); const pageStartRef = useRef(0); const dragSourcePage = useRef(0); const keyboardDrag = useRef(false);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 320, tolerance: 7 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const replace = useCallback((next: Library) => { current.current = next; setLibrary(next); }, []);
  const reload = useCallback(async () => { setError(''); try { replace(await api<Library>('/library')); setConflict(false); } catch (err) { if (err instanceof APIError && err.status === 401) signedOut('登录状态已失效，请重新登录'); else setError((err as Error).message); } }, [replace, signedOut]);
  useEffect(() => { const media = matchMedia('(max-width: 700px)'); const change = () => setMobile(media.matches); media.addEventListener('change',change); return () => media.removeEventListener('change',change); }, []);
  // Refresh on returning to the page, never over a pending edit or drag.
  useEffect(() => { const refresh = () => { if (!busyRef.current && !dialog && !dragging.current && !conflict) void reload(); }; window.addEventListener('focus',refresh); return () => window.removeEventListener('focus',refresh); }, [dialog, conflict, reload]);
  const closeMenu = useCallback((restoreFocus = false) => {
    if (supportsPopover) {
      const el = menuRef.current;
      if (el?.matches(':popover-open')) el.hidePopover();
    } else {
      setMenuOpen(false);
      setMenuView('main');
      setTagQuery('');
    }
    if (restoreFocus) menuTriggerRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (supportsPopover || !menuOpen) return;
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !menuTriggerRef.current?.contains(target)) closeMenu(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menuOpen, closeMenu]);
  useEffect(() => { if (editMode && (conflict || library.bookmarks.length === 0)) setEditMode(false); }, [editMode, conflict, library.bookmarks.length]);
  useEffect(() => {
    if (!editMode) return;
    let blankDown = false;
    const ignore = 'button, a, input, select, textarea, summary, label, dialog, .topbar-popover, .searchbox, .bookmark-inner';
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      blankDown = !dialogOpenRef.current && e.button === 0 && !!target && target.isConnected && !target.closest(ignore);
    };
    const onClick = (e: MouseEvent) => {
      const wasBlank = blankDown;
      blankDown = false;
      if (!wasBlank || dialogOpenRef.current || e.button !== 0 || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (!target || !target.isConnected || target.closest(ignore)) return;
      setEditMode(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('click', onClick); };
  }, [editMode]);
  useEffect(() => {
    const input = (event: KeyboardEvent) => {
      if (dialog || dragging.current || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      const editable = target.closest('input,textarea,select,[contenteditable="true"]');
      if (editable && target !== searchRef.current) return;
      const isPopoverOpen = supportsPopover ? Boolean(menuRef.current?.matches(':popover-open')) : menuOpenRef.current;
      if (event.key === 'Escape') {
        if (event.isComposing || composing.current) return;
        if (isPopoverOpen || performance.now() - popoverDismissedAt.current < 50) {
          if (!supportsPopover) closeMenu(true);
          return;
        }
        if (editMode) {
          if (target === searchRef.current && inputQuery) { setInputQuery(''); setQuery(''); setResultPage(0); return; }
          setEditMode(false); return;
        }
        setInputQuery(''); setQuery(''); setSelected([]); setResultPage(0); setSearchFocused(false); searchRef.current?.blur(); return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!editable && (event.key.length === 1 || event.key === 'Process' || event.keyCode === 229)) {
        // Focus before the browser's default text/composition insertion, rather than synthesizing characters.
        if (target.closest('button,a') && (event.key === ' ' || event.key === 'Enter')) return;
        if (isPopoverOpen) closeMenu(false);
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', input); return () => window.removeEventListener('keydown', input);
  }, [dialog, editMode, inputQuery, closeMenu]);
  useEffect(() => () => { clearTimeout(edgeTimer.current); }, []);
  const save = async (next: Library, inline = false): Promise<SaveResult> => {
    if (busyRef.current || conflict) {
      const msg = '请先刷新最新收藏，再保存修改。';
      if (!inline) setError(msg);
      return { ok: false, error: msg };
    }
    busyRef.current = true; setBusy(true); if (!inline) setError('');
    try { replace(await api<Library>('/library','PUT',next)); setError(''); return { ok: true }; }
    catch (err) {
      const msg = (err as Error).message;
      if (err instanceof APIError && err.status === 409) { setConflict(true); setError(msg); }
      else if (err instanceof APIError && err.status === 401) { signedOut('登录状态已失效，请重新登录'); }
      else if (!inline) { setError(msg); }
      return { ok: false, error: msg };
    }
    finally { busyRef.current = false; setBusy(false); }
  };
  const bookmarks = draft || library?.bookmarks || [];
  const allTags = useMemo(() => [...new Set((library?.bookmarks || []).flatMap(b => b.tags))].sort((a,b) => a.localeCompare(b,'zh-CN')), [library?.bookmarks]);
  const filtered = !!query.trim() || !!selected.length;
  const results = useMemo(() => searchBookmarks(bookmarks,query,selected),[bookmarks,query,selected]);
  const grid = library?.settings[mobile ? 'mobile' : 'desktop'] || { columns:mobile ? 4 : 8, rows:4 };
  const capacity = grid.columns * grid.rows;
  const items = filtered ? results : bookmarks;
  const pages = Math.max(1,Math.ceil(items.length/capacity)); const activePage = Math.min(filtered ? resultPage : page,pages-1);
  visiblePageRef.current = activePage; maxPageRef.current = pages; pageStartRef.current = activePage * capacity;
  const visible = pageSlice(items,activePage,grid);
  const changePage = (next: number) => { const bounded = Math.max(0,Math.min(next,pages-1)); if (filtered) setResultPage(bounded); else setPage(bounded); };
  const clearFilters = () => { setInputQuery(''); setQuery(''); setSelected([]); setResultPage(0); };
  const locate = (id: string) => { clearFilters(); const index = current.current?.bookmarks.findIndex(b => b.id === id) ?? -1; if (index >= 0) { setPage(Math.floor(index/capacity)); setHighlight(id); setTimeout(() => setHighlight(''),2500); } };
  function stopEdge() { clearTimeout(edgeTimer.current); edgeTimer.current = undefined; edgeDirection.current = ''; }
  function dragMove(event: DragMoveEvent) {
    const activator = event.activatorEvent; const touch = 'touches' in activator ? (activator as TouchEvent).touches[0] : undefined;
    const mouse = activator as MouseEvent;
    const x = (touch?.clientX ?? mouse.clientX ?? 0) + event.delta.x; const y = (touch?.clientY ?? mouse.clientY ?? 0) + event.delta.y; pointer.current = { x,y };
    if (keyboardDrag.current) return;
    const rect = surface.current?.getBoundingClientRect(); if (!rect) return;
    if (x < rect.left - 16 || x > rect.right + 16 || y < rect.top || y > rect.bottom) { stopEdge(); return; }
    const direction = x < rect.left + 44 ? 'previous' : x > rect.right - 44 ? 'next' : '';
    if (!direction || (direction === 'previous' && visiblePageRef.current === 0) || (direction === 'next' && visiblePageRef.current >= maxPageRef.current - 1)) { stopEdge(); return; }
    if (edgeDirection.current === direction) return;
    stopEdge(); edgeDirection.current = direction;
    const flip = () => {
      const step = direction === 'next' ? 1 : -1; const nextPage = Math.max(0,Math.min(visiblePageRef.current + step,maxPageRef.current-1));
      if (nextPage === visiblePageRef.current) return;
      visiblePageRef.current = nextPage; setPage(nextPage);
      if (draftRef.current) { const next = moveBookmark(draftRef.current,String(event.active.id),nextPage * capacity); draftRef.current = next; setDraft(next); }
      edgeTimer.current = setTimeout(flip,800);
    };
    edgeTimer.current = setTimeout(flip,650);
  }
  async function dragEnd(event: DragEndEvent) {
    stopEdge(); setDragID(undefined); setTimeout(() => { dragging.current = false; },150);
    const old = current.current; if (!old) return;
    let next = draftRef.current || old.bookmarks;
    const rect = surface.current?.getBoundingClientRect();
    const inside = keyboardDrag.current || (rect && pointer.current.x >= rect.left - 16 && pointer.current.x <= rect.right + 16 && pointer.current.y >= rect.top && pointer.current.y <= rect.bottom);
    if (!inside) { setPage(dragSourcePage.current); setDraft(undefined); draftRef.current = undefined; return; }
    if (event.over && !String(event.over.id).startsWith('edge-')) { const index = next.findIndex(b => b.id === event.over!.id); if (index >= 0) next = moveBookmark(next,String(event.active.id),index); }
    else if (visiblePageRef.current !== dragSourcePage.current) next = moveBookmark(next,String(event.active.id),pageStartRef.current);
    if (next.some((b,i) => b.id !== old.bookmarks[i]?.id)) { setDraft(next); const res = await save({ ...old, bookmarks:next }); if (!res.ok) setPage(dragSourcePage.current); }
    setDraft(undefined); draftRef.current = undefined;
  }
  async function saveBookmark(bookmark: Bookmark, position = 0): Promise<SaveResult> {
    const old = current.current; const existing = old.bookmarks.findIndex(b => b.id === bookmark.id);
    let next = existing < 0 ? [...old.bookmarks,bookmark] : old.bookmarks.map(b => b.id === bookmark.id ? bookmark : b);
    next = moveBookmark(next,bookmark.id,position); const res = await save({ ...old,bookmarks:next }, true); if (res.ok) locate(bookmark.id); return res;
  }
  const activeBookmark = bookmarks.find(b => b.id === dragID);
  const pageNumbers = Array.from({length:pages},(_,i)=>i).filter(i => pages<=9 || i===0 || i===pages-1 || Math.abs(i-activePage)<=2);
  const searchExpanded = searchFocused || Boolean(inputQuery);
  const showMeta = filtered || editMode || busy;
  return <div className="app-shell">
    <header className="topbar">
      <div className={`searchbox ${searchExpanded ? 'is-expanded' : ''}`} role="search" onPointerDown={e => { if (searchExpanded && e.target !== searchRef.current && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); searchRef.current?.focus(); } }}>
        <Search size={18} strokeWidth={1.85} aria-hidden="true" />
        <input ref={searchRef} value={inputQuery} aria-label="搜索收藏" placeholder="搜索收藏" title={searchExpanded ? undefined : '搜索收藏'} onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={e => { composing.current = false; setInputQuery(e.currentTarget.value); setQuery(e.currentTarget.value); setResultPage(0); }} onChange={e => { setInputQuery(e.target.value); if (!composing.current) { setQuery(e.target.value); setResultPage(0); } }} autoComplete="off" spellCheck={false} />
        {inputQuery ? <button type="button" className="icon-button search-clear" aria-label="清空搜索" onPointerDown={e => e.preventDefault()} onClick={() => { setInputQuery(''); setQuery(''); setResultPage(0); searchRef.current?.focus(); }}><X size={15} /></button> : null}
      </div>
      <div className="menu-anchor">
        <button ref={menuTriggerRef} type="button" className={`icon-button menu-trigger ${menuOpen ? 'is-open' : ''}`} aria-label="菜单" title="菜单" aria-expanded={menuOpen} aria-controls="topbar-menu" popoverTarget={supportsPopover ? 'topbar-menu' : undefined} onClick={supportsPopover ? undefined : () => setMenuOpen(prev => { const next = !prev; if (!next) { setMenuView('main'); setTagQuery(''); } return next; })}>
          <Ellipsis size={19} strokeWidth={1.85} aria-hidden="true" />
          {selected.length > 0 ? <span className="menu-badge-dot" aria-hidden="true" /> : null}
        </button>
        <div id="topbar-menu" ref={menuRef} popover="auto" data-open={!supportsPopover && menuOpen ? 'true' : undefined} className={`topbar-popover ${menuView === 'tags' ? 'is-tags' : ''}`} aria-label={menuView === 'tags' ? '按标签筛选' : '菜单'} onToggle={e => { const open = (e.nativeEvent as ToggleEvent).newState === 'open'; setMenuOpen(open); if (!open) { popoverDismissedAt.current = performance.now(); setMenuView('main'); setTagQuery(''); } }}>
          {menuView === 'main' ? <div className="menu-list">
            <button type="button" className="menu-item menu-item-primary" disabled={busy || conflict} onClick={() => { closeMenu(true); setDialog({ type: 'add' }); }}><Plus size={16} aria-hidden="true" /><span>添加书签</span></button>
            <button ref={tagsEntryRef} type="button" className="menu-item" onClick={() => { setMenuView('tags'); queueMicrotask(() => tagsBackRef.current?.focus({ preventScroll: true })); }}><Tags size={16} aria-hidden="true" /><span>标签筛选</span><span className="menu-trail">{selected.length ? <span className="menu-count">{selected.length}</span> : null}<ChevronRight size={15} aria-hidden="true" /></span></button>
            <button type="button" className="menu-item" disabled={busy || conflict || bookmarks.length === 0} onClick={() => { closeMenu(true); setEditMode(prev => !prev); }}><Pencil size={16} aria-hidden="true" /><span>{editMode ? '完成编辑' : '编辑书签'}</span></button>
            <hr className="menu-sep" />
            <button type="button" className="menu-item" disabled={busy || conflict} onClick={() => { closeMenu(true); setDialog({ type: 'settings' }); }}><Settings2 size={16} aria-hidden="true" /><span>布局设置</span></button>
            <button type="button" className="menu-item" onClick={() => { closeMenu(true); setDialog({ type: 'account' }); }}><UserRound size={16} aria-hidden="true" /><span>账号</span><span className="menu-meta">{user.username}</span></button>
          </div> : <div className="tag-panel">
            <div className="panel-title">
              <button ref={tagsBackRef} type="button" className="icon-button panel-icon-btn" onClick={() => { setMenuView('main'); setTagQuery(''); queueMicrotask(() => tagsEntryRef.current?.focus({ preventScroll: true })); }} aria-label="返回菜单"><ArrowLeft size={16} /></button>
              <strong>按标签筛选</strong>
              <button type="button" className="icon-button panel-icon-btn" onClick={() => closeMenu(true)} aria-label="关闭标签面板"><X size={16} /></button>
            </div>
            {allTags.length > 12 && <input aria-label="查找标签" placeholder="查找标签" value={tagQuery} onChange={e => setTagQuery(e.target.value)} />}
            <div className="tag-list">{allTags.filter(t => t.toLocaleLowerCase().includes(tagQuery.toLocaleLowerCase())).map(tag => <button type="button" className="tag-chip" key={tag} aria-pressed={selected.includes(tag)} onClick={() => { setSelected(prev => prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]); setResultPage(0); }}>{tag}</button>)}{!allTags.length && <p className="subtle">编辑书签时添加标签，就会显示在这里。</p>}</div>
            <footer className="tag-panel-footer"><small>多个标签匹配任意一个</small><button type="button" className="text-button" onClick={() => { setSelected([]); setTagQuery(''); }}>清空</button></footer>
          </div>}
        </div>
      </div>
    </header>
    {error && <div className="error-banner" role="alert"><span>{error}</span><button type="button" onClick={() => void reload()} disabled={busy}><RefreshCw size={15}/>刷新收藏</button><button type="button" className="icon-button" aria-label="关闭错误提示" onClick={() => setError('')}><X size={16}/></button></div>}
    <div className={`collection-meta ${showMeta ? 'is-visible' : ''}`}>
      {filtered ? <><span>找到 {results.length} 个收藏</span>{selected.map(tag => <button key={tag} type="button" className="active-tag-chip" aria-label={`移除标签 ${tag}`} onClick={() => { setSelected(prev => prev.filter(t => t !== tag)); setResultPage(0); }}><span>{tag}</span><X size={12} aria-hidden="true" /></button>)}<button type="button" className="text-button" onClick={clearFilters}>{selected.length ? '清空筛选' : '清空搜索'}</button></> : null}
      {editMode ? <span className="edit-mode-bar" role="status"><span>{mobile ? '编辑模式 · 点空白退出' : '编辑模式 · 点击图标修改，点击空白退出'}</span><button type="button" className="text-button" onClick={() => setEditMode(false)}>完成</button></span> : null}
      {busy ? <span className="save-status" role="status">保存中…</span> : null}
    </div>
    <DndContext sensors={sensors} collisionDetection={args => { const hit = pointerWithin(args); return hit.length ? hit : closestCenter(args); }} onDragStart={event => { dragging.current=true; setDragID(String(event.active.id)); draftRef.current=current.current.bookmarks; setDraft(current.current.bookmarks); dragSourcePage.current=visiblePageRef.current; keyboardDrag.current=event.activatorEvent instanceof KeyboardEvent; }} onDragMove={dragMove} onDragEnd={event => void dragEnd(event)} onDragCancel={() => { stopEdge(); setDragID(undefined); setDraft(undefined); draftRef.current=undefined; setPage(dragSourcePage.current); setTimeout(()=>{dragging.current=false;},150); }} accessibility={{ screenReaderInstructions:{draggable:'按空格拾取书签，方向键调整位置，再按空格放下，Escape 取消。在书签上右键或按菜单键进入编辑模式。'}, announcements:{onDragStart:()=> '已拾取书签',onDragEnd:()=> '书签已放下',onDragCancel:()=> '已取消移动',onDragOver:()=>undefined,onDragMove:()=>undefined} }}>
      <main ref={surface} className={`collection ${dragID ? 'is-dragging' : ''}`} aria-label={filtered ? '搜索结果' : '书签网格'} onTouchStart={e => { if (e.touches.length===1) touchStart.current={x:e.touches[0].clientX,y:e.touches[0].clientY,time:Date.now()}; }} onTouchEnd={e => { const start=touchStart.current;touchStart.current=undefined;if (!start || dragging.current || Date.now()-start.time>700) return;const dx=e.changedTouches[0].clientX-start.x;const dy=e.changedTouches[0].clientY-start.y;if(Math.abs(dx)>65&&Math.abs(dx)>Math.abs(dy)*1.5)changePage(activePage+(dx<0?1:-1)); }} onWheel={e => { if (dragging.current||dialog||Math.abs(e.deltaX)<40||Math.abs(e.deltaX)<=Math.abs(e.deltaY))return;const now=Date.now();if(now-(surface.current?.dataset.wheelTime?Number(surface.current.dataset.wheelTime):0)>450){surface.current!.dataset.wheelTime=String(now);changePage(activePage+(e.deltaX>0?1:-1));} }}>
        <Edge direction="previous" active={!!dragID&&activePage>0}/><Edge direction="next" active={!!dragID&&activePage<pages-1}/>
        {visible.length ? <SortableContext items={visible.map(b=>b.id)} strategy={rectSortingStrategy}><div className="bookmark-grid" style={{'--columns':grid.columns,'--rows':grid.rows} as CSSProperties}>{visible.map(bookmark => <BookmarkTile key={bookmark.id} bookmark={bookmark} disabled={editMode||filtered||busy||conflict} editMode={editMode} canEdit={!busy&&!conflict} enterEdit={()=>setEditMode(true)} edit={()=>setDialog({type:'edit',bookmark})} remove={()=>setDialog({type:'delete',bookmark})} highlighted={bookmark.id===highlight} draggingRef={dragging}/>)}</div></SortableContext> : <Empty filtered={filtered} add={()=>setDialog({type:'add'})} clear={clearFilters}/>}
      </main><DragOverlay dropAnimation={null}>{activeBookmark ? <div className="drag-preview"><SiteIcon bookmark={activeBookmark}/><span>{activeBookmark.title}</span></div> : null}</DragOverlay>
    </DndContext>
    <footer className="bottom-bar">{pages > 1 ? <><nav className="pagination" aria-label="收藏分页"><button type="button" className="icon-button" disabled={activePage===0||!!dragID} aria-label="上一页" onClick={()=>changePage(activePage-1)}><ChevronLeft size={20}/></button><div className="page-dots">{pageNumbers.map((number,i)=><span key={number}>{i>0&&number-pageNumbers[i-1]>1?<span className="ellipsis">…</span>:null}<button type="button" className={`page-dot ${activePage===number?'active':''}`} aria-label={`第 ${number+1} 页`} aria-current={activePage===number?'page':undefined} disabled={!!dragID} onClick={()=>changePage(number)}/></span>)}</div><button type="button" className="icon-button" disabled={activePage===pages-1||!!dragID} aria-label="下一页" onClick={()=>changePage(activePage+1)}><ChevronRight size={20}/></button></nav><span className="page-count" aria-live="polite">{activePage+1} / {pages}</span></> : null}</footer>
    {dialog?.type==='add'||dialog?.type==='edit'?<BookmarkEditor bookmark={dialog.type==='edit'?dialog.bookmark:undefined} library={library} close={()=>setDialog(undefined)} save={saveBookmark} locate={locate}/>:null}
    {dialog?.type==='delete'?<DeleteDialog bookmark={dialog.bookmark} close={()=>setDialog(undefined)} remove={()=>save({...current.current,bookmarks:current.current.bookmarks.filter(b=>b.id!==dialog.bookmark.id)}, true)}/>:null}
    {dialog?.type==='settings'?<SettingsDialog settings={library.settings} close={()=>setDialog(undefined)} save={async settings=>{const res=await save({...current.current,settings}, true);if(res.ok){setPage(0);setResultPage(0);}return res;}}/>:null}
    {dialog?.type==='account'?<AccountDialog user={user} close={()=>setDialog(undefined)} signedOut={signedOut}/>:null}
  </div>;
}
function App() {
  const [session,setSession] = useState<SessionBootstrap>(); const [loading,setLoading] = useState(true); const [error,setError]=useState(''); const [loginNotice,setLoginNotice]=useState('');
  const load = useCallback(async()=>{setError('');try{setSession(await api<SessionBootstrap>('/bootstrap'));}catch(err){if(!(err instanceof APIError&&err.status===401))setError((err as Error).message);}finally{setLoading(false);}},[]);
  useEffect(()=>{void load();},[load]);
  const signedOut=useCallback((notice = '')=>{setLoginNotice(notice);setSession(undefined);},[]);
  const loggedIn=useCallback((next: SessionBootstrap)=>{setLoginNotice('');setSession(next);},[]);
  if(loading)return <main className="loading"><LoaderCircle className="spin"/>正在打开收藏…</main>;
  if(error)return <main className="loading" role="alert"><p>{error}</p><button onClick={()=>void load()}>重新连接</button></main>;
  return session?<Workspace key={session.id} user={session} initialLibrary={session.library} signedOut={signedOut}/>:<Login loggedIn={loggedIn} notice={loginNotice}/>;
}
createRoot(document.getElementById('root')!).render(<App/>);
