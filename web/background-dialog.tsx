import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  Check,
  Crop,
  Image as ImageIcon,
  LoaderCircle,
  Maximize2,
  Move,
  Palette,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ACCEPTED_BACKGROUND_MIME_TYPES,
  APIError,
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_IMAGE_SCRIM,
  MAX_BACKGROUND_FILE_BYTES,
  MAX_BACKGROUND_FILES_PER_USER,
  PRESET_BACKGROUND_COLORS,
  api,
  aspectMismatchRatio,
  backgroundImageCSS,
  backgroundToneForColor,
  computeCoverPanPosition,
  formatFileSize,
  normalizeHexColor,
  resolveEffectiveFit,
  uploadBackgroundFiles,
  type BackgroundFit,
  type BackgroundImage,
  type BackgroundMode,
  type BackgroundPrefUpdate,
  type BackgroundRandomResult,
  type BackgroundSettings,
  type SaveResult,
  type Settings,
} from './logic';
import { Modal } from './dialogs';
import { useAuthMediaSrc } from './media';

function useViewportSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  useEffect(() => {
    const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return size;
}

function formatRatioLabel(w?: number, h?: number): string {
  if (!w || !h) return '';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(w, h);
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  const ratio = w / h;
  if (ratio >= 1) return `${ratio.toFixed(2)}:1`;
  return `1:${(1 / ratio).toFixed(2)}`;
}

function MiniBookmarksMock({ tone }: { tone: 'light' | 'dark' | 'image' }) {
  return (
    <div className={`bg-preview-mock is-${tone}`} aria-hidden="true">
      <div className="bg-preview-mock-tile">
        <span className="bg-preview-mock-icon">G</span>
        <span className="bg-preview-mock-label">GitHub</span>
      </div>
      <div className="bg-preview-mock-tile">
        <span className="bg-preview-mock-icon">N</span>
        <span className="bg-preview-mock-label">Notion</span>
      </div>
      <div className="bg-preview-mock-tile">
        <span className="bg-preview-mock-icon">B</span>
        <span className="bg-preview-mock-label">哔哩哔哩</span>
      </div>
    </div>
  );
}

function BackgroundThumb({
  item,
  inspected,
  viewportW,
  viewportH,
  confirmDelete,
  deleting,
  disabled,
  onInspect,
  onToggleSelected,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  item: BackgroundImage;
  inspected: boolean;
  viewportW: number;
  viewportH: number;
  confirmDelete: boolean;
  deleting: boolean;
  disabled: boolean;
  onInspect: () => void;
  onToggleSelected: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const { src, error } = useAuthMediaSrc(item.url);
  const isGif = item.mimeType === 'image/gif';
  const mismatch = Boolean(item.width && item.height && aspectMismatchRatio(item.width, item.height, viewportW, viewportH) > 1.15);

  return (
    <div
      className={`bg-thumb-card ${inspected ? 'is-inspected' : ''} ${item.selected ? 'is-selected' : 'is-unselected'}`}
    >
      <button
        type="button"
        className="bg-thumb-select-area"
        aria-current={inspected ? 'true' : undefined}
        aria-label={`预览与调整 ${item.filename}`}
        onClick={onInspect}
      >
        <span className="bg-thumb-media">
          {src && !error ? (
            <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />
          ) : (
            <span className="bg-thumb-placeholder">
              <ImageIcon size={18} aria-hidden="true" />
            </span>
          )}
        </span>
        <span className="bg-thumb-badges">
          {isGif ? <span className="bg-badge is-gif">GIF</span> : null}
          {item.fit === 'cover' ? <span className="bg-badge">裁切</span> : null}
          {item.fit === 'contain' ? <span className="bg-badge">缩放</span> : null}
          {mismatch && !item.fit ? <span className="bg-badge is-ratio">异比</span> : null}
        </span>
      </button>

      <button
        type="button"
        className="bg-thumb-check"
        aria-pressed={item.selected}
        aria-label={item.selected ? `移出随机背景：${item.filename}` : `加入随机背景：${item.filename}`}
        title={item.selected ? '已勾选参与随机（点击取消）' : '未勾选（点击加入随机）'}
        disabled={disabled}
        onClick={e => {
          e.stopPropagation();
          onToggleSelected();
        }}
      >
        {item.selected ? <Check size={12} strokeWidth={2.8} aria-hidden="true" /> : null}
      </button>

      <button
        type="button"
        className="bg-thumb-delete"
        aria-label={`删除 ${item.filename}`}
        title="删除图片"
        disabled={disabled || deleting}
        onClick={e => {
          e.stopPropagation();
          onAskDelete();
        }}
      >
        <Trash2 size={12} aria-hidden="true" />
      </button>

      {confirmDelete ? (
        <div className="bg-thumb-confirm" role="group" aria-label={`确认删除 ${item.filename}`}>
          <span>删除此图？</span>
          <div className="bg-thumb-confirm-actions">
            <button type="button" disabled={deleting} onClick={onCancelDelete}>
              取消
            </button>
            <button type="button" className="danger" disabled={deleting} onClick={onConfirmDelete}>
              {deleting ? '…' : '删除'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function InteractiveImagePreview({
  item,
  defaultFit,
  backdropColor,
  scrim,
  viewportW,
  viewportH,
  onUpdateCrop,
}: {
  item: BackgroundImage;
  defaultFit: BackgroundFit;
  backdropColor: string;
  scrim: number;
  viewportW: number;
  viewportH: number;
  onUpdateCrop: (patch: Partial<Pick<BackgroundImage, 'posX' | 'posY' | 'zoom'>>) => void;
}) {
  const { src, error } = useAuthMediaSrc(item.url);
  const stageRef = useRef<HTMLDivElement>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: item.width || 0,
    h: item.height || 0,
  });
  const [dragging, setDragging] = useState(false);
  const dragOrigin = useRef<{
    clientX: number;
    clientY: number;
    startPosX: number;
    startPosY: number;
    boxW: number;
    boxH: number;
  } | null>(null);

  useEffect(() => {
    setNaturalSize({ w: item.width || 0, h: item.height || 0 });
  }, [item.id, item.width, item.height]);

  const effectiveFit = resolveEffectiveFit(item, { mode: 'image', fit: defaultFit });
  const canDrag = effectiveFit === 'cover';
  const stageAspect = Math.max(0.6, Math.min(2.2, viewportW / Math.max(1, viewportH)));
  const imgStyle = backgroundImageCSS(item, { mode: 'image', fit: defaultFit });

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canDrag || (e.button !== 0 && e.pointerType === 'mouse')) return;
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    e.preventDefault();
    dragOrigin.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startPosX: item.posX,
      startPosY: item.posY,
      boxW: rect.width,
      boxH: rect.height,
    };
    setDragging(true);
    el.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragOrigin.current;
    if (!start || !canDrag) return;
    const natW = naturalSize.w || item.width || start.boxW;
    const natH = naturalSize.h || item.height || start.boxH;
    const next = computeCoverPanPosition({
      naturalW: natW,
      naturalH: natH,
      boxW: start.boxW,
      boxH: start.boxH,
      zoom: item.zoom,
      startPosX: start.startPosX,
      startPosY: start.startPosY,
      deltaX: e.clientX - start.clientX,
      deltaY: e.clientY - start.clientY,
    });
    onUpdateCrop(next);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragOrigin.current) return;
    dragOrigin.current = null;
    setDragging(false);
    if (stageRef.current?.hasPointerCapture(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!canDrag) return;
    const step = e.shiftKey ? 10 : 4;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onUpdateCrop({ posX: Math.max(0, Math.round((item.posX - step) * 10) / 10) });
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onUpdateCrop({ posX: Math.min(100, Math.round((item.posX + step) * 10) / 10) });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onUpdateCrop({ posY: Math.max(0, Math.round((item.posY - step) * 10) / 10) });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onUpdateCrop({ posY: Math.min(100, Math.round((item.posY + step) * 10) / 10) });
    } else if (e.key === '0') {
      e.preventDefault();
      onUpdateCrop({ posX: 50, posY: 50, zoom: 1 });
    }
  };

  return (
    <div
      ref={stageRef}
      className={`bg-preview-stage is-image ${canDrag ? 'is-draggable' : ''} ${dragging ? 'is-dragging' : ''}`}
      style={{
        aspectRatio: String(stageAspect),
        backgroundColor: backdropColor || 'var(--bg)',
      }}
      tabIndex={canDrag ? 0 : undefined}
      role={canDrag ? 'group' : undefined}
      aria-label={canDrag ? `裁切预览：${item.filename}，拖动或使用方向键调整裁切区域` : `完整缩放预览：${item.filename}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      {src && !error ? (
        <img
          src={src}
          alt=""
          className="bg-preview-img"
          style={imgStyle}
          fetchPriority="high"
          decoding="async"
          draggable={false}
          onLoad={e => {
            const img = e.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
        />
      ) : (
        <div className="bg-preview-loading">
          {error ? '图片加载失败' : <LoaderCircle size={20} className="spin" />}
        </div>
      )}
      {scrim > 0 ? <div className="bg-preview-scrim" style={{ opacity: scrim / 100 }} aria-hidden="true" /> : null}
      {dragging ? (
        <div className="bg-crop-guides" aria-hidden="true">
          <span className="bg-crop-coords">
            X {Math.round(item.posX)}% · Y {Math.round(item.posY)}%
          </span>
        </div>
      ) : (
        <MiniBookmarksMock tone="image" />
      )}
      {canDrag && !dragging ? (
        <span className="bg-preview-hint" aria-hidden="true">
          <Move size={12} />
          拖动调整裁切位置
        </span>
      ) : null}
    </div>
  );
}

export function BackgroundDialog({
  settings,
  activeImageId,
  close,
  saveSettings,
  onSaved,
  onDeletedActive,
  signedOut,
}: {
  settings: Settings;
  activeImageId?: string;
  close: () => void;
  saveSettings: (settings: Settings) => Promise<SaveResult>;
  onSaved: (
    nextBackground: BackgroundSettings,
    savedImages: BackgroundImage[],
    preferredPreview?: BackgroundImage,
  ) => void;
  onDeletedActive: (deletedId: string) => void;
  signedOut: (notice?: string) => void;
}) {
  const initialBg = settings.background;
  const [mode, setMode] = useState<BackgroundMode>(initialBg?.mode || 'default');
  const [color, setColor] = useState<string>(initialBg?.color || DEFAULT_BACKGROUND_COLOR);
  const [hexDraft, setHexDraft] = useState<string>(initialBg?.color || DEFAULT_BACKGROUND_COLOR);
  const [hexInvalid, setHexInvalid] = useState(false);
  const [useLetterboxColor, setUseLetterboxColor] = useState<boolean>(Boolean(initialBg?.color));
  const [defaultFit, setDefaultFit] = useState<BackgroundFit>(initialBg?.fit === 'contain' ? 'contain' : 'cover');
  const [scrim, setScrim] = useState<number>(
    initialBg?.mode === 'image' ? initialBg.scrim ?? 0 : initialBg?.scrim ?? DEFAULT_IMAGE_SCRIM,
  );

  const [items, setItems] = useState<BackgroundImage[]>([]);
  const serverSnapshotRef = useRef<Map<string, BackgroundImage>>(new Map());
  const [loadingList, setLoadingList] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadCount, setUploadCount] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [inspectedId, setInspectedId] = useState<string>(activeImageId || '');
  const [editedCropIds, setEditedCropIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState('');
  const [deletingId, setDeletingId] = useState('');
  const [shuffling, setShuffling] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const hexInputRef = useRef<HTMLInputElement>(null);
  const viewport = useViewportSize();
  const modeGroupName = useId();
  const colorPickerId = useId();
  const hexInputId = useId();
  const letterboxColorId = useId();
  const fileInputId = useId();
  const defaultFitGroupName = useId();
  const itemFitGroupName = useId();
  const zoomSliderId = useId();
  const scrimSliderId = useId();

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await api<{ items: BackgroundImage[] }>('/backgrounds');
      const list = res.items || [];
      serverSnapshotRef.current = new Map(list.map(it => [it.id, it]));
      setItems(list);
      setInspectedId(prev => {
        if (prev && list.some(it => it.id === prev)) return prev;
        if (activeImageId && list.some(it => it.id === activeImageId)) return activeImageId;
        return list.find(it => it.selected)?.id || list[0]?.id || '';
      });
    } catch (err) {
      if (err instanceof APIError && err.status === 401) {
        signedOut('登录状态已失效，请重新登录');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setLoadingList(false);
    }
  }, [activeImageId, signedOut]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const inspectedItem = useMemo(
    () => items.find(it => it.id === inspectedId) || items.find(it => it.selected) || items[0],
    [items, inspectedId],
  );
  const selectedItems = useMemo(() => items.filter(it => it.selected), [items]);

  const updateItem = useCallback(
    (id: string, patch: Partial<BackgroundImage>, markCropEdited = false) => {
      setItems(prev => prev.map(it => (it.id === id ? { ...it, ...patch } : it)));
      if (markCropEdited) {
        setEditedCropIds(prev => {
          if (prev.has(id)) return prev;
          const next = new Set(prev);
          next.add(id);
          return next;
        });
      }
      setError('');
    },
    [],
  );

  const handleFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (!incoming.length) return;
    setError('');
    setNotice('');

    const valid: File[] = [];
    const clientRejected: string[] = [];
    for (const file of incoming) {
      if (file.size > MAX_BACKGROUND_FILE_BYTES) {
        clientRejected.push(`${file.name}（超过 20 MB）`);
        continue;
      }
      if (file.type && !ACCEPTED_BACKGROUND_MIME_TYPES.has(file.type)) {
        clientRejected.push(`${file.name}（不支持的格式）`);
        continue;
      }
      valid.push(file);
    }
    if (!valid.length) {
      setError(`所选文件不可用：${clientRejected.slice(0, 2).join('、')}`);
      return;
    }

    setUploading(true);
    setUploadCount(valid.length);
    try {
      const res = await uploadBackgroundFiles(valid);
      const uploaded = res.items || [];
      if (uploaded.length) {
        for (const it of uploaded) {
          serverSnapshotRef.current.set(it.id, it);
        }
        setItems(prev => [...uploaded, ...prev]);
        setInspectedId(uploaded[0].id);
        setMode('image');
      }
      const allRejected = [
        ...clientRejected,
        ...(res.rejected || []).map(r => `${r.filename}（${r.reason}）`),
      ];
      if (allRejected.length) {
        setNotice(
          `已上传 ${uploaded.length} 张；已跳过 ${allRejected.length} 个文件：${allRejected.slice(0, 2).join('、')}${allRejected.length > 2 ? ' 等' : ''}`,
        );
      } else if (uploaded.length) {
        setNotice(`已上传 ${uploaded.length} 张并自动勾选参与随机显示。`);
      }
    } catch (err) {
      if (err instanceof APIError && err.status === 401) {
        signedOut('登录状态已失效，请重新登录');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setUploading(false);
      setUploadCount(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (uploading || saving) return;
    if (e.dataTransfer.files?.length) {
      void handleFiles(e.dataTransfer.files);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    setError('');
    setNotice('');
    try {
      await api(`/backgrounds/${id}`, 'DELETE');
      serverSnapshotRef.current.delete(id);
      setItems(prev => {
        const next = prev.filter(it => it.id !== id);
        if (inspectedId === id) {
          setInspectedId(next.find(it => it.selected)?.id || next[0]?.id || '');
        }
        return next;
      });
      setConfirmDeleteId('');
      if (id === activeImageId) {
        onDeletedActive(id);
      }
    } catch (err) {
      if (err instanceof APIError && err.status === 401) {
        signedOut('登录状态已失效，请重新登录');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setDeletingId('');
    }
  };

  const handleShufflePreview = async () => {
    if (selectedItems.length < 2) return;
    setShuffling(true);
    setError('');
    try {
      const exclude = inspectedItem?.id ? `?exclude=${encodeURIComponent(inspectedItem.id)}` : '';
      // If local selection matches server snapshot, preview via the server random API directly;
      // otherwise pick randomly from the unsaved local selection so preview reflects current ticks.
      const selectionDirty = items.some(it => serverSnapshotRef.current.get(it.id)?.selected !== it.selected);
      if (!selectionDirty) {
        const res = await api<BackgroundRandomResult>(`/backgrounds/random${exclude}`);
        if (res.item && items.some(it => it.id === res.item!.id)) {
          setInspectedId(res.item.id);
          return;
        }
      }
      const candidates = selectedItems.filter(it => it.id !== inspectedItem?.id);
      const pool = candidates.length ? candidates : selectedItems;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      if (pick) setInspectedId(pick.id);
    } catch (err) {
      if (err instanceof APIError && err.status === 401) {
        signedOut('登录状态已失效，请重新登录');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setShuffling(false);
    }
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    let resolvedColor = color;
    if (mode === 'color') {
      const parsed = normalizeHexColor(hexDraft);
      if (!parsed) {
        setHexInvalid(true);
        setError('请输入有效的 6 位十六进制颜色值，例如 #1e293b');
        hexInputRef.current?.focus();
        return;
      }
      resolvedColor = parsed;
      setColor(parsed);
      setHexDraft(parsed);
      setHexInvalid(false);
    }

    if (mode === 'image' && selectedItems.length === 0) {
      setError('请至少上传并勾选一张背景图片，或切换到纯色 / 默认背景');
      return;
    }

    const dirtyPrefs: BackgroundPrefUpdate[] = [];
    for (const item of items) {
      const snap = serverSnapshotRef.current.get(item.id);
      if (
        !snap ||
        snap.selected !== item.selected ||
        (snap.fit || '') !== (item.fit || '') ||
        Math.abs(snap.posX - item.posX) > 0.05 ||
        Math.abs(snap.posY - item.posY) > 0.05 ||
        Math.abs(snap.zoom - item.zoom) > 0.005
      ) {
        dirtyPrefs.push({
          id: item.id,
          selected: item.selected,
          fit: item.fit || '',
          posX: item.posX,
          posY: item.posY,
          zoom: item.zoom,
        });
      }
    }

    const nextBg: BackgroundSettings = {
      mode,
      ...(mode === 'color'
        ? { color: resolvedColor }
        : mode === 'image' && useLetterboxColor
          ? { color: resolvedColor }
          : initialBg?.color && mode === 'default'
            ? { color: initialBg.color }
            : {}),
      fit: defaultFit,
      scrim,
    };

    setSaving(true);
    try {
      let latestItems = items;
      if (dirtyPrefs.length > 0) {
        const prefRes = await api<{ items: BackgroundImage[] }>('/backgrounds/preferences', 'PUT', {
          items: dirtyPrefs,
        });
        latestItems = prefRes.items || items;
        serverSnapshotRef.current = new Map(latestItems.map(it => [it.id, it]));
        setItems(latestItems);
      }
      const res = await saveSettings({
        ...settings,
        background: nextBg,
      });
      if (!res.ok) {
        if (res.error) setError(res.error);
        return;
      }
      const preferred =
        inspectedItem && editedCropIds.has(inspectedItem.id)
          ? latestItems.find(it => it.id === inspectedItem.id && it.selected)
          : undefined;
      onSaved(nextBg, latestItems, preferred);
      close();
    } catch (err) {
      if (err instanceof APIError && err.status === 401) {
        signedOut('登录状态已失效，请重新登录');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setSaving(false);
    }
  }

  const busy = saving || uploading;
  const colorTone = backgroundToneForColor(color);
  const effectiveInspectedFit = inspectedItem
    ? resolveEffectiveFit(inspectedItem, { mode: 'image', fit: defaultFit })
    : defaultFit;
  const inspectedMismatch = Boolean(
    inspectedItem?.width &&
      inspectedItem?.height &&
      aspectMismatchRatio(inspectedItem.width, inspectedItem.height, viewport.width, viewport.height) > 1.15,
  );
  const hasCustomCrop = Boolean(
    inspectedItem &&
      (Math.abs(inspectedItem.posX - 50) > 0.5 ||
        Math.abs(inspectedItem.posY - 50) > 0.5 ||
        Math.abs(inspectedItem.zoom - 1) > 0.01),
  );

  return (
    <Modal title="背景设置" className="bg-dialog" close={busy ? () => {} : close}>
      <form noValidate onSubmit={submit}>
        <fieldset className="bg-mode-fieldset">
          <legend className="visually-hidden">背景模式</legend>
          <div className="bg-mode-segment">
            {(
              [
                { value: 'default', label: '默认', icon: Sparkles },
                { value: 'color', label: '纯色', icon: Palette },
                { value: 'image', label: '图片 / GIF', icon: ImageIcon },
              ] as const
            ).map(opt => {
              const Icon = opt.icon;
              const id = `${modeGroupName}-${opt.value}`;
              return (
                <div key={opt.value} className="bg-mode-option">
                  <input
                    id={id}
                    type="radio"
                    name="bgMode"
                    value={opt.value}
                    checked={mode === opt.value}
                    disabled={busy}
                    className="visually-hidden"
                    onChange={() => {
                      setMode(opt.value);
                      setError('');
                    }}
                  />
                  <label htmlFor={id}>
                    <Icon size={15} aria-hidden="true" />
                    <span>{opt.label}</span>
                  </label>
                </div>
              );
            })}
          </div>
        </fieldset>

        {mode === 'default' ? (
          <div className="bg-default-panel">
            <div className="bg-preview-stage is-default" style={{ aspectRatio: '16 / 7' }}>
              <MiniBookmarksMock tone="light" />
            </div>
            <p className="subtle">
              跟随系统浅色 / 深色外观，保持简洁中性底色。已上传的背景图片仍会保留，随时可以切回「图片 / GIF」模式。
            </p>
          </div>
        ) : null}

        {mode === 'color' ? (
          <div className="bg-color-panel">
            <div
              className={`bg-preview-stage is-color is-tone-${colorTone}`}
              style={{ aspectRatio: '16 / 7', '--preview-bg': color } as CSSProperties}
            >
              <MiniBookmarksMock tone={colorTone} />
            </div>

            <div className="bg-color-controls">
              <div className="bg-color-picker-wrap">
                <label htmlFor={colorPickerId} className="bg-inline-label">
                  选取颜色
                </label>
                <div className="bg-color-input-row">
                  <input
                    id={colorPickerId}
                    name="bgColorPicker"
                    type="color"
                    className="bg-color-native"
                    value={color}
                    disabled={busy}
                    onChange={e => {
                      const next = e.target.value.toLowerCase();
                      setColor(next);
                      setHexDraft(next);
                      setHexInvalid(false);
                      setError('');
                    }}
                  />
                  <input
                    ref={hexInputRef}
                    id={hexInputId}
                    name="bgColorHex"
                    type="text"
                    className="bg-color-hex"
                    value={hexDraft}
                    maxLength={7}
                    aria-label="十六进制色值"
                    aria-invalid={hexInvalid || undefined}
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="none"
                    disabled={busy}
                    onChange={e => {
                      const val = e.target.value;
                      setHexDraft(val);
                      setHexInvalid(false);
                      setError('');
                      const parsed = normalizeHexColor(val);
                      if (parsed) setColor(parsed);
                    }}
                    onBlur={() => {
                      const parsed = normalizeHexColor(hexDraft);
                      if (parsed) {
                        setColor(parsed);
                        setHexDraft(parsed);
                        setHexInvalid(false);
                      } else {
                        setHexInvalid(true);
                      }
                    }}
                  />
                  <span className="bg-tone-pill">{colorTone === 'light' ? '浅底深字' : '深底浅字'}</span>
                </div>
              </div>
            </div>

            <div className="bg-swatch-section">
              <span className="bg-section-caption">推荐配色</span>
              <div className="bg-swatch-grid" role="group" aria-label="预设背景颜色">
                {PRESET_BACKGROUND_COLORS.map(preset => {
                  const active = color.toLowerCase() === preset.hex;
                  const tone = backgroundToneForColor(preset.hex);
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      className={`bg-swatch-btn is-tone-${tone} ${active ? 'is-active' : ''}`}
                      style={{ '--swatch-color': preset.hex } as CSSProperties}
                      aria-label={`${preset.label} ${preset.hex}`}
                      aria-pressed={active}
                      title={`${preset.label} (${preset.hex})`}
                      disabled={busy}
                      onClick={() => {
                        setColor(preset.hex);
                        setHexDraft(preset.hex);
                        setHexInvalid(false);
                        setError('');
                      }}
                    >
                      {active ? <Check size={14} strokeWidth={2.8} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {mode === 'image' ? (
          <div className="bg-image-panel">
            {loadingList ? (
              <div className="bg-loading-box">
                <LoaderCircle size={18} className="spin" />
                <span>正在加载已上传图片…</span>
              </div>
            ) : inspectedItem ? (
              <section className="bg-crop-studio" aria-label="背景预览与裁切缩放">
                <div className="bg-studio-head">
                  <div className="bg-studio-meta">
                    <strong className="bg-studio-filename" title={inspectedItem.filename}>
                      {inspectedItem.filename}
                    </strong>
                    <span className="bg-studio-specs">
                      {inspectedItem.mimeType === 'image/gif' ? 'GIF 动图' : '静态图'}
                      {inspectedItem.width && inspectedItem.height
                        ? ` · ${inspectedItem.width}×${inspectedItem.height} (${formatRatioLabel(inspectedItem.width, inspectedItem.height)})`
                        : ''}
                      {` · ${formatFileSize(inspectedItem.size)}`}
                    </span>
                    {inspectedMismatch ? (
                      <span className="bg-ratio-tip">
                        与当前屏幕比例（{formatRatioLabel(viewport.width, viewport.height)}）不同，可裁切或完整缩放
                      </span>
                    ) : null}
                  </div>
                  {selectedItems.length >= 2 ? (
                    <button
                      type="button"
                      className="bg-mini-btn"
                      disabled={busy || shuffling}
                      onClick={() => void handleShufflePreview()}
                      title="调用随机背景接口预览另一张已选图片"
                    >
                      <Shuffle size={13} aria-hidden="true" />
                      <span>{shuffling ? '切换中…' : '随机预览'}</span>
                    </button>
                  ) : null}
                </div>

                <InteractiveImagePreview
                  item={inspectedItem}
                  defaultFit={defaultFit}
                  backdropColor={useLetterboxColor ? color : ''}
                  scrim={scrim}
                  viewportW={viewport.width}
                  viewportH={viewport.height}
                  onUpdateCrop={patch => updateItem(inspectedItem.id, patch, true)}
                />

                <div className="bg-item-controls">
                  <fieldset className="bg-inline-fieldset">
                    <legend>此图适配</legend>
                    <div className="bg-pill-group">
                      {(
                        [
                          { value: '', label: '跟随默认' },
                          { value: 'cover', label: '裁切铺满' },
                          { value: 'contain', label: '完整缩放' },
                        ] as const
                      ).map(opt => {
                        const id = `${itemFitGroupName}-${opt.value || 'auto'}`;
                        const current = inspectedItem.fit || '';
                        return (
                          <div key={opt.value || 'auto'} className="bg-pill-option">
                            <input
                              id={id}
                              type="radio"
                              name="itemFit"
                              value={opt.value}
                              checked={current === opt.value}
                              disabled={busy}
                              className="visually-hidden"
                              onChange={() => updateItem(inspectedItem.id, { fit: opt.value }, true)}
                            />
                            <label htmlFor={id}>{opt.label}</label>
                          </div>
                        );
                      })}
                    </div>
                  </fieldset>

                  {effectiveInspectedFit === 'cover' ? (
                    <div className="bg-zoom-row">
                      <label htmlFor={zoomSliderId}>
                        缩放裁切
                        <span className="bg-value-num">{Math.round(inspectedItem.zoom * 100)}%</span>
                      </label>
                      <input
                        id={zoomSliderId}
                        type="range"
                        min={1}
                        max={2.5}
                        step={0.05}
                        value={inspectedItem.zoom}
                        disabled={busy}
                        onChange={e => updateItem(inspectedItem.id, { zoom: Number(e.target.value) }, true)}
                      />
                      <button
                        type="button"
                        className="bg-mini-btn"
                        disabled={busy || !hasCustomCrop}
                        onClick={() => updateItem(inspectedItem.id, { posX: 50, posY: 50, zoom: 1 }, true)}
                        title="重置裁切位置和缩放"
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        <span>重置</span>
                      </button>
                    </div>
                  ) : (
                    <p className="bg-contain-note">完整缩放会保留整张图片比例不裁切，屏幕边缘空余由背景底色填充。</p>
                  )}
                </div>
              </section>
            ) : null}

            <div
              className={`bg-upload-zone ${dragOver ? 'is-drag-over' : ''} ${uploading ? 'is-uploading' : ''}`}
              onDragOver={e => {
                e.preventDefault();
                if (!uploading && !saving) setDragOver(true);
              }}
              onDragLeave={e => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
              }}
              onDrop={handleDrop}
            >
              <input
                ref={fileInputRef}
                id={fileInputId}
                type="file"
                name="backgroundFiles"
                multiple
                accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                disabled={busy}
                className="visually-hidden"
                onChange={e => {
                  if (e.target.files?.length) void handleFiles(e.target.files);
                }}
              />
              <label htmlFor={fileInputId} className="bg-upload-label">
                {uploading ? <LoaderCircle size={18} className="spin" /> : <Upload size={18} aria-hidden="true" />}
                <span className="bg-upload-text">
                  <strong>{uploading ? `正在上传 ${uploadCount} 张图片…` : '上传图片或 GIF（支持一次多选或拖入）'}</strong>
                  <small>JPG / PNG / GIF / WebP / AVIF · 单张上限 20 MB · 最多保存 {MAX_BACKGROUND_FILES_PER_USER} 张</small>
                </span>
              </label>
            </div>

            {items.length > 0 ? (
              <section className="bg-gallery-section" aria-label="已上传背景图片库">
                <div className="bg-gallery-head">
                  <span className="bg-section-caption">
                    已选 <strong>{selectedItems.length}</strong> / {items.length} 张参与随机
                    {selectedItems.length > 1 ? '（打开页面时由接口随机返回一张）' : ''}
                  </span>
                  {items.length > 1 ? (
                    <div className="bg-gallery-bulk">
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy || selectedItems.length === items.length}
                        onClick={() => setItems(prev => prev.map(it => ({ ...it, selected: true })))}
                      >
                        全选
                      </button>
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy || selectedItems.length === 0}
                        onClick={() => setItems(prev => prev.map(it => ({ ...it, selected: false })))}
                      >
                        清空
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="bg-thumb-grid">
                  {items.map(item => (
                    <BackgroundThumb
                      key={item.id}
                      item={item}
                      inspected={inspectedItem?.id === item.id}
                      viewportW={viewport.width}
                      viewportH={viewport.height}
                      confirmDelete={confirmDeleteId === item.id}
                      deleting={deletingId === item.id}
                      disabled={busy}
                      onInspect={() => {
                        setInspectedId(item.id);
                        setConfirmDeleteId('');
                      }}
                      onToggleSelected={() => updateItem(item.id, { selected: !item.selected })}
                      onAskDelete={() => setConfirmDeleteId(item.id)}
                      onCancelDelete={() => setConfirmDeleteId('')}
                      onConfirmDelete={() => void handleDelete(item.id)}
                    />
                  ))}
                </div>
              </section>
            ) : !loadingList ? (
              <p className="subtle bg-empty-hint">
                上传 1 张或多张静态图片 / GIF；勾选多张后，每次打开主页都会自动向服务端请求随机一张作为背景。
              </p>
            ) : null}

            <details className="bg-global-options">
              <summary>默认比例适配、遮罩暗度与留白底色</summary>
              <div className="bg-global-options-body">
                <fieldset className="bg-inline-fieldset">
                  <legend>比例不同时默认方式</legend>
                  <div className="bg-pill-group">
                    {(
                      [
                        { value: 'cover', label: '裁切铺满', icon: Crop },
                        { value: 'contain', label: '完整缩放', icon: Maximize2 },
                      ] as const
                    ).map(opt => {
                      const Icon = opt.icon;
                      const id = `${defaultFitGroupName}-${opt.value}`;
                      return (
                        <div key={opt.value} className="bg-pill-option">
                          <input
                            id={id}
                            type="radio"
                            name="defaultBgFit"
                            value={opt.value}
                            checked={defaultFit === opt.value}
                            disabled={busy}
                            className="visually-hidden"
                            onChange={() => setDefaultFit(opt.value)}
                          />
                          <label htmlFor={id}>
                            <Icon size={13} aria-hidden="true" />
                            <span>{opt.label}</span>
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </fieldset>

                <div className="bg-slider-field">
                  <label htmlFor={scrimSliderId}>
                    背景暗度遮罩（提升图标与文字清晰度）
                    <span className="bg-value-num">{scrim}%</span>
                  </label>
                  <input
                    id={scrimSliderId}
                    type="range"
                    min={0}
                    max={70}
                    step={2}
                    value={scrim}
                    disabled={busy}
                    onChange={e => setScrim(Number(e.target.value))}
                  />
                </div>

                <div className="bg-letterbox-row">
                  <label htmlFor={letterboxColorId} className="bg-inline-label">
                    留白 / 加载底色
                  </label>
                  <div className="bg-letterbox-controls">
                    <input
                      id={letterboxColorId}
                      type="color"
                      className="bg-color-native is-compact"
                      value={color}
                      disabled={busy}
                      onChange={e => {
                        const next = e.target.value.toLowerCase();
                        setColor(next);
                        setHexDraft(next);
                        setUseLetterboxColor(true);
                      }}
                    />
                    <span className="bg-letterbox-code">{useLetterboxColor ? color : '跟随系统默认'}</span>
                    {useLetterboxColor ? (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => setUseLetterboxColor(false)}
                      >
                        恢复跟随系统
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </details>
          </div>
        ) : null}

        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}

        <footer className="dialog-actions">
          <button type="button" onClick={close} disabled={busy}>
            取消
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {saving ? '保存中…' : '保存背景'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
