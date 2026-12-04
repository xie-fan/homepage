export type Bookmark = { id: string; url: string; title: string; icon: string; tags: string[] };
export type Grid = { columns: number; rows: number };
export type Settings = { desktop: Grid; mobile: Grid };
export type Library = { version: number; bookmarks: Bookmark[]; settings: Settings };
export type User = { id: number; username: string; admin: boolean };
export type SessionBootstrap = User & { library: Library };
export type SaveResult = { ok: boolean; error?: string };

const utf8Encoder = new TextEncoder();
export function utf8Length(value: string): number {
  return utf8Encoder.encode(value).length;
}

export function normalizeURL(input: string): string {
  let raw = input.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(raw)) raw = `https://${raw}`;
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error('请输入不含账号密码的 HTTP/HTTPS 网址');
  // Keep path, query and fragment exactly as entered; do not merge distinct bookmarks.
  return raw;
}
export function searchBookmarks(bookmarks: Bookmark[], query: string, selected: string[]): Bookmark[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return bookmarks.map((bookmark, index) => {
    if (selected.length && !bookmark.tags.some(tag => selected.includes(tag))) return { bookmark, index, score: -1 };
    let host = ''; try { host = new URL(bookmark.url).hostname; } catch { /* server rejects malformed URLs */ }
    const fields = [[bookmark.title], bookmark.tags, [host], [bookmark.url]].map(group => group.map(value => value.toLocaleLowerCase()));
    let score = 0;
    for (const term of terms) {
      let best = 0;
      fields.forEach((group, i) => group.forEach(field => {
        if (field.includes(term)) best = Math.max(best, (4 - i) * 100 + (field === term ? 30 : field.startsWith(term) ? 20 : 10));
      }));
      if (!best) return { bookmark, index, score: -1 };
      score += best;
    }
    return { bookmark, index, score };
  }).filter(item => item.score >= 0).sort((a,b) => b.score - a.score || a.index - b.index).map(item => item.bookmark);
}
export function moveBookmark(bookmarks: Bookmark[], id: string, targetIndex: number): Bookmark[] {
  const index = bookmarks.findIndex(bookmark => bookmark.id === id);
  if (index < 0) return bookmarks;
  const next = [...bookmarks];
  const [item] = next.splice(index, 1);
  next.splice(Math.max(0, Math.min(targetIndex, next.length)), 0, item);
  return next;
}
export function pageSlice<T>(items: T[], page: number, grid: Grid): T[] {
  const size = grid.columns * grid.rows;
  return items.slice(page * size, (page + 1) * size);
}
export class APIError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({ error: '服务器响应无效，请稍后重试' }));
  if (!response.ok) throw new APIError(data.error || '请求失败', response.status);
  return data as T;
}
