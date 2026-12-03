import { useCallback, useEffect, useRef, useState } from 'react';

export function useClipboard(text, timeout = 1600) {
  const [status, setStatus] = useState(null);
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(async () => {
    let next = 'copied';
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      next = 'failed';
    }
    setStatus(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus(null), timeout);
  }, [text, timeout]);

  return { status, copy };
}
