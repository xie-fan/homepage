import { useEffect, useState } from 'react';
import { fetchAuthMediaBlob, resolveApiMediaUrl } from './logic';
import { IS_EXTENSION } from './runtime';

// In normal web mode, session cookies authenticate <img> directly with native browser caching.
// In extension iframe mode (Bearer token auth), fetch via Authorization header and expose a blob URL.
export function useAuthMediaSrc(path?: string | null): { src: string; error: boolean } {
  const [blobState, setBlobState] = useState<{ path: string; url: string; error: boolean }>({
    path: '',
    url: '',
    error: false,
  });

  useEffect(() => {
    if (!IS_EXTENSION || !path) {
      return;
    }
    const controller = new AbortController();
    let createdUrl = '';
    setBlobState({ path, url: '', error: false });
    void fetchAuthMediaBlob(path, controller.signal)
      .then(blob => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobState({ path, url: createdUrl, error: false });
      })
      .catch(err => {
        if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return;
        setBlobState({ path, url: '', error: true });
      });
    return () => {
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [path]);

  if (!path) return { src: '', error: false };
  if (!IS_EXTENSION) return { src: resolveApiMediaUrl(path), error: false };
  if (blobState.path !== path) return { src: '', error: false };
  return { src: blobState.url, error: blobState.error };
}
