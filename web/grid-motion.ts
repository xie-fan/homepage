import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const ANCHOR_X = 0.5;
const ANCHOR_Y = 0.42;
const EXIT_SCALE = 0.32;
const ENTER_SCALE = 0.42;
const EXIT_DURATION = 300;
const MOVE_DURATION = 380;
const ENTER_DURATION = 340;
const ENTER_DELAY = 35;
const EXIT_EASING = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
const MOVE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const ENTER_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const VIEWPORT_MARGIN = 120;

export type FilterMotionRegistry = {
  register: (id: string, capture: () => void) => () => void;
  snapshotAll: () => void;
};

type CapturedTile = {
  anchorX: number;
  anchorY: number;
  w: number;
  h: number;
  scale: number;
  opacity: number;
  visible: boolean;
  clone: HTMLElement | null;
};

type ActiveGhost = {
  el: HTMLElement;
  anim: Animation;
  w: number;
  h: number;
};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

function supportsAnimate(el: HTMLElement): boolean {
  return typeof el.animate === 'function';
}

function readVisualMetrics(el: HTMLElement, w: number, h: number) {
  const rect = el.getBoundingClientRect();
  const rawScale = w > 0 ? rect.width / w : 1;
  const scale = Number.isFinite(rawScale) ? Math.max(0.05, Math.min(2, rawScale)) : 1;
  const rawOpacity = parseFloat(getComputedStyle(el).opacity);
  const opacity = Number.isFinite(rawOpacity) ? Math.max(0, Math.min(1, rawOpacity)) : 1;
  const anchorX = rect.left + rect.width * ANCHOR_X;
  const anchorY = rect.top + rect.height * ANCHOR_Y;
  return { rect, anchorX, anchorY, scale, opacity };
}

function createGhostClone(el: HTMLElement, w: number, h: number): HTMLElement {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.className = 'bookmark-ghost';
  clone.removeAttribute('data-bookmark-id');
  clone.removeAttribute('style');
  clone.setAttribute('aria-hidden', 'true');

  // Copy resolved pixel metrics so the ghost stays pixel-identical outside .bookmark-grid
  // (including has-rows container-query scaling and responsive breakpoints).
  const srcIcon = el.querySelector<HTMLElement>('.site-icon');
  if (srcIcon) {
    clone.style.setProperty('--icon-size', getComputedStyle(srcIcon).width);
  }
  const srcLink = el.querySelector<HTMLElement>('.bookmark-link');
  const dstLink = clone.querySelector<HTMLElement>('.bookmark-link');
  if (srcLink && dstLink) {
    const linkStyle = getComputedStyle(srcLink);
    clone.style.setProperty('--tile-pad-top', linkStyle.paddingTop);
    dstLink.style.padding = linkStyle.padding;
    dstLink.style.gap = linkStyle.gap;
  }
  const srcDelete = el.querySelector<HTMLElement>('.bookmark-delete');
  if (srcDelete) {
    clone.style.setProperty('--delete-size', getComputedStyle(srcDelete).width);
  }

  for (const node of clone.querySelectorAll<HTMLElement>('a, button')) {
    node.setAttribute('tabindex', '-1');
    node.removeAttribute('href');
  }
  for (const img of clone.querySelectorAll('img')) {
    img.removeAttribute('loading');
  }

  clone.style.width = `${w}px`;
  clone.style.height = `${h}px`;
  clone.style.transformOrigin = `${ANCHOR_X * 100}% ${ANCHOR_Y * 100}%`;
  return clone;
}

export function createFilterMotionRegistry(): FilterMotionRegistry {
  const listeners = new Map<string, () => void>();
  return {
    register(id: string, capture: () => void) {
      listeners.set(id, capture);
      return () => {
        if (listeners.get(id) === capture) listeners.delete(id);
      };
    },
    snapshotAll() {
      if (prefersReducedMotion()) return;
      for (const capture of listeners.values()) {
        capture();
      }
    },
  };
}

export function useBookmarkGridMotion({
  id,
  registry,
  animSeq,
  disabled,
  scrollRef,
  gridRef,
  exitLayerRef,
}: {
  id: string;
  registry: FilterMotionRegistry;
  animSeq: number;
  disabled: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  gridRef: RefObject<HTMLDivElement | null>;
  exitLayerRef: RefObject<HTMLDivElement | null>;
}) {
  const pendingSnapshotRef = useRef<Map<string, CapturedTile> | null>(null);
  const activeTileAnimsRef = useRef<Map<string, Animation>>(new Map());
  const activeGhostsRef = useRef<Map<string, ActiveGhost>>(new Map());
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const clearAll = () => {
    pendingSnapshotRef.current = null;
    for (const anim of activeTileAnimsRef.current.values()) {
      anim.cancel();
    }
    activeTileAnimsRef.current.clear();
    for (const ghost of activeGhostsRef.current.values()) {
      ghost.anim.cancel();
      ghost.el.remove();
    }
    activeGhostsRef.current.clear();
  };

  useEffect(() => {
    const capture = () => {
      if (disabledRef.current || prefersReducedMotion()) {
        pendingSnapshotRef.current = null;
        return;
      }
      const gridEl = gridRef.current;
      const scrollEl = scrollRef.current;
      if (!gridEl || !scrollEl) {
        pendingSnapshotRef.current = null;
        return;
      }
      const scrollRect = scrollEl.getBoundingClientRect();
      const minTop = scrollRect.top - VIEWPORT_MARGIN;
      const maxBottom = scrollRect.bottom + VIEWPORT_MARGIN;
      const snapshot = new Map<string, CapturedTile>();

      for (const el of gridEl.querySelectorAll<HTMLElement>('[data-bookmark-id]')) {
        const bookmarkId = el.dataset.bookmarkId;
        if (!bookmarkId) continue;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w <= 0 || h <= 0) continue;
        const { rect, anchorX, anchorY, scale, opacity } = readVisualMetrics(el, w, h);
        const visible = rect.bottom >= minTop && rect.top <= maxBottom;
        snapshot.set(bookmarkId, {
          anchorX,
          anchorY,
          w,
          h,
          scale,
          opacity,
          visible,
          clone: visible && opacity > 0.02 ? createGhostClone(el, w, h) : null,
        });
      }
      pendingSnapshotRef.current = snapshot;
    };

    const unregister = registry.register(id, capture);
    return () => {
      unregister();
      clearAll();
    };
  }, [id, registry, scrollRef, gridRef]);

  useEffect(() => {
    if (disabled) clearAll();
  }, [disabled]);

  useLayoutEffect(() => {
    const snapshot = pendingSnapshotRef.current;
    pendingSnapshotRef.current = null;
    if (!snapshot) return;
    if (disabledRef.current || prefersReducedMotion()) {
      clearAll();
      return;
    }

    const gridEl = gridRef.current;
    const scrollEl = scrollRef.current;
    const exitLayerEl = exitLayerRef.current;
    if (!gridEl || !scrollEl || !exitLayerEl) return;

    const scrollRect = scrollEl.getBoundingClientRect();
    const layerRect = exitLayerEl.getBoundingClientRect();
    const minTop = scrollRect.top - VIEWPORT_MARGIN;
    const maxBottom = scrollRect.bottom + VIEWPORT_MARGIN;

    // 1. Collect new live tiles and cancel in-flight WAAPI animations before measuring target layout.
    const newTiles = new Map<string, HTMLElement>();
    for (const el of gridEl.querySelectorAll<HTMLElement>('[data-bookmark-id]')) {
      const bookmarkId = el.dataset.bookmarkId;
      if (!bookmarkId) continue;
      newTiles.set(bookmarkId, el);
      const prevAnim = activeTileAnimsRef.current.get(bookmarkId);
      if (prevAnim) {
        prevAnim.cancel();
        activeTileAnimsRef.current.delete(bookmarkId);
      }
    }
    for (const [bookmarkId, anim] of activeTileAnimsRef.current) {
      if (!newTiles.has(bookmarkId)) {
        anim.cancel();
        activeTileAnimsRef.current.delete(bookmarkId);
      }
    }

    // 2. Batch-measure clean target geometry for all new live tiles.
    const targetRects = new Map<string, { rect: DOMRect; anchorX: number; anchorY: number; visible: boolean }>();
    for (const [bookmarkId, el] of newTiles) {
      const rect = el.getBoundingClientRect();
      targetRects.set(bookmarkId, {
        rect,
        anchorX: rect.left + rect.width * ANCHOR_X,
        anchorY: rect.top + rect.height * ANCHOR_Y,
        visible: rect.bottom >= minTop && rect.top <= maxBottom,
      });
    }

    // 3. Plan FLIP moves for persisting tiles (and soft off-screen glide-out ghosts for very distant targets).
    let anyMoving = false;
    const movePlans: Array<{
      id: string;
      el: HTMLElement;
      dx: number;
      dy: number;
      fromScale: number;
      fromOpacity: number;
    }> = [];
    const farOffscreenGlides: Array<{ id: string; prev: CapturedTile; directionY: number }> = [];

    for (const [bookmarkId, el] of newTiles) {
      const prev = snapshot.get(bookmarkId);
      const target = targetRects.get(bookmarkId);
      if (!prev || !target) continue;
      if (!prev.visible && !target.visible) continue;

      let dx = prev.anchorX - target.anchorX;
      let dy = prev.anchorY - target.anchorY;
      let fromScale = prev.scale;
      let fromOpacity = prev.opacity;

      if (!prev.visible && target.visible) {
        const maxTravel = Math.max(scrollRect.height * 0.45, 140);
        if (Math.abs(dy) > maxTravel) {
          dy = Math.sign(dy) * maxTravel;
          fromScale = Math.min(fromScale, 0.78);
          fromOpacity = 0;
        }
      } else if (prev.visible && !target.visible) {
        const maxTravel = Math.max(scrollRect.height + 240, 680);
        if (Math.abs(dy) > maxTravel) {
          if (prev.clone) {
            farOffscreenGlides.push({ id: bookmarkId, prev, directionY: Math.sign(-dy) || 1 });
          }
          continue;
        }
      }

      const moved = Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5;
      const changedVisual = Math.abs(fromScale - 1) > 0.01 || Math.abs(fromOpacity - 1) > 0.01;
      if (moved || changedVisual) {
        if (moved && target.visible) anyMoving = true;
        movePlans.push({ id: bookmarkId, el, dx, dy, fromScale, fromOpacity });
      }
    }

    const spawnGhost = (
      bookmarkId: string,
      prev: CapturedTile,
      keyframes: Keyframe[],
      duration: number,
      easing: string,
    ) => {
      if (!prev.clone) return;
      const existingGhost = activeGhostsRef.current.get(bookmarkId);
      if (existingGhost) {
        existingGhost.anim.cancel();
        existingGhost.el.remove();
        activeGhostsRef.current.delete(bookmarkId);
      }

      const ghostEl = prev.clone;
      const left = prev.anchorX - prev.w * ANCHOR_X - layerRect.left;
      const top = prev.anchorY - prev.h * ANCHOR_Y - layerRect.top;
      ghostEl.style.left = `${left}px`;
      ghostEl.style.top = `${top}px`;
      exitLayerEl.appendChild(ghostEl);

      if (!supportsAnimate(ghostEl)) {
        ghostEl.remove();
        return;
      }

      const anim = ghostEl.animate(keyframes, { duration, easing, fill: 'forwards' });
      const entry: ActiveGhost = { el: ghostEl, anim, w: prev.w, h: prev.h };
      activeGhostsRef.current.set(bookmarkId, entry);
      const cleanup = () => {
        if (activeGhostsRef.current.get(bookmarkId) === entry) {
          activeGhostsRef.current.delete(bookmarkId);
        }
        ghostEl.remove();
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
    };

    // 4. Shrink & dissolve non-matching tiles in place behind live tiles.
    for (const [bookmarkId, prev] of snapshot) {
      if (newTiles.has(bookmarkId)) continue;
      if (!prev.visible || !prev.clone) continue;
      spawnGhost(
        bookmarkId,
        prev,
        [
          { transform: `scale(${prev.scale})`, opacity: prev.opacity, offset: 0 },
          {
            transform: `scale(${Math.min(prev.scale, 0.68)})`,
            opacity: prev.opacity * 0.55,
            offset: 0.45,
          },
          { transform: `scale(${EXIT_SCALE})`, opacity: 0, offset: 1 },
        ],
        EXIT_DURATION,
        EXIT_EASING,
      );
    }

    for (const item of farOffscreenGlides) {
      spawnGhost(
        item.id,
        item.prev,
        [
          { transform: `translate3d(0, 0, 0) scale(${item.prev.scale})`, opacity: item.prev.opacity },
          { transform: `translate3d(0, ${item.directionY * 160}px, 0) scale(0.82)`, opacity: 0 },
        ],
        EXIT_DURATION,
        MOVE_EASING,
      );
    }

    const trackTileAnim = (bookmarkId: string, anim: Animation) => {
      activeTileAnimsRef.current.set(bookmarkId, anim);
      const cleanup = () => {
        if (activeTileAnimsRef.current.get(bookmarkId) === anim) {
          activeTileAnimsRef.current.delete(bookmarkId);
        }
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
    };

    // 5. Smoothly glide remaining tiles forward (or back to their home slots on clear).
    for (const plan of movePlans) {
      if (!supportsAnimate(plan.el)) continue;
      plan.el.style.transformOrigin = `${ANCHOR_X * 100}% ${ANCHOR_Y * 100}%`;
      const anim = plan.el.animate(
        [
          {
            transform: `translate3d(${plan.dx}px, ${plan.dy}px, 0) scale(${plan.fromScale})`,
            opacity: plan.fromOpacity,
          },
          {
            transform: 'translate3d(0, 0, 0) scale(1)',
            opacity: 1,
          },
        ],
        { duration: MOVE_DURATION, easing: MOVE_EASING },
      );
      trackTileAnim(plan.id, anim);
    }

    // 6. Smoothly grow back newly matching / returning tiles (seamlessly rescuing in-flight ghosts).
    for (const [bookmarkId, el] of newTiles) {
      if (snapshot.has(bookmarkId)) continue;
      const target = targetRects.get(bookmarkId);
      if (!target) continue;

      const liveGhost = activeGhostsRef.current.get(bookmarkId);
      if (liveGhost) {
        const gMetrics = readVisualMetrics(liveGhost.el, liveGhost.w, liveGhost.h);
        activeGhostsRef.current.delete(bookmarkId);
        liveGhost.anim.cancel();
        liveGhost.el.remove();

        if (!target.visible || !supportsAnimate(el)) continue;
        const dx = gMetrics.anchorX - target.anchorX;
        const dy = gMetrics.anchorY - target.anchorY;
        el.style.transformOrigin = `${ANCHOR_X * 100}% ${ANCHOR_Y * 100}%`;
        const anim = el.animate(
          [
            {
              transform: `translate3d(${dx}px, ${dy}px, 0) scale(${gMetrics.scale})`,
              opacity: gMetrics.opacity,
            },
            {
              transform: 'translate3d(0, 0, 0) scale(1)',
              opacity: 1,
            },
          ],
          { duration: ENTER_DURATION, easing: ENTER_EASING },
        );
        trackTileAnim(bookmarkId, anim);
        continue;
      }

      if (!target.visible || !supportsAnimate(el)) continue;
      el.style.transformOrigin = `${ANCHOR_X * 100}% ${ANCHOR_Y * 100}%`;
      const anim = el.animate(
        [
          { transform: `scale(${ENTER_SCALE})`, opacity: 0 },
          { transform: 'scale(1)', opacity: 1 },
        ],
        {
          duration: ENTER_DURATION,
          delay: anyMoving ? ENTER_DELAY : 0,
          easing: ENTER_EASING,
          fill: 'backwards',
        },
      );
      trackTileAnim(bookmarkId, anim);
    }
  }, [animSeq, gridRef, scrollRef, exitLayerRef]);
}
