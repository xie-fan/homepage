import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  useDroppable,
  closestCenter,
  pointerWithin,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, rectSortingStrategy, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Search,
  Tags,
  Plus,
  LayoutGrid,
  UserRound,
  ChevronRight,
  X,
  Bookmark as BookmarkIcon,
  LoaderCircle,
  RefreshCw,
  Ellipsis,
  Pencil,
  ArrowLeft,
  Puzzle,
  Image as ImageIcon,
  Shuffle,
} from 'lucide-react';
import {
  DEFAULT_BACKGROUND_COLOR,
  api,
  APIError,
  applyLayoutPreset,
  backgroundImageCSS,
  backgroundToneForColor,
  cleanLayoutForSave,
  cloneLayout,
  collectPanes,
  detectPresetId,
  equalizeAllSplits,
  equalizeSplitPair,
  getLayout,
  groupBookmarksByRegion,
  materializeBookmarksForLayout,
  moveBookmarkInRegions,
  paneDisplayName,
  removePane,
  resizeSplitPair,
  resolveRegionId,
  searchBookmarks,
  splitPane,
  swapPanes,
  updatePane,
  upsertBookmarkInRegion,
  utf8Length,
  type BackgroundImage,
  type BackgroundMode,
  type BackgroundRandomResult,
  type BackgroundSettings,
  type Bookmark,
  type LayoutNode,
  type Library,
  type PaneNode,
  type PresetId,
  type SaveResult,
  type SessionBootstrap,
  type SplitDirection,
  type User,
} from './logic';
import { Login, BookmarkEditor, SettingsDialog, AccountDialog, DeleteDialog, ExtensionDialog } from './dialogs';
import { BackgroundDialog } from './background-dialog';
import { useAuthMediaSrc } from './media';
import { LayoutEditorBar, MobileLayoutEditor, PaneEditToolbar, SplitDivider } from './layout-editor';
import { createFilterMotionRegistry, useBookmarkGridMotion, type FilterMotionRegistry } from './grid-motion';
import {
  BOOKMARK_LINK_TARGET,
  IS_EXTENSION,
  clearAuthSession,
  getServerUrl,
  initRuntime,
} from './runtime';
import './styles.css';

type Dialog =
  | { type: 'add'; regionId?: string }
  | { type: 'settings' | 'background' | 'account' | 'extension' }
  | { type: 'edit' | 'delete'; bookmark: Bookmark };

function BackgroundLayer({
  image,
  settings,
  loaded,
  onLoad,
  onError,
}: {
  image: BackgroundImage | null;
  settings?: BackgroundSettings;
  loaded: boolean;
  onLoad: () => void;
  onError: () => void;
}) {
  const { src, error } = useAuthMediaSrc(image?.url);
  useEffect(() => {
    if (error && image) onError();
  }, [error, image, onError]);
  const scrim = settings?.scrim ?? 0;
  const imgStyle = image ? backgroundImageCSS(image, settings) : undefined;
  return (
    <div className="app-bg-layer" aria-hidden="true">
      {image && src ? (
        <img
          key={image.id}
          src={src}
          alt=""
          className={`app-bg-image ${loaded ? 'is-loaded' : ''}`}
          style={imgStyle}
          fetchPriority="high"
          decoding="async"
          draggable={false}
          onLoad={onLoad}
          onError={onError}
        />
      ) : null}
      {image && scrim > 0 ? <div className="app-bg-scrim" style={{ opacity: scrim / 100 }} /> : null}
    </div>
  );
}

const PANE_DROP_PREFIX = 'pane:';
const supportsPopover = typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

function shortLabel(text: string): string {
  return text.length > 48 ? `${text.slice(0, 48)}…` : text;
}

function EditOverlayIcon() {
  return (
    <svg className="site-icon-edit-glyph" viewBox="0 0 28 28" aria-hidden="true">
      <rect
        className="edit-frame"
        x="3.5"
        y="3.5"
        width="21"
        height="21"
        rx="5.5"
        strokeWidth="2.1"
        strokeDasharray="5.8 3.52"
        strokeLinecap="round"
      />
      <path
        d="M16.9 9.05a1.485 1.485 0 0 1 2.1 2.1l-6.6 6.6-3.05.95.95-3.05 6.6-6.6Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="m15.4 10.55 2.1 2.1" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function SiteIcon({ bookmark, editing = false }: { bookmark: Bookmark; editing?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [bookmark.icon]);
  const hasImage = Boolean(bookmark.icon && !failed);
  return (
    <span className={`site-icon ${hasImage ? 'has-image' : 'is-fallback'}`} aria-hidden="true">
      {hasImage ? (
        <img
          src={bookmark.icon}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="site-icon-letter">{bookmark.title.slice(0, 1).toLocaleUpperCase()}</span>
      )}
      {editing ? (
        <span className="site-icon-edit">
          <EditOverlayIcon />
        </span>
      ) : null}
    </span>
  );
}

function BookmarkTile({
  bookmark,
  disabled,
  editMode,
  canEdit,
  preview = false,
  enterEdit,
  edit,
  remove,
  highlighted,
  draggingRef,
}: {
  bookmark: Bookmark;
  disabled: boolean;
  editMode: boolean;
  canEdit: boolean;
  preview?: boolean;
  enterEdit: () => void;
  edit: () => void;
  remove: () => void;
  highlighted: boolean;
  draggingRef: React.RefObject<boolean>;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: bookmark.id,
    disabled: disabled || preview,
  });
  const label = shortLabel(bookmark.title);
  if (preview) {
    return (
      <article className="bookmark is-preview" aria-hidden="true">
        <div className="bookmark-inner">
          <div className="bookmark-link">
            <SiteIcon bookmark={bookmark} />
            <span className="bookmark-title">{bookmark.title}</span>
          </div>
        </div>
      </article>
    );
  }
  return (
    <article
      ref={setNodeRef}
      data-bookmark-id={bookmark.id}
      className={`bookmark ${editMode ? 'is-editing' : ''} ${highlighted ? 'highlighted' : ''} ${isDragging ? 'dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <div
        className="bookmark-inner"
        onContextMenu={e => {
          e.preventDefault();
          if (!editMode && canEdit && !draggingRef.current) enterEdit();
        }}
      >
        {editMode ? (
          <>
            <button
              type="button"
              className="bookmark-link bookmark-edit-trigger"
              aria-label={`编辑 ${label}`}
              title={`编辑 ${bookmark.title}`}
              onClick={edit}
            >
              <SiteIcon bookmark={bookmark} editing />
              <span className="bookmark-title">{bookmark.title}</span>
            </button>
            <button
              type="button"
              className="bookmark-delete"
              aria-label={`删除 ${label}`}
              title={`删除 ${bookmark.title}`}
              onClick={e => {
                e.stopPropagation();
                remove();
              }}
            >
              <X size={13} strokeWidth={2.5} aria-hidden="true" />
            </button>
          </>
        ) : (
          <a
            className="bookmark-link"
            href={bookmark.url}
            target={BOOKMARK_LINK_TARGET}
            rel="noreferrer"
            title={`${bookmark.title}\n${bookmark.url}`}
            {...(disabled ? {} : attributes)}
            {...listeners}
            role="link"
            aria-roledescription={disabled ? undefined : '可排序书签'}
            onClick={e => {
              if (draggingRef.current) e.preventDefault();
            }}
            onDragStart={e => e.preventDefault()}
          >
            <SiteIcon bookmark={bookmark} />
            <span className="bookmark-title">{bookmark.title}</span>
          </a>
        )}
      </div>
    </article>
  );
}

function Empty({ filtered, add, clear }: { filtered: boolean; add: () => void; clear: () => void }) {
  return (
    <div className="empty">
      <BookmarkIcon size={38} strokeWidth={1.25} />
      <h2>{filtered ? '还没有找到匹配的收藏' : '给常去的网站，留个位置。'}</h2>
      <p>{filtered ? '试试更短的关键词，或取消部分标签。' : '从一个网址开始。之后直接输入，就能快速找到它。'}</p>
      <button className={filtered ? '' : 'primary'} onClick={filtered ? clear : add}>
        {filtered ? (
          '清空筛选'
        ) : (
          <>
            <Plus size={18} />
            添加第一个书签
          </>
        )}
      </button>
    </div>
  );
}

function gridStyleForPane(
  pane: PaneNode,
  isSingle: boolean,
  mobile: boolean,
  desktopDefault: number,
  mobileDefault: number,
): { className: string; style: CSSProperties } {
  if (mobile) {
    return { className: 'bookmark-grid is-fixed', style: { '--columns': mobileDefault } as CSSProperties };
  }
  const style: Record<string, number> = {};
  const classes = ['bookmark-grid'];
  if (pane.columns && pane.columns >= 2 && pane.columns <= 12) {
    classes.push('is-fixed');
    style['--columns'] = pane.columns;
  } else if (isSingle) {
    classes.push('is-fixed');
    style['--columns'] = desktopDefault;
  } else {
    classes.push('is-auto');
  }
  if (pane.rows && pane.rows >= 1 && pane.rows <= 12) {
    classes.push('has-rows');
    style['--rows'] = pane.rows;
  }
  return { className: classes.join(' '), style: style as CSSProperties };
}

function RegionPane({
  pane,
  index,
  paneCount,
  items,
  totalCount,
  mobile,
  filtered,
  editMode,
  layoutEditMode,
  busy,
  conflict,
  desktopDefaultCols,
  mobileDefaultCols,
  isDropTarget,
  isDraggingAny,
  highlight,
  draggingRef,
  layoutRoot,
  swapSourceId,
  filterMotion,
  filterAnimSeq,
  onAddInRegion,
  onClearFilters,
  onEnterEdit,
  onEditBookmark,
  onDeleteBookmark,
  onRenamePane,
  onChangePaneColumns,
  onChangePaneRows,
  onSplitPane,
  onSwapPane,
  onRemovePane,
}: {
  pane: PaneNode;
  index: number;
  paneCount: number;
  items: Bookmark[];
  totalCount: number;
  mobile: boolean;
  filtered: boolean;
  editMode: boolean;
  layoutEditMode: boolean;
  busy: boolean;
  conflict: boolean;
  desktopDefaultCols: number;
  mobileDefaultCols: number;
  isDropTarget: boolean;
  isDraggingAny: boolean;
  highlight: string;
  draggingRef: React.RefObject<boolean>;
  layoutRoot: LayoutNode;
  swapSourceId: string;
  filterMotion: FilterMotionRegistry;
  filterAnimSeq: number;
  onAddInRegion: (regionId: string) => void;
  onClearFilters: () => void;
  onEnterEdit: () => void;
  onEditBookmark: (bookmark: Bookmark) => void;
  onDeleteBookmark: (bookmark: Bookmark) => void;
  onRenamePane: (paneId: string, title: string) => void;
  onChangePaneColumns: (paneId: string, columns?: number) => void;
  onChangePaneRows: (paneId: string, rows?: number) => void;
  onSplitPane: (paneId: string, direction: SplitDirection) => void;
  onSwapPane: (paneId: string) => void;
  onRemovePane: (paneId: string) => void;
}) {
  const { setNodeRef } = useDroppable({
    id: `${PANE_DROP_PREFIX}${pane.id}`,
    disabled: layoutEditMode || editMode || filtered || busy || conflict,
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const exitLayerRef = useRef<HTMLDivElement>(null);
  useBookmarkGridMotion({
    id: `pane:${pane.id}`,
    registry: filterMotion,
    animSeq: filterAnimSeq,
    disabled: layoutEditMode || isDraggingAny,
    scrollRef,
    gridRef,
    exitLayerRef,
  });

  const isSingle = paneCount === 1;
  const trimmedTitle = pane.title?.trim() || '';
  const displayName = paneDisplayName(pane, index);
  const isSwapSource = layoutEditMode && swapSourceId === pane.id;
  const isSwapCandidate = layoutEditMode && Boolean(swapSourceId) && swapSourceId !== pane.id;
  const showHeader = !mobile && Boolean(trimmedTitle);
  const gridMeta = gridStyleForPane(pane, isSingle, mobile, desktopDefaultCols, mobileDefaultCols);
  const canDrag = !editMode && !filtered && !busy && !conflict && !layoutEditMode;

  return (
    <section
      ref={setNodeRef}
      data-region-id={pane.id}
      aria-label={displayName}
      className={[
        'region-pane',
        isSingle ? 'is-single' : 'is-multi',
        layoutEditMode ? 'is-layout-editing' : '',
        isDraggingAny && !isSingle ? 'is-drag-canvas' : '',
        isDropTarget ? 'is-drop-target' : '',
        isSwapSource ? 'is-swap-source' : '',
        isSwapCandidate ? 'is-swap-candidate' : '',
        filtered && !isSingle && items.length === 0 ? 'is-dimmed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={
        isSwapCandidate
          ? () => {
              onSwapPane(pane.id);
            }
          : undefined
      }
    >
      {layoutEditMode ? (
        <PaneEditToolbar
          pane={pane}
          index={index}
          root={layoutRoot}
          paneCount={paneCount}
          bookmarkCount={totalCount}
          defaultDesktopColumns={desktopDefaultCols}
          isSwapSource={isSwapSource}
          isSwapCandidate={isSwapCandidate}
          busy={busy}
          onRename={onRenamePane}
          onChangeColumns={onChangePaneColumns}
          onChangeRows={onChangePaneRows}
          onSplit={onSplitPane}
          onSwap={onSwapPane}
          onRemove={onRemovePane}
        />
      ) : null}

      {showHeader ? (
        <header className={`region-header ${layoutEditMode ? 'is-spacer' : ''}`} aria-hidden={layoutEditMode || undefined}>
          <h2 className="region-title">{trimmedTitle || displayName}</h2>
          {!filtered && !layoutEditMode && !busy && !conflict ? (
            <button
              type="button"
              className="icon-button region-add-btn"
              aria-label={`向${displayName}添加书签`}
              title={`添加到${displayName}`}
              onClick={() => onAddInRegion(pane.id)}
            >
              <Plus size={15} aria-hidden="true" />
            </button>
          ) : null}
        </header>
      ) : null}

      <div ref={scrollRef} className="region-scroll" data-region-scroll={pane.id}>
        {layoutEditMode ? (
          items.length ? (
            <div className={`${gridMeta.className} is-preview-grid`} style={gridMeta.style}>
              {items.map(bookmark => (
                <BookmarkTile
                  key={bookmark.id}
                  bookmark={bookmark}
                  disabled
                  preview
                  editMode={false}
                  canEdit={false}
                  enterEdit={onEnterEdit}
                  edit={() => {}}
                  remove={() => {}}
                  highlighted={false}
                  draggingRef={draggingRef}
                />
              ))}
            </div>
          ) : isSwapCandidate ? (
            <div className="region-empty is-preview-empty">
              <span>点击交换</span>
            </div>
          ) : null
        ) : !filtered && totalCount === 0 && isSingle ? (
          <Empty filtered={false} add={() => onAddInRegion(pane.id)} clear={onClearFilters} />
        ) : items.length === 0 && isDropTarget && isDraggingAny ? (
          <div className="region-empty is-dropping">
            <span>松手放到这里</span>
          </div>
        ) : totalCount > 0 || items.length > 0 ? (
          <SortableContext items={items.map(b => b.id)} strategy={rectSortingStrategy}>
            <div ref={gridRef} className={gridMeta.className} style={gridMeta.style}>
              {items.map(bookmark => (
                <BookmarkTile
                  key={bookmark.id}
                  bookmark={bookmark}
                  disabled={!canDrag}
                  editMode={editMode}
                  canEdit={!busy && !conflict}
                  enterEdit={onEnterEdit}
                  edit={() => onEditBookmark(bookmark)}
                  remove={() => onDeleteBookmark(bookmark)}
                  highlighted={bookmark.id === highlight}
                  draggingRef={draggingRef}
                />
              ))}
            </div>
          </SortableContext>
        ) : null}
      </div>
      {!layoutEditMode ? <div ref={exitLayerRef} className="bookmark-exit-layer" aria-hidden="true" /> : null}
    </section>
  );
}

function MobileFilteredView({
  panes,
  filteredByRegion,
  mobileDefaultCols,
  editMode,
  canEdit,
  highlight,
  draggingRef,
  filterMotion,
  filterAnimSeq,
  onEnterEdit,
  onEditBookmark,
  onDeleteBookmark,
}: {
  panes: PaneNode[];
  filteredByRegion: Map<string, Bookmark[]>;
  mobileDefaultCols: number;
  editMode: boolean;
  canEdit: boolean;
  highlight: string;
  draggingRef: React.RefObject<boolean>;
  filterMotion: FilterMotionRegistry;
  filterAnimSeq: number;
  onEnterEdit: () => void;
  onEditBookmark: (bookmark: Bookmark) => void;
  onDeleteBookmark: (bookmark: Bookmark) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const exitLayerRef = useRef<HTMLDivElement>(null);
  useBookmarkGridMotion({
    id: 'mobile-filtered',
    registry: filterMotion,
    animSeq: filterAnimSeq,
    disabled: false,
    scrollRef,
    gridRef: scrollRef,
    exitLayerRef,
  });

  return (
    <div className="region-pane is-single">
      <div ref={scrollRef} className="region-scroll mobile-filtered-scroll">
        {panes.map(pane => {
          const hits = filteredByRegion.get(pane.id) || [];
          if (!hits.length) return null;
          const title = pane.title?.trim();
          return (
            <section key={pane.id} className="mobile-filtered-group">
              {title ? <h2 className="region-title">{title}</h2> : null}
              <div className="bookmark-grid is-fixed" style={{ '--columns': mobileDefaultCols } as CSSProperties}>
                {hits.map(bookmark => (
                  <BookmarkTile
                    key={bookmark.id}
                    bookmark={bookmark}
                    disabled
                    editMode={editMode}
                    canEdit={canEdit}
                    enterEdit={onEnterEdit}
                    edit={() => onEditBookmark(bookmark)}
                    remove={() => onDeleteBookmark(bookmark)}
                    highlighted={bookmark.id === highlight}
                    draggingRef={draggingRef}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <div ref={exitLayerRef} className="bookmark-exit-layer" aria-hidden="true" />
    </div>
  );
}

function Workspace({
  user,
  initialLibrary,
  extensionAvailable = false,
  signedOut,
}: {
  user: User;
  initialLibrary: Library;
  extensionAvailable?: boolean;
  signedOut: (notice?: string) => void;
}) {
  const [library, setLibrary] = useState<Library>(initialLibrary);
  const current = useRef<Library>(initialLibrary);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const [query, setQuery] = useState('');
  const queryRef = useRef('');
  queryRef.current = query;
  const [inputQuery, setInputQuery] = useState('');
  const composing = useRef(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const selectedRef = useRef<string[]>([]);
  selectedRef.current = selected;
  const filterMotion = useMemo(() => createFilterMotionRegistry(), []);
  const [filterAnimSeq, setFilterAnimSeq] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;
  const [menuView, setMenuView] = useState<'main' | 'tags'>('main');
  const [tagQuery, setTagQuery] = useState('');

  const [dialog, setDialog] = useState<Dialog>();
  const dialogOpenRef = useRef(false);
  dialogOpenRef.current = !!dialog;
  const [editMode, setEditMode] = useState(false);

  // Background state: random image fetched from API on page open when in image mode.
  const bgSettings = library.settings.background;
  const bgMode: BackgroundMode = bgSettings?.mode || 'default';
  const [activeBgImage, setActiveBgImage] = useState<BackgroundImage | null>(null);
  const activeBgImageRef = useRef<BackgroundImage | null>(null);
  activeBgImageRef.current = activeBgImage;
  const [bgTotalSelected, setBgTotalSelected] = useState(0);
  const [bgImageLoaded, setBgImageLoaded] = useState(false);
  const skipNextAutoRandomRef = useRef(false);
  const bgRetryRef = useRef(false);

  // Live visual layout editor state.
  const [layoutEditMode, setLayoutEditMode] = useState(false);
  const layoutEditModeRef = useRef(false);
  layoutEditModeRef.current = layoutEditMode;
  const [layoutDraft, setLayoutDraft] = useState<LayoutNode>();
  const [layoutDirty, setLayoutDirty] = useState(false);
  const [layoutNotice, setLayoutNotice] = useState('');
  const [swapSourceId, setSwapSourceId] = useState('');
  const preservedPanesRef = useRef<PaneNode[]>([]);
  const regionOverridesRef = useRef<Map<string, string>>(new Map());

  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 700px)').matches);
  const [mobileRegionId, setMobileRegionId] = useState(() => collectPanes(getLayout(initialLibrary.settings))[0].id);

  const [draft, setDraft] = useState<Bookmark[]>();
  const draftRef = useRef<Bookmark[] | undefined>(undefined);
  const [dragID, setDragID] = useState<string>();
  const [overRegionId, setOverRegionId] = useState('');
  const dragSourceRegion = useRef('');
  const dragging = useRef(false);
  const keyboardDrag = useRef(false);
  const touchStart = useRef<{ x: number; y: number; time: number } | undefined>(undefined);

  const [highlight, setHighlight] = useState('');
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const tagsEntryRef = useRef<HTMLButtonElement>(null);
  const tagsBackRef = useRef<HTMLButtonElement>(null);
  const popoverDismissedAt = useRef(0);
  const stageRef = useRef<HTMLElement>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 320, tolerance: 7 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const replace = useCallback((next: Library) => {
    current.current = next;
    setLibrary(next);
  }, []);

  const reload = useCallback(async () => {
    setError('');
    try {
      replace(await api<Library>('/library'));
      setConflict(false);
    } catch (err) {
      if (err instanceof APIError && err.status === 401) signedOut('登录状态已失效，请重新登录');
      else setError((err as Error).message);
    }
  }, [replace, signedOut]);

  const fetchRandomBackground = useCallback(
    async (excludeId?: string) => {
      try {
        const qs = excludeId ? `?exclude=${encodeURIComponent(excludeId)}` : '';
        const res = await api<BackgroundRandomResult>(`/backgrounds/random${qs}`);
        setBgTotalSelected(res.totalSelected || 0);
        if (res.item) {
          setActiveBgImage(prev => {
            if (prev?.id !== res.item!.id) setBgImageLoaded(false);
            return res.item;
          });
        } else {
          setActiveBgImage(null);
          setBgImageLoaded(false);
        }
      } catch (err) {
        if (err instanceof APIError && err.status === 401) signedOut('登录状态已失效，请重新登录');
      }
    },
    [signedOut],
  );

  // Fetch a random background image from server whenever opening the page in image mode
  // or switching into image mode.
  useEffect(() => {
    if (bgMode !== 'image') {
      setActiveBgImage(null);
      setBgImageLoaded(false);
      setBgTotalSelected(0);
      bgRetryRef.current = false;
      return;
    }
    if (skipNextAutoRandomRef.current) {
      skipNextAutoRandomRef.current = false;
      return;
    }
    bgRetryRef.current = false;
    void fetchRandomBackground();
  }, [bgMode, fetchRandomBackground]);

  const effectiveBgColor =
    bgMode === 'color' ? bgSettings?.color || DEFAULT_BACKGROUND_COLOR : bgSettings?.color || '';
  const hasVisibleBgImage = bgMode === 'image' && Boolean(activeBgImage);

  useEffect(() => {
    const root = document.documentElement;
    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const defaultThemeColor = () => (matchMedia('(prefers-color-scheme: dark)').matches ? '#14181f' : '#f7f8fa');
    if (bgMode === 'color' && effectiveBgColor) {
      root.dataset.bgMode = 'color';
      root.dataset.bgTone = backgroundToneForColor(effectiveBgColor);
      delete root.dataset.bgHasImage;
      root.style.setProperty('--custom-bg', effectiveBgColor);
      if (metaTheme) metaTheme.content = effectiveBgColor;
    } else if (bgMode === 'image') {
      root.dataset.bgMode = 'image';
      if (hasVisibleBgImage) root.dataset.bgHasImage = 'true';
      else delete root.dataset.bgHasImage;
      if (effectiveBgColor) {
        root.dataset.bgTone = backgroundToneForColor(effectiveBgColor);
        root.style.setProperty('--custom-bg', effectiveBgColor);
        if (metaTheme) metaTheme.content = effectiveBgColor;
      } else {
        delete root.dataset.bgTone;
        root.style.removeProperty('--custom-bg');
        if (metaTheme) metaTheme.content = defaultThemeColor();
      }
    } else {
      delete root.dataset.bgMode;
      delete root.dataset.bgTone;
      delete root.dataset.bgHasImage;
      root.style.removeProperty('--custom-bg');
      if (metaTheme) metaTheme.content = defaultThemeColor();
    }
    return () => {
      delete root.dataset.bgMode;
      delete root.dataset.bgTone;
      delete root.dataset.bgHasImage;
      root.style.removeProperty('--custom-bg');
    };
  }, [bgMode, effectiveBgColor, hasVisibleBgImage]);

  const handleBgImageError = useCallback(() => {
    if (!bgRetryRef.current && activeBgImageRef.current) {
      bgRetryRef.current = true;
      void fetchRandomBackground(activeBgImageRef.current.id);
    } else {
      setActiveBgImage(null);
      setBgImageLoaded(false);
    }
  }, [fetchRandomBackground]);

  useEffect(() => {
    const media = matchMedia('(max-width: 700px)');
    const change = () => setMobile(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useEffect(() => () => clearTimeout(highlightTimer.current), []);

  // Refresh on returning to the page, never over a pending edit, layout edit, or drag.
  useEffect(() => {
    const refresh = () => {
      if (!busyRef.current && !dialog && !dragging.current && !conflict && !layoutEditMode) void reload();
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [dialog, conflict, layoutEditMode, reload]);

  const savedLayout = useMemo(() => getLayout(library.settings), [library.settings]);
  const activeLayout = layoutEditMode && layoutDraft ? layoutDraft : savedLayout;
  const panes = useMemo(() => collectPanes(activeLayout), [activeLayout]);
  const panesRef = useRef<PaneNode[]>(panes);
  panesRef.current = panes;
  const paneIndexMap = useMemo(() => new Map(panes.map((p, i) => [p.id, i])), [panes]);

  useEffect(() => {
    if (!panes.some(p => p.id === mobileRegionId) && panes[0]) {
      setMobileRegionId(panes[0].id);
    }
  }, [panes, mobileRegionId]);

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

  useEffect(() => {
    if (editMode && (conflict || library.bookmarks.length === 0 || layoutEditMode)) setEditMode(false);
  }, [editMode, conflict, library.bookmarks.length, layoutEditMode]);

  useEffect(() => {
    if (!editMode) return;
    let blankDown = false;
    const ignore = 'button, a, input, select, textarea, summary, label, dialog, .topbar-popover, .searchbox, .bookmark-inner, .floating-status-pill';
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
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('click', onClick);
    };
  }, [editMode]);

  const updateQuery = useCallback(
    (nextQuery: string, animate = true) => {
      const changed = queryRef.current.trim() !== nextQuery.trim();
      if (animate && changed && !layoutEditModeRef.current) {
        filterMotion.snapshotAll();
        setFilterAnimSeq(s => s + 1);
      }
      queryRef.current = nextQuery;
      setQuery(nextQuery);
    },
    [filterMotion],
  );

  const updateSelected = useCallback(
    (updater: string[] | ((prev: string[]) => string[]), animate = true) => {
      const prev = selectedRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      const changed = prev.length !== next.length || prev.some((t, i) => t !== next[i]);
      if (animate && changed && !layoutEditModeRef.current) {
        filterMotion.snapshotAll();
        setFilterAnimSeq(s => s + 1);
      }
      selectedRef.current = next;
      setSelected(next);
    },
    [filterMotion],
  );

  const clearFilters = useCallback(
    (animate = true) => {
      const hadFilter = Boolean(queryRef.current.trim() || selectedRef.current.length);
      if (animate && hadFilter && !layoutEditModeRef.current) {
        filterMotion.snapshotAll();
        setFilterAnimSeq(s => s + 1);
      }
      queryRef.current = '';
      selectedRef.current = [];
      setInputQuery('');
      setQuery('');
      setSelected([]);
    },
    [filterMotion],
  );

  const cancelLayoutEdit = useCallback(() => {
    setLayoutEditMode(false);
    setLayoutDraft(undefined);
    setLayoutDirty(false);
    setLayoutNotice('');
    setSwapSourceId('');
    preservedPanesRef.current = [];
    regionOverridesRef.current = new Map();
  }, []);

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
        if (layoutEditMode) {
          if (swapSourceId) {
            setSwapSourceId('');
            return;
          }
          if (!layoutDirty) {
            cancelLayoutEdit();
          } else {
            setLayoutNotice('有未保存的布局改动，请点击「保存布局」或「取消」。');
          }
          return;
        }
        if (editMode) {
          if (target === searchRef.current && inputQuery) {
            setInputQuery('');
            updateQuery('');
            return;
          }
          setEditMode(false);
          return;
        }
        clearFilters(true);
        setSearchFocused(false);
        searchRef.current?.blur();
        return;
      }
      if (layoutEditMode) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!editable && (event.key.length === 1 || event.key === 'Process' || event.keyCode === 229)) {
        if (target.closest('button,a') && (event.key === ' ' || event.key === 'Enter')) return;
        if (isPopoverOpen) closeMenu(false);
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', input);
    return () => window.removeEventListener('keydown', input);
  }, [dialog, editMode, layoutEditMode, layoutDirty, swapSourceId, inputQuery, closeMenu, cancelLayoutEdit, clearFilters, updateQuery]);

  const save = async (next: Library, inline = false): Promise<SaveResult> => {
    if (busyRef.current || conflict) {
      const msg = '请先刷新最新收藏，再保存修改。';
      if (!inline) setError(msg);
      return { ok: false, error: msg };
    }
    busyRef.current = true;
    setBusy(true);
    if (!inline) setError('');
    try {
      replace(await api<Library>('/library', 'PUT', next));
      setError('');
      return { ok: true };
    } catch (err) {
      const msg = (err as Error).message;
      if (err instanceof APIError && err.status === 409) {
        setConflict(true);
        setError(msg);
      } else if (err instanceof APIError && err.status === 401) {
        signedOut('登录状态已失效，请重新登录');
      } else if (!inline) {
        setError(msg);
      }
      return { ok: false, error: msg };
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const previewMaterialized = useMemo(() => {
    if (!layoutEditMode || !layoutDraft) return null;
    return materializeBookmarksForLayout(library.bookmarks, layoutDraft, regionOverridesRef.current);
  }, [layoutEditMode, layoutDraft, library.bookmarks]);

  const bookmarks = layoutEditMode && previewMaterialized ? previewMaterialized.bookmarks : draft || library.bookmarks;
  const grouped = useMemo(() => groupBookmarksByRegion(bookmarks, panes), [bookmarks, panes]);
  const paneCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const pane of panes) map.set(pane.id, grouped.get(pane.id)?.length || 0);
    return map;
  }, [panes, grouped]);

  const allTags = useMemo(
    () => [...new Set(library.bookmarks.flatMap(b => b.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [library.bookmarks],
  );
  const filtered = !layoutEditMode && (!!query.trim() || !!selected.length);
  const results = useMemo(
    () => (filtered ? searchBookmarks(bookmarks, query, selected) : bookmarks),
    [filtered, bookmarks, query, selected],
  );
  const filteredByRegion = useMemo(() => {
    if (!filtered) return grouped;
    const map = new Map<string, Bookmark[]>();
    for (const pane of panes) {
      map.set(pane.id, searchBookmarks(grouped.get(pane.id) || [], query, selected));
    }
    return map;
  }, [filtered, grouped, panes, query, selected]);

  const locate = useCallback((id: string) => {
    clearFilters(false);
    const latestPanes = collectPanes(getLayout(current.current.settings));
    const found = current.current.bookmarks.find(b => b.id === id);
    if (found) {
      setMobileRegionId(resolveRegionId(found, latestPanes));
    }
    setHighlight(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlight(''), 2500);
    requestAnimationFrame(() => {
      const escaped = typeof globalThis.CSS?.escape === 'function' ? globalThis.CSS.escape(id) : id.replaceAll('"', '\\"');
      const target = document.querySelector<HTMLElement>(`[data-bookmark-id="${escaped}"]`);
      if (!target) return;
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    });
  }, [clearFilters]);

  // Layout editor handlers.
  const syncPreservedPanes = (node: LayoutNode) => {
    const byId = new Map(preservedPanesRef.current.map(p => [p.id, p]));
    for (const pane of collectPanes(node)) {
      byId.set(pane.id, { ...pane });
    }
    preservedPanesRef.current = [...byId.values()];
  };

  const enterLayoutEdit = () => {
    clearFilters(false);
    setEditMode(false);
    const initial = cloneLayout(savedLayout);
    const initialPanes = collectPanes(initial);
    preservedPanesRef.current = initialPanes.map(p => ({ ...p }));
    regionOverridesRef.current = new Map(
      current.current.bookmarks.map(b => [b.id, resolveRegionId(b, initialPanes)]),
    );
    setLayoutDraft(initial);
    setLayoutDirty(false);
    setLayoutNotice('');
    setSwapSourceId('');
    setLayoutEditMode(true);
  };

  const handleSelectPreset = (presetId: PresetId) => {
    if (!layoutDraft) return;
    syncPreservedPanes(layoutDraft);
    const next = applyLayoutPreset(presetId, layoutDraft, preservedPanesRef.current);
    const nextPanes = collectPanes(next);
    const validIds = new Set(nextPanes.map(p => p.id));
    let displaced = 0;
    for (const bookmark of current.current.bookmarks) {
      const preferred = regionOverridesRef.current.get(bookmark.id) ?? bookmark.regionId ?? nextPanes[0].id;
      if (!validIds.has(preferred)) displaced++;
    }
    setLayoutDraft(next);
    setLayoutDirty(true);
    setSwapSourceId('');
    setLayoutNotice(
      displaced > 0
        ? `已将多余区域的 ${displaced} 个书签暂移至「${paneDisplayName(nextPanes[0], 0)}」，保存后生效。`
        : '',
    );
  };

  const handleSplitPane = (paneId: string, direction: SplitDirection) => {
    if (!layoutDraft) return;
    const res = splitPane(layoutDraft, paneId, direction);
    if (!res.createdId) return;
    syncPreservedPanes(res.layout);
    setLayoutDraft(res.layout);
    setLayoutDirty(true);
    setSwapSourceId('');
    setLayoutNotice('');
  };

  const handleRemovePane = (paneId: string) => {
    if (!layoutDraft) return;
    const oldPanes = collectPanes(layoutDraft);
    const oldIdx = oldPanes.findIndex(p => p.id === paneId);
    const oldName = oldIdx >= 0 ? paneDisplayName(oldPanes[oldIdx], oldIdx) : '该区域';
    const currentGroups = groupBookmarksByRegion(
      materializeBookmarksForLayout(current.current.bookmarks, layoutDraft, regionOverridesRef.current).bookmarks,
      oldPanes,
    );
    const count = currentGroups.get(paneId)?.length || 0;
    const res = removePane(layoutDraft, paneId);
    if (!res) return;
    const nextOverrides = new Map(regionOverridesRef.current);
    for (const [bId, rId] of nextOverrides) {
      if (rId === paneId) nextOverrides.set(bId, res.fallbackId);
    }
    regionOverridesRef.current = nextOverrides;
    preservedPanesRef.current = preservedPanesRef.current.filter(p => p.id !== paneId);
    const nextPanes = collectPanes(res.layout);
    const targetIdx = nextPanes.findIndex(p => p.id === res.fallbackId);
    const targetName = targetIdx >= 0 ? paneDisplayName(nextPanes[targetIdx], targetIdx) : paneDisplayName(nextPanes[0], 0);
    setLayoutDraft(res.layout);
    setLayoutDirty(true);
    setSwapSourceId('');
    setLayoutNotice(count > 0 ? `已将「${oldName}」的 ${count} 个书签暂移至「${targetName}」，保存后生效。` : '');
  };

  const handleRenamePane = (paneId: string, title: string) => {
    if (!layoutDraft) return;
    const next = updatePane(layoutDraft, paneId, { title });
    syncPreservedPanes(next);
    setLayoutDraft(next);
    setLayoutDirty(true);
  };

  const handleChangePaneColumns = (paneId: string, columns?: number) => {
    if (!layoutDraft) return;
    const next = updatePane(layoutDraft, paneId, { columns });
    syncPreservedPanes(next);
    setLayoutDraft(next);
    setLayoutDirty(true);
  };

  const handleChangePaneRows = (paneId: string, rows?: number) => {
    if (!layoutDraft) return;
    const next = updatePane(layoutDraft, paneId, { rows });
    syncPreservedPanes(next);
    setLayoutDraft(next);
    setLayoutDirty(true);
  };

  const handleResizePair = (splitId: string, index: number, desiredFirst: number, snap: boolean) => {
    setLayoutDraft(prev => (prev ? resizeSplitPair(prev, splitId, index, desiredFirst, snap) : prev));
    setLayoutDirty(true);
  };

  const handleEqualizePair = (splitId: string, index: number) => {
    setLayoutDraft(prev => (prev ? equalizeSplitPair(prev, splitId, index) : prev));
    setLayoutDirty(true);
  };

  const handleEqualizeAll = () => {
    if (!layoutDraft) return;
    setLayoutDraft(equalizeAllSplits(layoutDraft));
    setLayoutDirty(true);
    setLayoutNotice('已将所有分割区域均分。');
  };

  const handleSwapPane = (paneId: string) => {
    if (!layoutDraft) return;
    if (!swapSourceId) {
      setSwapSourceId(paneId);
      setLayoutNotice('');
      return;
    }
    if (swapSourceId === paneId) {
      setSwapSourceId('');
      return;
    }
    setLayoutDraft(swapPanes(layoutDraft, swapSourceId, paneId));
    setSwapSourceId('');
    setLayoutDirty(true);
  };

  const handleSwapPair = (aId: string, bId: string) => {
    if (!layoutDraft) return;
    setLayoutDraft(swapPanes(layoutDraft, aId, bId));
    setLayoutDirty(true);
  };

  const handleSaveLayout = async () => {
    if (!layoutDraft) return;
    const cleaned = cleanLayoutForSave(layoutDraft);
    for (const pane of collectPanes(cleaned)) {
      if (pane.title && utf8Length(pane.title) > 120) {
        setError(`区域「${pane.title}」名称超过 120 字节，请缩短后再保存。`);
        return;
      }
    }
    const old = current.current;
    const materialized = materializeBookmarksForLayout(old.bookmarks, cleaned, regionOverridesRef.current);
    const res = await save({
      ...old,
      bookmarks: materialized.bookmarks,
      settings: { ...old.settings, layout: cleaned },
    });
    if (res.ok) {
      cancelLayoutEdit();
    }
  };

  // Drag-and-drop collision detection supporting intra-region sorting & empty/cross-region drops.
  const collisionDetection = useCallback<CollisionDetection>(args => {
    const pointerHits = pointerWithin(args);
    const itemHits = pointerHits.filter(hit => !String(hit.id).startsWith(PANE_DROP_PREFIX));
    if (itemHits.length) return itemHits;
    const paneHit = pointerHits.find(hit => String(hit.id).startsWith(PANE_DROP_PREFIX));
    if (paneHit) {
      const regionId = String(paneHit.id).slice(PANE_DROP_PREFIX.length);
      const list = draftRef.current || current.current.bookmarks;
      const inRegion = new Set(
        list.filter(b => resolveRegionId(b, panesRef.current) === regionId).map(b => b.id),
      );
      if (inRegion.size > 0) {
        const scoped = args.droppableContainers.filter(c => inRegion.has(String(c.id)));
        const nearest = closestCenter({ ...args, droppableContainers: scoped });
        if (nearest.length) {
          const hitContainer = args.droppableContainers.find(c => c.id === nearest[0].id);
          const rect = hitContainer?.rect.current;
          if (args.pointerCoordinates && rect && args.pointerCoordinates.y > rect.bottom + 14) {
            return [paneHit];
          }
          return nearest;
        }
      }
      return [paneHit];
    }
    return closestCenter(args);
  }, []);

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) {
      setOverRegionId('');
      return;
    }
    const list = draftRef.current || current.current.bookmarks;
    const activeId = String(active.id);
    const overId = String(over.id);
    const activeItem = list.find(b => b.id === activeId);
    if (!activeItem) return;
    const activeRegion = resolveRegionId(activeItem, panesRef.current);
    let targetRegion = '';
    let overBookmarkId: string | null = null;
    if (overId.startsWith(PANE_DROP_PREFIX)) {
      targetRegion = overId.slice(PANE_DROP_PREFIX.length);
    } else {
      const overItem = list.find(b => b.id === overId);
      if (!overItem) return;
      targetRegion = resolveRegionId(overItem, panesRef.current);
      overBookmarkId = overId;
    }
    setOverRegionId(targetRegion);
    if (activeRegion === targetRegion) return;

    const translated = active.rect.current.translated;
    const overRect = over.rect;
    const insertAfter = Boolean(
      overBookmarkId &&
        translated &&
        overRect &&
        translated.left + translated.width / 2 > overRect.left + overRect.width / 2,
    );
    const next = moveBookmarkInRegions(list, activeId, targetRegion, overBookmarkId, panesRef.current, insertAfter);
    if (next !== list) {
      draftRef.current = next;
      setDraft(next);
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setDragID(undefined);
    setOverRegionId('');
    setTimeout(() => {
      dragging.current = false;
    }, 150);
    const old = current.current;
    const activeId = String(event.active.id);
    let next = draftRef.current || old.bookmarks;
    if (!event.over && !keyboardDrag.current) {
      setDraft(undefined);
      draftRef.current = undefined;
      return;
    }
    if (event.over) {
      const overId = String(event.over.id);
      if (overId.startsWith(PANE_DROP_PREFIX)) {
        const targetRegion = overId.slice(PANE_DROP_PREFIX.length);
        next = moveBookmarkInRegions(next, activeId, targetRegion, null, panesRef.current);
      } else if (overId !== activeId) {
        const overItem = next.find(b => b.id === overId);
        if (overItem) {
          const targetRegion = resolveRegionId(overItem, panesRef.current);
          next = moveBookmarkInRegions(next, activeId, targetRegion, overId, panesRef.current);
        }
      }
    }
    const changed =
      next.length !== old.bookmarks.length ||
      next.some(
        (b, i) =>
          b.id !== old.bookmarks[i]?.id ||
          resolveRegionId(b, panesRef.current) !== resolveRegionId(old.bookmarks[i], panesRef.current),
      );
    if (changed) {
      const normalizedNext = old.settings.layout
        ? next.map(b => ({ ...b, regionId: resolveRegionId(b, panesRef.current) }))
        : next;
      setDraft(normalizedNext);
      await save({ ...old, bookmarks: normalizedNext });
    }
    setDraft(undefined);
    draftRef.current = undefined;
  };

  async function saveBookmark(bookmark: Bookmark, targetRegionId: string, position: number): Promise<SaveResult> {
    const old = current.current;
    const latestPanes = collectPanes(getLayout(old.settings));
    const next = upsertBookmarkInRegion(old.bookmarks, bookmark, targetRegionId, position, latestPanes);
    const finalBookmarks = old.settings.layout
      ? next
      : next.map(b => {
          const copy = { ...b };
          if (copy.regionId === 'main') delete copy.regionId;
          return copy;
        });
    const res = await save({ ...old, bookmarks: finalBookmarks }, true);
    if (res.ok) locate(bookmark.id);
    return res;
  }

  const handleBackgroundSaved = useCallback(
    (nextBg: BackgroundSettings, savedImages: BackgroundImage[], preferredPreview?: BackgroundImage) => {
      if (nextBg.mode !== 'image') {
        setActiveBgImage(null);
        setBgImageLoaded(false);
        setBgTotalSelected(0);
        return;
      }
      const selectedList = savedImages.filter(it => it.selected);
      setBgTotalSelected(selectedList.length);
      if (preferredPreview) {
        setActiveBgImage(prev => {
          if (prev?.id !== preferredPreview.id) setBgImageLoaded(false);
          return preferredPreview;
        });
        return;
      }
      const existingActive = activeBgImageRef.current
        ? selectedList.find(it => it.id === activeBgImageRef.current!.id)
        : undefined;
      if (existingActive) {
        setActiveBgImage(existingActive);
      } else {
        void fetchRandomBackground();
      }
    },
    [fetchRandomBackground],
  );

  const desktopDefaultCols = library.settings.desktop.columns || 8;
  const mobileDefaultCols = library.settings.mobile.columns || 4;
  const activeBookmark = bookmarks.find(b => b.id === dragID);
  const searchExpanded = !layoutEditMode && (searchFocused || Boolean(inputQuery));
  const emptySearch = !layoutEditMode && filtered && results.length === 0;
  const activePreset = layoutDraft ? detectPresetId(layoutDraft) : 'custom';
  const swapSourceIdx = swapSourceId ? panes.findIndex(p => p.id === swapSourceId) : -1;
  const swapSourceName = swapSourceIdx >= 0 ? paneDisplayName(panes[swapSourceIdx], swapSourceIdx) : '';

  const renderNode = (node: LayoutNode): React.ReactNode => {
    if (node.type === 'pane') {
      const idx = paneIndexMap.get(node.id) ?? 0;
      const paneItems = filtered ? filteredByRegion.get(node.id) || [] : grouped.get(node.id) || [];
      return (
        <RegionPane
          key={node.id}
          pane={node}
          index={idx}
          paneCount={panes.length}
          items={paneItems}
          totalCount={paneCounts.get(node.id) || 0}
          mobile={mobile}
          filtered={filtered}
          editMode={editMode}
          layoutEditMode={layoutEditMode}
          busy={busy}
          conflict={conflict}
          desktopDefaultCols={desktopDefaultCols}
          mobileDefaultCols={mobileDefaultCols}
          isDropTarget={Boolean(dragID && overRegionId === node.id && dragSourceRegion.current !== node.id)}
          isDraggingAny={Boolean(dragID)}
          highlight={highlight}
          draggingRef={dragging}
          layoutRoot={activeLayout}
          swapSourceId={swapSourceId}
          filterMotion={filterMotion}
          filterAnimSeq={filterAnimSeq}
          onAddInRegion={regionId => setDialog({ type: 'add', regionId })}
          onClearFilters={() => clearFilters(true)}
          onEnterEdit={() => setEditMode(true)}
          onEditBookmark={bookmark => setDialog({ type: 'edit', bookmark })}
          onDeleteBookmark={bookmark => setDialog({ type: 'delete', bookmark })}
          onRenamePane={handleRenamePane}
          onChangePaneColumns={handleChangePaneColumns}
          onChangePaneRows={handleChangePaneRows}
          onSplitPane={handleSplitPane}
          onSwapPane={handleSwapPane}
          onRemovePane={handleRemovePane}
        />
      );
    }
    return (
      <div
        key={node.id}
        data-split-id={node.id}
        className={`split-group is-${node.direction} ${layoutEditMode ? 'is-editing' : ''}`}
      >
        {node.children.map((child, i) => (
          <Fragment key={child.id}>
            <div className="split-slot" style={{ flex: `${node.sizes[i]} 1 0%` }}>
              {renderNode(child)}
            </div>
            {layoutEditMode && i < node.children.length - 1 ? (
              <SplitDivider
                splitId={node.id}
                index={i}
                direction={node.direction}
                firstSize={node.sizes[i]}
                secondSize={node.sizes[i + 1]}
                onResize={handleResizePair}
                onEqualize={handleEqualizePair}
              />
            ) : null}
          </Fragment>
        ))}
      </div>
    );
  };

  const activeMobileIdx = Math.max(
    0,
    panes.findIndex(p => p.id === mobileRegionId),
  );
  const activeMobilePane = panes[activeMobileIdx] || panes[0];

  const defaultAddRegionId = mobile ? activeMobilePane?.id : panes[0]?.id;

  return (
    <>
      {bgMode === 'image' ? (
        <BackgroundLayer
          image={activeBgImage}
          settings={bgSettings}
          loaded={bgImageLoaded}
          onLoad={() => setBgImageLoaded(true)}
          onError={handleBgImageError}
        />
      ) : null}
      <div className={`app-shell ${panes.length > 1 ? 'is-multi-region' : ''} ${layoutEditMode ? 'is-layout-editing' : ''}`}>
      <div className="chrome-slot">
        <header className={`topbar ${layoutEditMode && !mobile ? 'is-masked' : ''}`} aria-hidden={(layoutEditMode && !mobile) || undefined}>
          <div
            className={`searchbox ${searchExpanded ? 'is-expanded' : ''} ${layoutEditMode ? 'is-hidden' : ''}`}
            role="search"
            aria-hidden={layoutEditMode || undefined}
            onPointerDown={e => {
              if (
                !layoutEditMode &&
                searchExpanded &&
                e.target !== searchRef.current &&
                !(e.target as HTMLElement).closest('button')
              ) {
                e.preventDefault();
                searchRef.current?.focus();
              }
            }}
          >
            <Search size={18} strokeWidth={1.85} aria-hidden="true" />
            <input
              ref={searchRef}
              tabIndex={layoutEditMode ? -1 : 0}
              value={inputQuery}
              aria-label="搜索收藏"
              placeholder="搜索收藏"
              title={searchExpanded ? undefined : '搜索收藏'}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={e => {
                composing.current = false;
                setInputQuery(e.currentTarget.value);
                updateQuery(e.currentTarget.value);
              }}
              onChange={e => {
                setInputQuery(e.target.value);
                if (!composing.current) {
                  updateQuery(e.target.value);
                }
              }}
              autoComplete="off"
              spellCheck={false}
            />
            {inputQuery ? (
              <button
                type="button"
                className="icon-button search-clear"
                aria-label="清空搜索"
                onPointerDown={e => e.preventDefault()}
                onClick={() => {
                  setInputQuery('');
                  updateQuery('');
                  searchRef.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            ) : null}
          </div>
          <div className="menu-anchor">
            <button
              ref={menuTriggerRef}
              type="button"
              tabIndex={layoutEditMode && !mobile ? -1 : 0}
              className={`icon-button menu-trigger ${menuOpen ? 'is-open' : ''}`}
              aria-label="菜单"
              title="菜单"
              aria-expanded={menuOpen}
              aria-controls="topbar-menu"
              popoverTarget={supportsPopover ? 'topbar-menu' : undefined}
              onClick={
                supportsPopover
                  ? undefined
                  : () =>
                      setMenuOpen(prev => {
                        const next = !prev;
                        if (!next) {
                          setMenuView('main');
                          setTagQuery('');
                        }
                        return next;
                      })
              }
            >
              <Ellipsis size={19} strokeWidth={1.85} aria-hidden="true" />
              {selected.length > 0 ? <span className="menu-badge-dot" aria-hidden="true" /> : null}
            </button>
            <div
              id="topbar-menu"
              ref={menuRef}
              popover="auto"
              data-open={!supportsPopover && menuOpen ? 'true' : undefined}
              className={`topbar-popover ${menuView === 'tags' ? 'is-tags' : ''}`}
              aria-label={menuView === 'tags' ? '按标签筛选' : '菜单'}
              onToggle={e => {
                const open = (e.nativeEvent as ToggleEvent).newState === 'open';
                setMenuOpen(open);
                if (!open) {
                  popoverDismissedAt.current = performance.now();
                  setMenuView('main');
                  setTagQuery('');
                }
              }}
            >
              {menuView === 'main' ? (
                <div className="menu-list">
                  <button
                    type="button"
                    className="menu-item menu-item-primary"
                    disabled={busy || conflict || layoutEditMode}
                    onClick={() => {
                      closeMenu(true);
                      setDialog({ type: 'add', regionId: defaultAddRegionId });
                    }}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>添加书签</span>
                  </button>
                  <button
                    ref={tagsEntryRef}
                    type="button"
                    className="menu-item"
                    disabled={layoutEditMode}
                    onClick={() => {
                      setMenuView('tags');
                      queueMicrotask(() => tagsBackRef.current?.focus({ preventScroll: true }));
                    }}
                  >
                    <Tags size={16} aria-hidden="true" />
                    <span>标签筛选</span>
                    <span className="menu-trail">
                      {selected.length ? <span className="menu-count">{selected.length}</span> : null}
                      <ChevronRight size={15} aria-hidden="true" />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    disabled={busy || conflict || layoutEditMode || library.bookmarks.length === 0}
                    onClick={() => {
                      closeMenu(true);
                      setEditMode(prev => !prev);
                    }}
                  >
                    <Pencil size={16} aria-hidden="true" />
                    <span>{editMode ? '完成编辑' : '编辑书签'}</span>
                  </button>
                  <hr className="menu-sep" />
                  <button
                    type="button"
                    className="menu-item"
                    disabled={busy || conflict}
                    onClick={() => {
                      closeMenu(true);
                      if (layoutEditMode) cancelLayoutEdit();
                      else enterLayoutEdit();
                    }}
                  >
                    <LayoutGrid size={16} aria-hidden="true" />
                    <span>{layoutEditMode ? '退出界面编辑' : '编辑界面'}</span>
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    disabled={busy || conflict}
                    onClick={() => {
                      closeMenu(true);
                      setDialog({ type: 'background' });
                    }}
                  >
                    <ImageIcon size={16} aria-hidden="true" />
                    <span>背景设置</span>
                    {bgMode === 'color' && effectiveBgColor ? (
                      <span
                        className="menu-bg-swatch"
                        style={{ '--swatch-color': effectiveBgColor } as CSSProperties}
                        aria-hidden="true"
                      />
                    ) : bgMode === 'image' ? (
                      <span className="menu-meta">{bgTotalSelected > 1 ? `${bgTotalSelected} 张随机` : '图片'}</span>
                    ) : null}
                  </button>
                  {bgMode === 'image' && bgTotalSelected > 1 ? (
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        closeMenu(true);
                        void fetchRandomBackground(activeBgImage?.id);
                      }}
                    >
                      <Shuffle size={16} aria-hidden="true" />
                      <span>换一张背景</span>
                    </button>
                  ) : null}
                  {!IS_EXTENSION && extensionAvailable ? (
                    <button
                      type="button"
                      className="menu-item"
                      onClick={() => {
                        closeMenu(true);
                        setDialog({ type: 'extension' });
                      }}
                    >
                      <Puzzle size={16} aria-hidden="true" />
                      <span>浏览器扩展</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="menu-item"
                    onClick={() => {
                      closeMenu(true);
                      setDialog({ type: 'account' });
                    }}
                  >
                    <UserRound size={16} aria-hidden="true" />
                    <span>账号</span>
                    <span className="menu-meta">{user.username}</span>
                  </button>
                </div>
              ) : (
                <div className="tag-panel">
                  <div className="panel-title">
                    <button
                      ref={tagsBackRef}
                      type="button"
                      className="icon-button panel-icon-btn"
                      onClick={() => {
                        setMenuView('main');
                        setTagQuery('');
                        queueMicrotask(() => tagsEntryRef.current?.focus({ preventScroll: true }));
                      }}
                      aria-label="返回菜单"
                    >
                      <ArrowLeft size={16} />
                    </button>
                    <strong>按标签筛选</strong>
                    <button
                      type="button"
                      className="icon-button panel-icon-btn"
                      onClick={() => closeMenu(true)}
                      aria-label="关闭标签面板"
                    >
                      <X size={16} />
                    </button>
                  </div>
                  {allTags.length > 12 && (
                    <input
                      aria-label="查找标签"
                      placeholder="查找标签"
                      value={tagQuery}
                      onChange={e => setTagQuery(e.target.value)}
                    />
                  )}
                  <div className="tag-list">
                    {allTags
                      .filter(t => t.toLocaleLowerCase().includes(tagQuery.toLocaleLowerCase()))
                      .map(tag => (
                        <button
                          type="button"
                          className="tag-chip"
                          key={tag}
                          aria-pressed={selected.includes(tag)}
                          onClick={() => {
                            updateSelected(prev => (prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]));
                          }}
                        >
                          {tag}
                        </button>
                      ))}
                    {!allTags.length && <p className="subtle">编辑书签时添加标签，就会显示在这里。</p>}
                  </div>
                  <footer className="tag-panel-footer">
                    <small>多个标签匹配任意一个</small>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        updateSelected([]);
                        setTagQuery('');
                      }}
                    >
                      清空
                    </button>
                  </footer>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className={`collection-meta ${layoutEditMode && !mobile ? 'is-masked' : ''}`} />
        <p className="visually-hidden" role="status">
          {!layoutEditMode && filtered ? `找到 ${results.length} 个收藏` : ''}
        </p>

        {layoutEditMode && layoutDraft ? (
          <LayoutEditorBar
            activePreset={activePreset}
            paneCount={panes.length}
            hasSplits={layoutDraft.type === 'split'}
            busy={busy}
            notice={layoutNotice}
            swapSourceName={swapSourceName}
            onSelectPreset={handleSelectPreset}
            onEqualizeAll={handleEqualizeAll}
            onOpenDefaults={() => setDialog({ type: 'settings' })}
            onCancelSwap={() => setSwapSourceId('')}
            onCancel={cancelLayoutEdit}
            onSave={() => void handleSaveLayout()}
          />
        ) : null}
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void reload()} disabled={busy}>
            <RefreshCw size={15} />
            刷新收藏
          </button>
          <button type="button" className="icon-button" aria-label="关闭错误提示" onClick={() => setError('')}>
            <X size={16} />
          </button>
        </div>
      )}

      {mobile && !layoutEditMode && !filtered && panes.length > 1 ? (
        <nav className="mobile-region-tabs" role="tablist" aria-label="界面区域">
          {panes.map((pane, idx) => (
            <button
              key={pane.id}
              type="button"
              role="tab"
              className="mobile-region-tab"
              aria-selected={activeMobilePane?.id === pane.id}
              onClick={() => setMobileRegionId(pane.id)}
            >
              <span>{paneDisplayName(pane, idx)}</span>
            </button>
          ))}
        </nav>
      ) : null}

      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        onDragStart={event => {
          const id = String(event.active.id);
          dragging.current = true;
          setDragID(id);
          draftRef.current = current.current.bookmarks;
          setDraft(current.current.bookmarks);
          const item = current.current.bookmarks.find(b => b.id === id);
          const src = item ? resolveRegionId(item, panesRef.current) : panesRef.current[0]?.id || '';
          dragSourceRegion.current = src;
          setOverRegionId(src);
          keyboardDrag.current = event.activatorEvent instanceof KeyboardEvent;
        }}
        onDragOver={handleDragOver}
        onDragEnd={event => void handleDragEnd(event)}
        onDragCancel={() => {
          setDragID(undefined);
          setOverRegionId('');
          setDraft(undefined);
          draftRef.current = undefined;
          setTimeout(() => {
            dragging.current = false;
          }, 150);
        }}
        accessibility={{
          screenReaderInstructions: {
            draggable: '按空格拾取书签，方向键调整位置或跨区移动，再按空格放下，Escape 取消。右键书签进入编辑模式。',
          },
          announcements: {
            onDragStart: () => '已拾取书签',
            onDragEnd: () => '书签已放下',
            onDragCancel: () => '已取消移动',
            onDragOver: () => undefined,
            onDragMove: () => undefined,
          },
        }}
      >
        <main
          ref={stageRef}
          className={`collection ${dragID ? 'is-dragging' : ''} ${layoutEditMode ? 'is-layout-editing' : ''} ${emptySearch ? 'is-empty-search' : ''}`}
          aria-label={layoutEditMode ? '界面布局画布' : filtered ? '搜索结果' : '书签区域'}
          onTouchStart={e => {
            if (mobile && panes.length > 1 && !layoutEditMode && !filtered && e.touches.length === 1) {
              touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, time: Date.now() };
            }
          }}
          onTouchEnd={e => {
            const start = touchStart.current;
            touchStart.current = undefined;
            if (!start || dragging.current || Date.now() - start.time > 700 || !mobile || panes.length <= 1 || filtered || layoutEditMode) {
              return;
            }
            const dx = e.changedTouches[0].clientX - start.x;
            const dy = e.changedTouches[0].clientY - start.y;
            if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) {
              const nextIdx = Math.max(0, Math.min(activeMobileIdx + (dx < 0 ? 1 : -1), panes.length - 1));
              setMobileRegionId(panes[nextIdx].id);
            }
          }}
        >
          {layoutEditMode && mobile ? (
            <div className="region-scroll mobile-editor-scroll">
              <MobileLayoutEditor
                panes={panes}
                root={activeLayout}
                counts={paneCounts}
                defaultDesktopColumns={desktopDefaultCols}
                busy={busy}
                onRename={handleRenamePane}
                onChangeColumns={handleChangePaneColumns}
                onChangeRows={handleChangePaneRows}
                onSplit={handleSplitPane}
                onSwapPair={handleSwapPair}
                onRemove={handleRemovePane}
              />
            </div>
          ) : mobile && filtered && panes.length > 1 ? (
            <MobileFilteredView
              panes={panes}
              filteredByRegion={filteredByRegion}
              mobileDefaultCols={mobileDefaultCols}
              editMode={editMode}
              canEdit={!busy && !conflict}
              highlight={highlight}
              draggingRef={dragging}
              filterMotion={filterMotion}
              filterAnimSeq={filterAnimSeq}
              onEnterEdit={() => setEditMode(true)}
              onEditBookmark={bookmark => setDialog({ type: 'edit', bookmark })}
              onDeleteBookmark={bookmark => setDialog({ type: 'delete', bookmark })}
            />
          ) : mobile && activeMobilePane ? (
            renderNode(activeMobilePane)
          ) : (
            renderNode(activeLayout)
          )}
          {emptySearch ? (
            <div className="empty-overlay">
              <Empty
                filtered
                add={() => setDialog({ type: 'add', regionId: defaultAddRegionId })}
                clear={() => clearFilters(true)}
              />
            </div>
          ) : null}
        </main>
        <DragOverlay dropAnimation={null}>
          {activeBookmark ? (
            <div className="drag-preview">
              <SiteIcon bookmark={activeBookmark} />
              <span>{activeBookmark.title}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {!layoutEditMode && (selected.length > 0 || editMode || busy) ? (
        <div className="floating-status-stack">
          {selected.length > 0 ? (
            <div className="floating-status-pill filter-status-pill" role="region" aria-label="已选标签">
              {selected.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className="active-tag-chip"
                  aria-label={`移除标签 ${tag}`}
                  onClick={() => updateSelected(prev => prev.filter(t => t !== tag))}
                >
                  <span>{tag}</span>
                  <X size={12} aria-hidden="true" />
                </button>
              ))}
              <button type="button" className="text-button" onClick={() => clearFilters(true)}>
                清空筛选
              </button>
            </div>
          ) : null}

          {editMode ? (
            <div className="floating-status-pill edit-mode-bar" role="status">
              <span>{mobile ? '编辑模式 · 点空白退出' : '编辑模式 · 点击图标修改，点击空白退出'}</span>
              <button type="button" className="text-button" onClick={() => setEditMode(false)}>
                完成
              </button>
            </div>
          ) : null}

          {busy ? (
            <div className="floating-status-pill save-status-pill" role="status">
              保存中…
            </div>
          ) : null}
        </div>
      ) : null}

      {dialog?.type === 'add' || dialog?.type === 'edit' ? (
        <BookmarkEditor
          bookmark={dialog.type === 'edit' ? dialog.bookmark : undefined}
          defaultRegionId={dialog.type === 'add' ? dialog.regionId : undefined}
          library={library}
          close={() => setDialog(undefined)}
          save={saveBookmark}
          locate={locate}
        />
      ) : null}
      {dialog?.type === 'delete' ? (
        <DeleteDialog
          bookmark={dialog.bookmark}
          close={() => setDialog(undefined)}
          remove={() =>
            save({ ...current.current, bookmarks: current.current.bookmarks.filter(b => b.id !== dialog.bookmark.id) }, true)
          }
        />
      ) : null}
      {dialog?.type === 'settings' ? (
        <SettingsDialog
          settings={library.settings}
          close={() => setDialog(undefined)}
          save={settings => save({ ...current.current, settings }, true)}
        />
      ) : null}
      {dialog?.type === 'background' ? (
        <BackgroundDialog
          settings={library.settings}
          activeImageId={activeBgImage?.id}
          close={() => setDialog(undefined)}
          saveSettings={nextSettings => {
            if (nextSettings.background?.mode === 'image' && bgMode !== 'image') {
              skipNextAutoRandomRef.current = true;
            }
            return save({ ...current.current, settings: nextSettings }, true).then(res => {
              if (!res.ok) skipNextAutoRandomRef.current = false;
              return res;
            });
          }}
          onSaved={handleBackgroundSaved}
          onDeletedActive={deletedId => {
            if (bgMode === 'image') {
              void fetchRandomBackground(deletedId);
            }
          }}
          signedOut={signedOut}
        />
      ) : null}
      {dialog?.type === 'account' ? (
        <AccountDialog user={user} close={() => setDialog(undefined)} signedOut={signedOut} />
      ) : null}
      {dialog?.type === 'extension' ? <ExtensionDialog close={() => setDialog(undefined)} /> : null}
      </div>
    </>
  );
}

function App() {
  const [session, setSession] = useState<SessionBootstrap>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loginNotice, setLoginNotice] = useState('');
  const signedOut = useCallback((notice = '') => {
    void clearAuthSession();
    setLoginNotice(notice);
    setSession(undefined);
    setError('');
  }, []);
  const load = useCallback(async () => {
    setError('');
    if (IS_EXTENSION) {
      const rt = await initRuntime();
      if (!rt.hasToken) {
        setSession(undefined);
        setLoading(false);
        return;
      }
      try {
        setSession(await api<SessionBootstrap>('/bootstrap'));
      } catch (err) {
        if (err instanceof APIError && err.status === 401) {
          signedOut('登录状态已失效，请重新登录');
        } else {
          setError((err as Error).message);
        }
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      setSession(await api<SessionBootstrap>('/bootstrap'));
    } catch (err) {
      if (!(err instanceof APIError && err.status === 401)) setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [signedOut]);
  useEffect(() => {
    void load();
  }, [load]);
  const loggedIn = useCallback((next: SessionBootstrap) => {
    setLoginNotice('');
    setError('');
    setSession(next);
  }, []);
  if (loading)
    return (
      <main className="loading">
        <LoaderCircle className="spin" />
        正在打开收藏…
      </main>
    );
  if (error)
    return (
      <main className="loading" role="alert">
        <p>{error}</p>
        <div className="loading-actions">
          <button onClick={() => void load()}>重新连接</button>
          {IS_EXTENSION ? (
            <button type="button" onClick={() => signedOut('请检查或修改服务器地址后重新登录')}>
              修改服务器地址
            </button>
          ) : null}
        </div>
      </main>
    );
  return session ? (
    <Workspace
      key={`${IS_EXTENSION ? getServerUrl() : 'web'}:${session.id}`}
      user={session}
      initialLibrary={session.library}
      extensionAvailable={Boolean(session.extensionAvailable)}
      signedOut={signedOut}
    />
  ) : (
    <Login loggedIn={loggedIn} notice={loginNotice} />
  );
}

createRoot(document.getElementById('root')!).render(<App />);
