export type Bookmark = {
  id: string;
  url: string;
  title: string;
  icon: string;
  tags: string[];
  regionId?: string;
};
export type Grid = { columns: number; rows: number };
export type SplitDirection = 'horizontal' | 'vertical';
export type PaneNode = {
  type: 'pane';
  id: string;
  title?: string;
  columns?: number;
  rows?: number;
};
export type SplitNode = {
  type: 'split';
  id: string;
  direction: SplitDirection;
  sizes: number[];
  children: LayoutNode[];
};
export type LayoutNode = PaneNode | SplitNode;
export type BackgroundMode = 'default' | 'color' | 'image';
export type BackgroundFit = 'cover' | 'contain';
export type BackgroundSettings = {
  mode: BackgroundMode;
  color?: string;
  fit?: BackgroundFit;
  scrim?: number;
};
export type BackgroundImage = {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  selected: boolean;
  fit?: '' | BackgroundFit;
  posX: number;
  posY: number;
  zoom: number;
  url: string;
  createdAt: number;
};
export type BackgroundRejected = {
  filename: string;
  reason: string;
};
export type BackgroundUploadResult = {
  items: BackgroundImage[];
  rejected: BackgroundRejected[];
};
export type BackgroundRandomResult = {
  item: BackgroundImage | null;
  totalSelected: number;
};
export type BackgroundPrefUpdate = {
  id: string;
  selected: boolean;
  fit: '' | BackgroundFit;
  posX: number;
  posY: number;
  zoom: number;
};
export type Settings = { desktop: Grid; mobile: Grid; layout?: LayoutNode; background?: BackgroundSettings };
export type Library = { version: number; bookmarks: Bookmark[]; settings: Settings };
export type User = { id: number; username: string; admin: boolean };
export type SessionBootstrap = User & { library: Library; token?: string; extensionAvailable?: boolean };
export type SaveResult = { ok: boolean; error?: string };

export const DEFAULT_REGION_ID = 'main';
export const MAX_LAYOUT_REGIONS = 12;
export const MAX_LAYOUT_DEPTH = 6;
export const MIN_SPLIT_SIZE = 12;
const HARD_MIN_SPLIT_SIZE = 5;

export const DEFAULT_BACKGROUND_COLOR = '#1e293b';
export const DEFAULT_IMAGE_SCRIM = 18;
export const MAX_BACKGROUND_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_BACKGROUND_FILES_PER_USER = 50;
export const ACCEPTED_BACKGROUND_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
]);
export const PRESET_BACKGROUND_COLORS = [
  { hex: '#f7f8fa', label: '浅灰白' },
  { hex: '#f4efe6', label: '暖米纸' },
  { hex: '#eaf2ec', label: '淡青绿' },
  { hex: '#e9eff9', label: '雾蓝' },
  { hex: '#f5ebf2', label: '柔粉雾' },
  { hex: '#2a3342', label: '石板蓝' },
  { hex: '#14181f', label: '深炭黑' },
  { hex: '#1c2b26', label: '深森绿' },
  { hex: '#282035', label: '暮紫' },
  { hex: '#2d241e', label: '深胡桃' },
] as const;

export function normalizeHexColor(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const expanded = trimmed
      .split('')
      .map(ch => ch + ch)
      .join('');
    return `#${expanded.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return null;
}

export function colorRelativeLuminance(hex: string): number {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return 0.9;
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;
  const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function backgroundToneForColor(hex: string): 'light' | 'dark' {
  // Matches WCAG 2.1 AA contrast midpoint (relative luminance 0.17913).
  return colorRelativeLuminance(hex) > 0.17913 ? 'light' : 'dark';
}

export function resolveEffectiveFit(
  image: Pick<BackgroundImage, 'fit'>,
  settings?: BackgroundSettings,
): BackgroundFit {
  if (image.fit === 'cover' || image.fit === 'contain') return image.fit;
  return settings?.fit === 'contain' ? 'contain' : 'cover';
}

export function aspectMismatchRatio(imgW: number, imgH: number, viewW: number, viewH: number): number {
  if (imgW <= 0 || imgH <= 0 || viewW <= 0 || viewH <= 0) return 1;
  const imgRatio = imgW / imgH;
  const viewRatio = viewW / viewH;
  return Math.max(imgRatio / viewRatio, viewRatio / imgRatio);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function computeCoverPanPosition(params: {
  naturalW: number;
  naturalH: number;
  boxW: number;
  boxH: number;
  zoom: number;
  startPosX: number;
  startPosY: number;
  deltaX: number;
  deltaY: number;
}): { posX: number; posY: number } {
  const { naturalW, naturalH, boxW, boxH, zoom, startPosX, startPosY, deltaX, deltaY } = params;
  if (naturalW <= 0 || naturalH <= 0 || boxW <= 0 || boxH <= 0) {
    return { posX: clampNumber(startPosX, 0, 100), posY: clampNumber(startPosY, 0, 100) };
  }
  const safeZoom = clampNumber(zoom, 1, 2.5);
  const baseScale = Math.max(boxW / naturalW, boxH / naturalH);
  const overflowX = naturalW * baseScale * safeZoom - boxW;
  const overflowY = naturalH * baseScale * safeZoom - boxH;
  const nextX = overflowX > 0.5 ? clampNumber(startPosX - (deltaX / overflowX) * 100, 0, 100) : 50;
  const nextY = overflowY > 0.5 ? clampNumber(startPosY - (deltaY / overflowY) * 100, 0, 100) : 50;
  return {
    posX: Math.round(nextX * 10) / 10,
    posY: Math.round(nextY * 10) / 10,
  };
}

export function backgroundImageCSS(
  image: Pick<BackgroundImage, 'fit' | 'posX' | 'posY' | 'zoom'>,
  settings?: BackgroundSettings,
): {
  objectFit: BackgroundFit;
  objectPosition: string;
  transform?: string;
  transformOrigin?: string;
} {
  const fit = resolveEffectiveFit(image, settings);
  if (fit === 'contain') {
    return {
      objectFit: 'contain',
      objectPosition: '50% 50%',
    };
  }
  const posX = clampNumber(Number.isFinite(image.posX) ? image.posX : 50, 0, 100);
  const posY = clampNumber(Number.isFinite(image.posY) ? image.posY : 50, 0, 100);
  const zoom = clampNumber(Number.isFinite(image.zoom) ? image.zoom : 1, 1, 2.5);
  return {
    objectFit: 'cover',
    objectPosition: `${posX}% ${posY}%`,
    ...(zoom > 1.001
      ? {
          transform: `scale(${zoom})`,
          transformOrigin: `${posX}% ${posY}%`,
        }
      : {}),
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type PresetId =
  | 'single'
  | 'cols-2'
  | 'sidebar-left'
  | 'rows-2'
  | 'cols-3'
  | 'left-1-right-2'
  | 'top-1-bottom-2'
  | 'grid-2x2';

export type LayoutPreset = {
  id: PresetId;
  label: string;
  description: string;
  paneCount: number;
};

export const LAYOUT_PRESETS: LayoutPreset[] = [
  { id: 'single', label: '单区', description: '整屏单区域', paneCount: 1 },
  { id: 'cols-2', label: '左右', description: '左右等宽两栏', paneCount: 2 },
  { id: 'sidebar-left', label: '左窄右宽', description: '30% / 70% 两栏', paneCount: 2 },
  { id: 'rows-2', label: '上下', description: '上下等高两区', paneCount: 2 },
  { id: 'cols-3', label: '三栏', description: '左右等宽三栏', paneCount: 3 },
  { id: 'left-1-right-2', label: '左一右二', description: '左主栏 + 右上下', paneCount: 3 },
  { id: 'top-1-bottom-2', label: '上一下二', description: '上通栏 + 下左右', paneCount: 3 },
  { id: 'grid-2x2', label: '四宫格', description: '2 × 2 四个区域', paneCount: 4 },
];

const utf8Encoder = new TextEncoder();
export function utf8Length(value: string): number {
  return utf8Encoder.encode(value).length;
}

export function normalizeURL(input: string): string {
  let raw = input.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(raw)) raw = `https://${raw}`;
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new Error('请输入不含账号密码的 HTTP/HTTPS 网址');
  }
  // Keep path, query and fragment exactly as entered; do not merge distinct bookmarks.
  return raw;
}

const LOCAL_OR_PRIVATE_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?::\d+)?(?:\/|$)/i;

export function normalizeServerOrigin(input: string): string {
  let raw = input.trim();
  if (!raw) throw new Error('请输入服务器地址');
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(raw) && !/^[a-z][a-z\d+.-]*:(?!\d+(?:\/|$))/i.test(raw)) {
    raw = `${LOCAL_OR_PRIVATE_HOST.test(raw) ? 'http' : 'https'}://${raw}`;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('请输入有效的 HTTP/HTTPS 服务器地址');
  }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new Error('请输入不含账号密码的 HTTP/HTTPS 服务器地址');
  }
  return url.origin;
}

export function searchBookmarks(bookmarks: Bookmark[], query: string, selected: string[]): Bookmark[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return bookmarks
    .map((bookmark, index) => {
      if (selected.length && !bookmark.tags.some(tag => selected.includes(tag))) {
        return { bookmark, index, score: -1 };
      }
      let host = '';
      try {
        host = new URL(bookmark.url).hostname;
      } catch {
        /* server rejects malformed URLs */
      }
      const fields = [[bookmark.title], bookmark.tags, [host], [bookmark.url]].map(group =>
        group.map(value => value.toLocaleLowerCase()),
      );
      let score = 0;
      for (const term of terms) {
        let best = 0;
        fields.forEach((group, i) =>
          group.forEach(field => {
            if (field.includes(term)) {
              best = Math.max(
                best,
                (4 - i) * 100 + (field === term ? 30 : field.startsWith(term) ? 20 : 10),
              );
            }
          }),
        );
        if (!best) return { bookmark, index, score: -1 };
        score += best;
      }
      return { bookmark, index, score };
    })
    .filter(item => item.score >= 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(item => item.bookmark);
}

export function moveBookmark(bookmarks: Bookmark[], id: string, targetIndex: number): Bookmark[] {
  const index = bookmarks.findIndex(bookmark => bookmark.id === id);
  if (index < 0) return bookmarks;
  const next = [...bookmarks];
  const [item] = next.splice(index, 1);
  next.splice(Math.max(0, Math.min(targetIndex, next.length)), 0, item);
  return next;
}

export function defaultLayout(): PaneNode {
  return { type: 'pane', id: DEFAULT_REGION_ID };
}

export function getLayout(settings?: Settings): LayoutNode {
  return settings?.layout ? settings.layout : defaultLayout();
}

export function cloneLayout(node: LayoutNode): LayoutNode {
  if (node.type === 'pane') return { ...node };
  return {
    ...node,
    sizes: [...node.sizes],
    children: node.children.map(cloneLayout),
  };
}

export function collectPanes(node: LayoutNode): PaneNode[] {
  if (node.type === 'pane') return [node];
  return node.children.flatMap(collectPanes);
}

export function paneDisplayName(pane: PaneNode, index: number): string {
  const trimmed = pane.title?.trim();
  return trimmed || `区域 ${index + 1}`;
}

export function roundSizes(sizes: number[]): number[] {
  if (!sizes.length) return [];
  const total = sizes.reduce((acc, s) => acc + s, 0);
  if (total <= 0) return equalSizes(sizes.length);
  const rounded = sizes.map(s => Math.round(((s * 100) / total) * 100) / 100);
  const diff = Math.round((100 - rounded.reduce((acc, s) => acc + s, 0)) * 100) / 100;
  if (diff !== 0) {
    let maxIdx = 0;
    for (let i = 1; i < rounded.length; i++) {
      if (rounded[i] > rounded[maxIdx]) maxIdx = i;
    }
    rounded[maxIdx] = Math.round((rounded[maxIdx] + diff) * 100) / 100;
  }
  return rounded;
}

export function equalSizes(count: number): number[] {
  if (count <= 0) return [];
  return roundSizes(Array.from({ length: count }, () => 100 / count));
}

export function normalizeLayout(node: LayoutNode): LayoutNode {
  if (node.type === 'pane') {
    const out: PaneNode = { type: 'pane', id: node.id };
    if (node.title !== undefined && node.title !== '') out.title = node.title;
    if (node.columns && node.columns >= 2 && node.columns <= 12) out.columns = node.columns;
    if (node.rows && node.rows >= 1 && node.rows <= 12) out.rows = node.rows;
    return out;
  }
  const normalizedChildren: LayoutNode[] = [];
  const normalizedSizes: number[] = [];
  const baseSizes =
    node.sizes.length === node.children.length ? roundSizes(node.sizes) : equalSizes(node.children.length);
  for (let i = 0; i < node.children.length; i++) {
    const child = normalizeLayout(node.children[i]);
    const share = baseSizes[i];
    if (child.type === 'split' && child.direction === node.direction) {
      for (let j = 0; j < child.children.length; j++) {
        normalizedChildren.push(child.children[j]);
        normalizedSizes.push((share * child.sizes[j]) / 100);
      }
    } else {
      normalizedChildren.push(child);
      normalizedSizes.push(share);
    }
  }
  if (normalizedChildren.length === 1) return normalizedChildren[0];
  return {
    type: 'split',
    id: node.id,
    direction: node.direction,
    sizes: roundSizes(normalizedSizes),
    children: normalizedChildren,
  };
}

export function cleanLayoutForSave(node: LayoutNode): LayoutNode {
  const normalized = normalizeLayout(node);
  const clean = (item: LayoutNode): LayoutNode => {
    if (item.type === 'pane') {
      const out: PaneNode = { type: 'pane', id: item.id };
      const title = item.title?.trim();
      if (title) out.title = title;
      if (item.columns && item.columns >= 2 && item.columns <= 12) out.columns = item.columns;
      if (item.rows && item.rows >= 1 && item.rows <= 12) out.rows = item.rows;
      return out;
    }
    return {
      type: 'split',
      id: item.id,
      direction: item.direction,
      sizes: roundSizes(item.sizes),
      children: item.children.map(clean),
    };
  };
  return clean(normalized);
}

function findPaneContext(
  node: LayoutNode,
  paneId: string,
  depth = 1,
  parentDirection?: SplitDirection,
): { depth: number; parentDirection?: SplitDirection } | null {
  if (node.type === 'pane') {
    return node.id === paneId ? { depth, parentDirection } : null;
  }
  for (const child of node.children) {
    const found = findPaneContext(child, paneId, depth + 1, node.direction);
    if (found) return found;
  }
  return null;
}

export function canSplitPane(root: LayoutNode, paneId: string, direction: SplitDirection): boolean {
  if (collectPanes(root).length >= MAX_LAYOUT_REGIONS) return false;
  const ctx = findPaneContext(root, paneId);
  if (!ctx) return false;
  if (ctx.parentDirection === direction) return true;
  return ctx.depth + 1 <= MAX_LAYOUT_DEPTH;
}

function defaultId(): string {
  return `r-${crypto.randomUUID().slice(0, 8)}`;
}

export function splitPane(
  root: LayoutNode,
  paneId: string,
  direction: SplitDirection,
  makeId: () => string = defaultId,
  newTitle = '',
): { layout: LayoutNode; createdId?: string } {
  if (!canSplitPane(root, paneId, direction)) return { layout: root };
  const newPane: PaneNode = { type: 'pane', id: makeId(), ...(newTitle ? { title: newTitle } : {}) };
  let created = false;
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === 'pane') {
      if (node.id !== paneId) return node;
      created = true;
      return {
        type: 'split',
        id: makeId(),
        direction,
        sizes: [50, 50],
        children: [node, newPane],
      };
    }
    if (node.direction === direction) {
      const idx = node.children.findIndex(child => child.type === 'pane' && child.id === paneId);
      if (idx >= 0) {
        created = true;
        const share = node.sizes[idx];
        const half = share / 2;
        const nextChildren = [...node.children];
        nextChildren.splice(idx + 1, 0, newPane);
        const nextSizes = [...node.sizes];
        nextSizes.splice(idx, 1, half, share - half);
        // Ensure every sibling satisfies the backend minimum split size.
        const safeSizes = nextSizes.some(s => s < HARD_MIN_SPLIT_SIZE)
          ? equalSizes(nextChildren.length)
          : roundSizes(nextSizes);
        return { ...node, children: nextChildren, sizes: safeSizes };
      }
    }
    return { ...node, children: node.children.map(visit) };
  };
  const next = normalizeLayout(visit(root));
  return created ? { layout: next, createdId: newPane.id } : { layout: root };
}

function lastPaneId(node: LayoutNode): string {
  if (node.type === 'pane') return node.id;
  return lastPaneId(node.children[node.children.length - 1]);
}

function firstPaneId(node: LayoutNode): string {
  if (node.type === 'pane') return node.id;
  return firstPaneId(node.children[0]);
}

export function removePane(
  root: LayoutNode,
  paneId: string,
): { layout: LayoutNode; fallbackId: string } | null {
  const panes = collectPanes(root);
  if (panes.length <= 1 || !panes.some(p => p.id === paneId)) return null;
  let fallbackId = '';
  const visit = (node: LayoutNode): LayoutNode | null => {
    if (node.type === 'pane') return node.id === paneId ? null : node;
    const directIdx = node.children.findIndex(c => c.type === 'pane' && c.id === paneId);
    if (directIdx >= 0) {
      const neighborIdx = directIdx > 0 ? directIdx - 1 : 1;
      fallbackId =
        directIdx > 0 ? lastPaneId(node.children[neighborIdx]) : firstPaneId(node.children[neighborIdx]);
      const nextChildren = node.children.filter((_, i) => i !== directIdx);
      const nextSizes = [...node.sizes];
      const removedShare = nextSizes.splice(directIdx, 1)[0];
      const targetSizeIdx = directIdx > 0 ? directIdx - 1 : 0;
      nextSizes[targetSizeIdx] += removedShare;
      if (nextChildren.length === 1) return nextChildren[0];
      return { ...node, children: nextChildren, sizes: roundSizes(nextSizes) };
    }
    const nextChildren: LayoutNode[] = [];
    const nextSizes: number[] = [];
    for (let i = 0; i < node.children.length; i++) {
      const updated = visit(node.children[i]);
      if (updated) {
        nextChildren.push(updated);
        nextSizes.push(node.sizes[i]);
      }
    }
    if (nextChildren.length === 0) return null;
    if (nextChildren.length === 1) return nextChildren[0];
    return { ...node, children: nextChildren, sizes: roundSizes(nextSizes) };
  };
  const nextRaw = visit(root);
  if (!nextRaw) return null;
  const layout = normalizeLayout(nextRaw);
  const remaining = collectPanes(layout);
  if (!fallbackId || !remaining.some(p => p.id === fallbackId)) {
    fallbackId = remaining[0].id;
  }
  return { layout, fallbackId };
}

export function updatePane(
  root: LayoutNode,
  paneId: string,
  patch: Partial<Pick<PaneNode, 'title' | 'columns' | 'rows'>>,
): LayoutNode {
  if (root.type === 'pane') {
    if (root.id !== paneId) return root;
    const next: PaneNode = { ...root };
    if ('title' in patch) {
      if (patch.title === undefined || patch.title === '') delete next.title;
      else next.title = patch.title;
    }
    if ('columns' in patch) {
      if (!patch.columns || patch.columns < 2 || patch.columns > 12) delete next.columns;
      else next.columns = patch.columns;
    }
    if ('rows' in patch) {
      if (!patch.rows || patch.rows < 1 || patch.rows > 12) delete next.rows;
      else next.rows = patch.rows;
    }
    return next;
  }
  return { ...root, children: root.children.map(child => updatePane(child, paneId, patch)) };
}

export function resizeSplitPair(
  root: LayoutNode,
  splitId: string,
  index: number,
  desiredFirst: number,
  snap = false,
): LayoutNode {
  if (root.type === 'pane') return root;
  if (root.id === splitId && index >= 0 && index < root.sizes.length - 1) {
    const combined = root.sizes[index] + root.sizes[index + 1];
    const minEach =
      combined >= MIN_SPLIT_SIZE * 2
        ? MIN_SPLIT_SIZE
        : Math.max(HARD_MIN_SPLIT_SIZE, Math.floor((combined / 2) * 100) / 100);
    let first = Math.max(minEach, Math.min(desiredFirst, combined - minEach));
    if (snap) {
      const targets =
        root.sizes.length === 2
          ? [25, 33.33, 50, 66.67, 75]
          : [combined / 2, 25, 33.33, 50, 66.67, 75];
      for (const target of targets) {
        if (target >= minEach && target <= combined - minEach && Math.abs(first - target) <= 1.5) {
          first = target;
          break;
        }
      }
    }
    const nextSizes = [...root.sizes];
    nextSizes[index] = first;
    nextSizes[index + 1] = combined - first;
    return { ...root, sizes: roundSizes(nextSizes) };
  }
  return {
    ...root,
    children: root.children.map(child => resizeSplitPair(child, splitId, index, desiredFirst, snap)),
  };
}

export function equalizeSplitPair(root: LayoutNode, splitId: string, index: number): LayoutNode {
  if (root.type === 'pane') return root;
  if (root.id === splitId && index >= 0 && index < root.sizes.length - 1) {
    const combined = root.sizes[index] + root.sizes[index + 1];
    return resizeSplitPair(root, splitId, index, combined / 2, false);
  }
  return { ...root, children: root.children.map(child => equalizeSplitPair(child, splitId, index)) };
}

export function equalizeAllSplits(root: LayoutNode): LayoutNode {
  if (root.type === 'pane') return root;
  return {
    ...root,
    sizes: equalSizes(root.children.length),
    children: root.children.map(equalizeAllSplits),
  };
}

export function swapPanes(root: LayoutNode, aId: string, bId: string): LayoutNode {
  if (aId === bId) return root;
  const panes = collectPanes(root);
  const paneA = panes.find(p => p.id === aId);
  const paneB = panes.find(p => p.id === bId);
  if (!paneA || !paneB) return root;
  const visit = (node: LayoutNode): LayoutNode => {
    if (node.type === 'pane') {
      if (node.id === aId) return { ...paneB };
      if (node.id === bId) return { ...paneA };
      return node;
    }
    return { ...node, children: node.children.map(visit) };
  };
  return visit(root);
}

export function applyLayoutPreset(
  presetId: PresetId,
  currentLayout: LayoutNode,
  preservedPanes: PaneNode[] = [],
  makeId: () => string = defaultId,
): LayoutNode {
  const existing = collectPanes(currentLayout);
  const pool: PaneNode[] = [...existing];
  const seen = new Set(pool.map(p => p.id));
  for (const pane of preservedPanes) {
    if (!seen.has(pane.id)) {
      pool.push(pane);
      seen.add(pane.id);
    }
  }
  const slot = (idx: number): PaneNode => {
    const reused = pool[idx];
    if (reused) return { ...reused };
    const id = idx === 0 && !seen.has(DEFAULT_REGION_ID) ? DEFAULT_REGION_ID : makeId();
    seen.add(id);
    return { type: 'pane', id };
  };
  const split = (direction: SplitDirection, sizes: number[], children: LayoutNode[]): SplitNode => {
    let id = makeId();
    while (seen.has(id)) id = makeId();
    seen.add(id);
    return { type: 'split', id, direction, sizes: roundSizes(sizes), children };
  };
  switch (presetId) {
    case 'single':
      return slot(0);
    case 'cols-2':
      return split('horizontal', [50, 50], [slot(0), slot(1)]);
    case 'sidebar-left':
      return split('horizontal', [30, 70], [slot(0), slot(1)]);
    case 'rows-2':
      return split('vertical', [50, 50], [slot(0), slot(1)]);
    case 'cols-3':
      return split('horizontal', [33.33, 33.33, 33.34], [slot(0), slot(1), slot(2)]);
    case 'left-1-right-2':
      return split('horizontal', [38, 62], [slot(0), split('vertical', [50, 50], [slot(1), slot(2)])]);
    case 'top-1-bottom-2':
      return split('vertical', [38, 62], [slot(0), split('horizontal', [50, 50], [slot(1), slot(2)])]);
    case 'grid-2x2':
      return split('vertical', [50, 50], [
        split('horizontal', [50, 50], [slot(0), slot(1)]),
        split('horizontal', [50, 50], [slot(2), slot(3)]),
      ]);
  }
}

function approxSizes(actual: number[], expected: number[], tol = 2): boolean {
  return actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]) <= tol);
}

export function detectPresetId(layout: LayoutNode): PresetId | 'custom' {
  if (layout.type === 'pane') return 'single';
  const [c0, c1, c2] = layout.children;
  if (layout.direction === 'horizontal' && layout.children.length === 2 && c0.type === 'pane' && c1.type === 'pane') {
    if (approxSizes(layout.sizes, [50, 50])) return 'cols-2';
    if (approxSizes(layout.sizes, [30, 70])) return 'sidebar-left';
  }
  if (layout.direction === 'vertical' && layout.children.length === 2 && c0.type === 'pane' && c1.type === 'pane') {
    if (approxSizes(layout.sizes, [50, 50])) return 'rows-2';
  }
  if (
    layout.direction === 'horizontal' &&
    layout.children.length === 3 &&
    c0.type === 'pane' &&
    c1.type === 'pane' &&
    c2.type === 'pane' &&
    approxSizes(layout.sizes, [33.33, 33.33, 33.34])
  ) {
    return 'cols-3';
  }
  if (
    layout.direction === 'horizontal' &&
    layout.children.length === 2 &&
    c0.type === 'pane' &&
    c1.type === 'split' &&
    c1.direction === 'vertical' &&
    c1.children.length === 2 &&
    c1.children.every(c => c.type === 'pane') &&
    approxSizes(layout.sizes, [38, 62]) &&
    approxSizes(c1.sizes, [50, 50])
  ) {
    return 'left-1-right-2';
  }
  if (
    layout.direction === 'vertical' &&
    layout.children.length === 2 &&
    c0.type === 'pane' &&
    c1.type === 'split' &&
    c1.direction === 'horizontal' &&
    c1.children.length === 2 &&
    c1.children.every(c => c.type === 'pane') &&
    approxSizes(layout.sizes, [38, 62]) &&
    approxSizes(c1.sizes, [50, 50])
  ) {
    return 'top-1-bottom-2';
  }
  if (
    layout.direction === 'vertical' &&
    layout.children.length === 2 &&
    c0.type === 'split' &&
    c1.type === 'split' &&
    c0.direction === 'horizontal' &&
    c1.direction === 'horizontal' &&
    c0.children.length === 2 &&
    c1.children.length === 2 &&
    c0.children.every(c => c.type === 'pane') &&
    c1.children.every(c => c.type === 'pane') &&
    approxSizes(layout.sizes, [50, 50]) &&
    approxSizes(c0.sizes, [50, 50]) &&
    approxSizes(c1.sizes, [50, 50])
  ) {
    return 'grid-2x2';
  }
  return 'custom';
}

export function resolveRegionId(bookmark: Bookmark, panes: PaneNode[]): string {
  const fallback = panes[0]?.id || DEFAULT_REGION_ID;
  if (!bookmark.regionId) return fallback;
  return panes.some(p => p.id === bookmark.regionId) ? bookmark.regionId : fallback;
}

export function groupBookmarksByRegion(bookmarks: Bookmark[], panes: PaneNode[]): Map<string, Bookmark[]> {
  const map = new Map<string, Bookmark[]>();
  for (const pane of panes) map.set(pane.id, []);
  const fallback = panes[0]?.id;
  if (!fallback) return map;
  for (const bookmark of bookmarks) {
    const id = bookmark.regionId && map.has(bookmark.regionId) ? bookmark.regionId : fallback;
    map.get(id)!.push(bookmark);
  }
  return map;
}

export function moveBookmarkInRegions(
  bookmarks: Bookmark[],
  activeId: string,
  targetRegionId: string,
  overBookmarkId: string | null,
  panes: PaneNode[],
  insertAfter = false,
): Bookmark[] {
  if (!panes.some(p => p.id === targetRegionId)) return bookmarks;
  const groups = groupBookmarksByRegion(bookmarks, panes);
  let moving: Bookmark | undefined;
  let sourceRegionId = '';
  for (const [regionId, list] of groups) {
    const idx = list.findIndex(b => b.id === activeId);
    if (idx >= 0) {
      moving = list[idx];
      sourceRegionId = regionId;
      break;
    }
  }
  if (!moving) return bookmarks;
  const srcList = groups.get(sourceRegionId)!;
  const dstList = groups.get(targetRegionId)!;
  const updatedItem: Bookmark = moving.regionId === targetRegionId ? moving : { ...moving, regionId: targetRegionId };

  if (sourceRegionId === targetRegionId) {
    const fromIdx = srcList.findIndex(b => b.id === activeId);
    const toIdx = overBookmarkId ? srcList.findIndex(b => b.id === overBookmarkId) : srcList.length - 1;
    if (toIdx < 0 || fromIdx === toIdx) return bookmarks;
    const nextList = [...srcList];
    nextList.splice(fromIdx, 1);
    nextList.splice(toIdx, 0, updatedItem);
    groups.set(sourceRegionId, nextList);
  } else {
    const nextSrc = srcList.filter(b => b.id !== activeId);
    const nextDst = [...dstList];
    if (overBookmarkId) {
      const overIdx = nextDst.findIndex(b => b.id === overBookmarkId);
      if (overIdx >= 0) nextDst.splice(overIdx + (insertAfter ? 1 : 0), 0, updatedItem);
      else nextDst.push(updatedItem);
    } else {
      nextDst.push(updatedItem);
    }
    groups.set(sourceRegionId, nextSrc);
    groups.set(targetRegionId, nextDst);
  }

  return panes.flatMap(pane => groups.get(pane.id) || []);
}

export function upsertBookmarkInRegion(
  bookmarks: Bookmark[],
  bookmark: Bookmark,
  targetRegionId: string,
  positionInRegion: number,
  panes: PaneNode[],
): Bookmark[] {
  const safeRegion = panes.some(p => p.id === targetRegionId) ? targetRegionId : panes[0]?.id || DEFAULT_REGION_ID;
  const without = bookmarks.filter(b => b.id !== bookmark.id);
  const groups = groupBookmarksByRegion(without, panes);
  const targetList = [...(groups.get(safeRegion) || [])];
  const clamped = Math.max(0, Math.min(positionInRegion, targetList.length));
  targetList.splice(clamped, 0, { ...bookmark, regionId: safeRegion });
  groups.set(safeRegion, targetList);
  return panes.flatMap(pane => groups.get(pane.id) || []);
}

export function materializeBookmarksForLayout(
  bookmarks: Bookmark[],
  layout: LayoutNode,
  regionOverrides?: Map<string, string>,
): { bookmarks: Bookmark[]; movedCount: number } {
  const panes = collectPanes(layout);
  const validIds = new Set(panes.map(p => p.id));
  const fallback = panes[0]?.id || DEFAULT_REGION_ID;
  let movedCount = 0;
  const groups = new Map<string, Bookmark[]>();
  for (const pane of panes) groups.set(pane.id, []);
  for (const bookmark of bookmarks) {
    const preferred = regionOverrides?.get(bookmark.id) ?? bookmark.regionId ?? fallback;
    const assigned = validIds.has(preferred) ? preferred : fallback;
    if (assigned !== (bookmark.regionId || fallback) && !validIds.has(bookmark.regionId || fallback)) {
      movedCount++;
    }
    groups.get(assigned)!.push({ ...bookmark, regionId: assigned });
  }
  return { bookmarks: panes.flatMap(p => groups.get(p.id) || []), movedCount };
}

export class APIError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

type ApiClientConfig = {
  getBaseUrl: () => string;
  getToken: () => string;
};

let apiClientConfig: ApiClientConfig = {
  getBaseUrl: () => '',
  getToken: () => '',
};

export function configureApiClient(config: ApiClientConfig): void {
  apiClientConfig = config;
}

export function resolveApiMediaUrl(path: string): string {
  return `${apiClientConfig.getBaseUrl()}${path}`;
}

export async function fetchAuthMediaBlob(path: string, signal?: AbortSignal): Promise<Blob> {
  const base = apiClientConfig.getBaseUrl();
  const token = apiClientConfig.getToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { headers, signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error('图片加载失败，请检查网络连接');
  }
  if (!response.ok) {
    throw new APIError('无法加载背景图片', response.status);
  }
  return response.blob();
}

export async function uploadBackgroundFiles(files: File[]): Promise<BackgroundUploadResult> {
  const base = apiClientConfig.getBaseUrl();
  const token = apiClientConfig.getToken();
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let response: Response;
  try {
    response = await fetch(`${base}/api/backgrounds`, {
      method: 'POST',
      headers,
      body: form,
    });
  } catch {
    throw new Error(
      base
        ? `无法连接到服务器（${base}），请检查地址、网络或服务端 ALLOWED_EXTENSION_ORIGINS 配置`
        : '网络连接失败，请稍后重试',
    );
  }
  const data = await response.json().catch(() => ({ error: '服务器响应无效，请稍后重试' }));
  if (!response.ok) throw new APIError(data.error || '上传失败', response.status);
  return data as BackgroundUploadResult;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const base = apiClientConfig.getBaseUrl();
  const token = apiClientConfig.getToken();
  const headers: Record<string, string> = {};
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let response: Response;
  try {
    response = await fetch(`${base}/api${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(
      base
        ? `无法连接到服务器（${base}），请检查地址、网络或服务端 ALLOWED_EXTENSION_ORIGINS 配置`
        : '网络连接失败，请稍后重试',
    );
  }
  const data = await response.json().catch(() => ({ error: '服务器响应无效，请稍后重试' }));
  if (!response.ok) throw new APIError(data.error || '请求失败', response.status);
  return data as T;
}
