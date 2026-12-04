import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  Columns2,
  Equal,
  Rows2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  LAYOUT_PRESETS,
  MAX_LAYOUT_REGIONS,
  canSplitPane,
  paneDisplayName,
  type LayoutNode,
  type PaneNode,
  type PresetId,
  type SplitDirection,
} from './logic';

const COLUMN_OPTIONS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const ROW_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

export function PresetGlyph({ id }: { id: PresetId }) {
  return (
    <svg className="preset-glyph" viewBox="0 0 28 20" aria-hidden="true">
      {id === 'single' ? <rect x="2" y="2" width="24" height="16" rx="2.5" /> : null}
      {id === 'cols-2' ? (
        <>
          <rect x="2" y="2" width="10.75" height="16" rx="2" />
          <rect x="15.25" y="2" width="10.75" height="16" rx="2" />
        </>
      ) : null}
      {id === 'sidebar-left' ? (
        <>
          <rect x="2" y="2" width="6.75" height="16" rx="2" />
          <rect x="11.25" y="2" width="14.75" height="16" rx="2" />
        </>
      ) : null}
      {id === 'rows-2' ? (
        <>
          <rect x="2" y="2" width="24" height="6.75" rx="2" />
          <rect x="2" y="11.25" width="24" height="6.75" rx="2" />
        </>
      ) : null}
      {id === 'cols-3' ? (
        <>
          <rect x="2" y="2" width="6.5" height="16" rx="1.8" />
          <rect x="10.75" y="2" width="6.5" height="16" rx="1.8" />
          <rect x="19.5" y="2" width="6.5" height="16" rx="1.8" />
        </>
      ) : null}
      {id === 'left-1-right-2' ? (
        <>
          <rect x="2" y="2" width="9" height="16" rx="2" />
          <rect x="13.5" y="2" width="12.5" height="6.75" rx="2" />
          <rect x="13.5" y="11.25" width="12.5" height="6.75" rx="2" />
        </>
      ) : null}
      {id === 'top-1-bottom-2' ? (
        <>
          <rect x="2" y="2" width="24" height="6" rx="2" />
          <rect x="2" y="10.5" width="10.75" height="7.5" rx="2" />
          <rect x="15.25" y="10.5" width="10.75" height="7.5" rx="2" />
        </>
      ) : null}
      {id === 'grid-2x2' ? (
        <>
          <rect x="2" y="2" width="10.75" height="6.75" rx="1.8" />
          <rect x="15.25" y="2" width="10.75" height="6.75" rx="1.8" />
          <rect x="2" y="11.25" width="10.75" height="6.75" rx="1.8" />
          <rect x="15.25" y="11.25" width="10.75" height="6.75" rx="1.8" />
        </>
      ) : null}
    </svg>
  );
}

export function LayoutEditorBar({
  activePreset,
  paneCount,
  hasSplits,
  busy,
  notice,
  swapSourceName,
  onSelectPreset,
  onEqualizeAll,
  onOpenDefaults,
  onCancelSwap,
  onCancel,
  onSave,
}: {
  activePreset: PresetId | 'custom';
  paneCount: number;
  hasSplits: boolean;
  busy: boolean;
  notice: string;
  swapSourceName: string;
  onSelectPreset: (id: PresetId) => void;
  onEqualizeAll: () => void;
  onOpenDefaults: () => void;
  onCancelSwap: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <>
      <section className="layout-editor-bar" aria-label="编辑界面布局">
        <div className="layout-bar-top">
          <div className="layout-bar-heading">
            <strong>编辑界面</strong>
            <span className="layout-bar-count">
              {paneCount}/{MAX_LAYOUT_REGIONS}
            </span>
          </div>
          <div className="preset-strip" role="group" aria-label="布局预设">
            {LAYOUT_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                className="preset-btn"
                aria-pressed={activePreset === preset.id}
                title={preset.description}
                disabled={busy}
                onClick={() => onSelectPreset(preset.id)}
              >
                <PresetGlyph id={preset.id} />
                <span>{preset.label}</span>
              </button>
            ))}
          </div>
          <div className="layout-bar-actions">
            {hasSplits ? (
              <button
                type="button"
                className="layout-tool-btn"
                title="将所有分割区域恢复为等比（也可双击分隔线）"
                disabled={busy}
                onClick={onEqualizeAll}
              >
                <Equal size={14} aria-hidden="true" />
                <span>均分</span>
              </button>
            ) : null}
            <button
              type="button"
              className="layout-tool-btn"
              title="设置默认桌面与手机列数"
              disabled={busy}
              onClick={onOpenDefaults}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
              <span>默认列数</span>
            </button>
            <button type="button" className="layout-cancel-btn" disabled={busy} onClick={onCancel}>
              取消
            </button>
            <button type="button" className="primary layout-save-btn" disabled={busy} onClick={onSave}>
              <Check size={14} aria-hidden="true" />
              <span>{busy ? '保存中…' : '保存布局'}</span>
            </button>
          </div>
        </div>
      </section>
      {swapSourceName || notice ? (
        <div className="layout-editor-toast" role="status">
          {swapSourceName ? (
            <>
              <span>已选中「{swapSourceName}」，点击另一个区域以交换位置</span>
              <button type="button" className="text-button" onClick={onCancelSwap}>
                取消交换
              </button>
            </>
          ) : (
            <span>{notice}</span>
          )}
        </div>
      ) : null}
    </>
  );
}

export function SplitDivider({
  splitId,
  index,
  direction,
  firstSize,
  secondSize,
  onResize,
  onEqualize,
}: {
  splitId: string;
  index: number;
  direction: SplitDirection;
  firstSize: number;
  secondSize: number;
  onResize: (splitId: string, index: number, desiredFirst: number, snap: boolean) => void;
  onEqualize: (splitId: string, index: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [showBadge, setShowBadge] = useState(false);
  const badgeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragState = useRef<{
    startPos: number;
    startFirst: number;
    containerSpan: number;
    combined: number;
  } | null>(null);

  useEffect(() => () => clearTimeout(badgeTimer.current), []);

  const flashBadge = () => {
    setShowBadge(true);
    clearTimeout(badgeTimer.current);
    badgeTimer.current = setTimeout(() => setShowBadge(false), 900);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const parent = ref.current?.closest<HTMLElement>('.split-group');
    if (!parent) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = parent.getBoundingClientRect();
    let dividersSpan = 0;
    for (const child of parent.children) {
      if (child.classList.contains('split-divider')) {
        const dRect = child.getBoundingClientRect();
        dividersSpan += direction === 'horizontal' ? dRect.width : dRect.height;
      }
    }
    const containerSpan = (direction === 'horizontal' ? rect.width : rect.height) - dividersSpan;
    if (containerSpan <= 0) return;
    dragState.current = {
      startPos: direction === 'horizontal' ? event.clientX : event.clientY,
      startFirst: firstSize,
      containerSpan,
      combined: firstSize + secondSize,
    };
    setActive(true);
    setShowBadge(true);
    clearTimeout(badgeTimer.current);
    ref.current?.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = dragState.current;
    if (!state) return;
    const pos = direction === 'horizontal' ? event.clientX : event.clientY;
    const deltaPct = ((pos - state.startPos) / state.containerSpan) * 100;
    onResize(splitId, index, state.startFirst + deltaPct, !event.altKey);
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragState.current) return;
    dragState.current = null;
    setActive(false);
    setShowBadge(false);
    if (ref.current?.hasPointerCapture(event.pointerId)) {
      ref.current.releasePointerCapture(event.pointerId);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 5 : 2;
    const decKey = direction === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
    const incKey = direction === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
    if (event.key === decKey) {
      event.preventDefault();
      onResize(splitId, index, firstSize - step, false);
      flashBadge();
    } else if (event.key === incKey) {
      event.preventDefault();
      onResize(splitId, index, firstSize + step, false);
      flashBadge();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onEqualize(splitId, index);
      flashBadge();
    }
  };

  const combined = firstSize + secondSize;
  const label = direction === 'horizontal' ? '调整左右区域宽度比例' : '调整上下区域高度比例';

  return (
    <div
      ref={ref}
      role="separator"
      tabIndex={0}
      aria-orientation={direction === 'horizontal' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuemin={Math.round(Math.min(12, combined / 2))}
      aria-valuemax={Math.round(combined - Math.min(12, combined / 2))}
      aria-valuenow={Math.round(firstSize)}
      title="拖动调整比例，双击恢复等分，方向键微调"
      className={`split-divider is-${direction} ${active ? 'is-active' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => {
        onEqualize(splitId, index);
        flashBadge();
      }}
      onKeyDown={onKeyDown}
    >
      <span className="split-divider-grip" aria-hidden="true" />
      {showBadge ? (
        <span className="split-divider-badge" aria-hidden="true">
          {Math.round(firstSize)}% / {Math.round(secondSize)}%
        </span>
      ) : null}
    </div>
  );
}

export function PaneEditToolbar({
  pane,
  index,
  root,
  paneCount,
  bookmarkCount,
  defaultDesktopColumns,
  isSwapSource,
  isSwapCandidate,
  busy,
  onRename,
  onChangeColumns,
  onChangeRows,
  onSplit,
  onSwap,
  onRemove,
}: {
  pane: PaneNode;
  index: number;
  root: LayoutNode;
  paneCount: number;
  bookmarkCount: number;
  defaultDesktopColumns: number;
  isSwapSource: boolean;
  isSwapCandidate: boolean;
  busy: boolean;
  onRename: (paneId: string, title: string) => void;
  onChangeColumns: (paneId: string, columns?: number) => void;
  onChangeRows: (paneId: string, rows?: number) => void;
  onSplit: (paneId: string, direction: SplitDirection) => void;
  onSwap: (paneId: string) => void;
  onRemove: (paneId: string) => void;
}) {
  const canSplitH = !busy && canSplitPane(root, pane.id, 'horizontal');
  const canSplitV = !busy && canSplitPane(root, pane.id, 'vertical');
  const displayName = paneDisplayName(pane, index);
  return (
    <div className="pane-edit-toolbar" onClick={e => e.stopPropagation()}>
      <div className="pane-edit-title-wrap">
        <input
          className="pane-title-input"
          value={pane.title || ''}
          maxLength={40}
          disabled={busy}
          placeholder={`区域 ${index + 1}`}
          aria-label={`区域 ${index + 1} 名称`}
          onChange={e => onRename(pane.id, e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape' || e.key === 'Enter') {
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
        />
        <span className="pane-count-pill" title={`${bookmarkCount} 个书签`}>
          {bookmarkCount}
        </span>
      </div>
      <div className="pane-edit-controls">
        <div className="pane-grid-selects">
          <select
            className="pane-cols-select"
            value={pane.columns ? String(pane.columns) : 'auto'}
            disabled={busy}
            aria-label={`${displayName} 列数`}
            title="每行列数"
            onChange={e => {
              const val = e.target.value;
              onChangeColumns(pane.id, val === 'auto' ? undefined : Number(val));
            }}
          >
            <option value="auto">{paneCount === 1 ? `${defaultDesktopColumns}列` : '自动列'}</option>
            {COLUMN_OPTIONS.map(col => (
              <option key={col} value={col}>
                {col}列
              </option>
            ))}
          </select>
          <select
            className="pane-cols-select"
            value={pane.rows ? String(pane.rows) : 'auto'}
            disabled={busy}
            aria-label={`${displayName} 行数`}
            title="可视行数（按区域高度自适应行高）"
            onChange={e => {
              const val = e.target.value;
              onChangeRows(pane.id, val === 'auto' ? undefined : Number(val));
            }}
          >
            <option value="auto">自动行</option>
            {ROW_OPTIONS.map(row => (
              <option key={row} value={row}>
                {row}行
              </option>
            ))}
          </select>
        </div>
        <div className="pane-tool-group">
          <button
            type="button"
            className="icon-button pane-tool-btn"
            disabled={!canSplitH}
            aria-label={`左右拆分 ${displayName}`}
            title="左右拆分"
            onClick={() => onSplit(pane.id, 'horizontal')}
          >
            <Columns2 size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button pane-tool-btn"
            disabled={!canSplitV}
            aria-label={`上下拆分 ${displayName}`}
            title="上下拆分"
            onClick={() => onSplit(pane.id, 'vertical')}
          >
            <Rows2 size={14} aria-hidden="true" />
          </button>
          {paneCount > 1 ? (
            <button
              type="button"
              className={`icon-button pane-tool-btn ${isSwapSource ? 'is-active' : ''} ${isSwapCandidate ? 'is-candidate' : ''}`}
              disabled={busy}
              aria-pressed={isSwapSource}
              aria-label={
                isSwapSource
                  ? `取消交换 ${displayName}`
                  : isSwapCandidate
                    ? `与 ${displayName} 交换位置`
                    : `交换 ${displayName} 的位置`
              }
              title={isSwapSource ? '取消交换' : isSwapCandidate ? '点击交换到此位置' : '交换位置'}
              onClick={() => onSwap(pane.id)}
            >
              {isSwapSource ? <X size={14} aria-hidden="true" /> : <ArrowLeftRight size={14} aria-hidden="true" />}
            </button>
          ) : null}
          <button
            type="button"
            className="icon-button pane-tool-btn is-danger"
            disabled={busy || paneCount <= 1}
            aria-label={`删除 ${displayName}`}
            title={bookmarkCount > 0 ? '删除区域（书签会移入相邻区域）' : '删除区域'}
            onClick={() => onRemove(pane.id)}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function MobileLayoutEditor({
  panes,
  root,
  counts,
  defaultDesktopColumns,
  busy,
  onRename,
  onChangeColumns,
  onChangeRows,
  onSplit,
  onSwapPair,
  onRemove,
}: {
  panes: PaneNode[];
  root: LayoutNode;
  counts: Map<string, number>;
  defaultDesktopColumns: number;
  busy: boolean;
  onRename: (paneId: string, title: string) => void;
  onChangeColumns: (paneId: string, columns?: number) => void;
  onChangeRows: (paneId: string, rows?: number) => void;
  onSplit: (paneId: string, direction: SplitDirection) => void;
  onSwapPair: (aId: string, bId: string) => void;
  onRemove: (paneId: string) => void;
}) {
  return (
    <div className="mobile-layout-list" role="list" aria-label="区域列表">
      {panes.map((pane, index) => {
        const count = counts.get(pane.id) || 0;
        const name = paneDisplayName(pane, index);
        return (
          <div key={pane.id} className="mobile-layout-card" role="listitem">
            <div className="mobile-layout-card-head">
              <input
                className="pane-title-input"
                value={pane.title || ''}
                maxLength={40}
                disabled={busy}
                placeholder={`区域 ${index + 1}（可留空）`}
                aria-label={`区域 ${index + 1} 名称`}
                onChange={e => onRename(pane.id, e.target.value)}
              />
              <span className="pane-count-pill">{count} 条</span>
            </div>
            <div className="mobile-layout-card-actions">
              <div className="pane-grid-selects">
                <select
                  className="pane-cols-select"
                  value={pane.columns ? String(pane.columns) : 'auto'}
                  disabled={busy}
                  aria-label={`${name} 桌面列数`}
                  onChange={e => {
                    const val = e.target.value;
                    onChangeColumns(pane.id, val === 'auto' ? undefined : Number(val));
                  }}
                >
                  <option value="auto">
                    {panes.length === 1 ? `默认${defaultDesktopColumns}列` : '自动列'}
                  </option>
                  {COLUMN_OPTIONS.map(col => (
                    <option key={col} value={col}>
                      {col}列
                    </option>
                  ))}
                </select>
                <select
                  className="pane-cols-select"
                  value={pane.rows ? String(pane.rows) : 'auto'}
                  disabled={busy}
                  aria-label={`${name} 桌面行数`}
                  onChange={e => {
                    const val = e.target.value;
                    onChangeRows(pane.id, val === 'auto' ? undefined : Number(val));
                  }}
                >
                  <option value="auto">自动行</option>
                  {ROW_OPTIONS.map(row => (
                    <option key={row} value={row}>
                      {row}行
                    </option>
                  ))}
                </select>
              </div>
              <div className="pane-tool-group">
                <button
                  type="button"
                  className="icon-button pane-tool-btn"
                  disabled={busy || index === 0}
                  aria-label={`上移 ${name}`}
                  onClick={() => onSwapPair(pane.id, panes[index - 1].id)}
                >
                  <ArrowUp size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button pane-tool-btn"
                  disabled={busy || index === panes.length - 1}
                  aria-label={`下移 ${name}`}
                  onClick={() => onSwapPair(pane.id, panes[index + 1].id)}
                >
                  <ArrowDown size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button pane-tool-btn"
                  disabled={busy || !canSplitPane(root, pane.id, 'horizontal')}
                  aria-label={`左右拆分 ${name}`}
                  title="左右拆分"
                  onClick={() => onSplit(pane.id, 'horizontal')}
                >
                  <Columns2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button pane-tool-btn"
                  disabled={busy || !canSplitPane(root, pane.id, 'vertical')}
                  aria-label={`上下拆分 ${name}`}
                  title="上下拆分"
                  onClick={() => onSplit(pane.id, 'vertical')}
                >
                  <Rows2 size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button pane-tool-btn is-danger"
                  disabled={busy || panes.length <= 1}
                  aria-label={`删除 ${name}`}
                  onClick={() => onRemove(pane.id)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
