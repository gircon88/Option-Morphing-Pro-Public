import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * useState that survives switching tabs, closing the window and restarting:
 * the value is kept in localStorage under `om_ui_<key>`. A stored object is
 * merged over `initial`, so a setting added later gets its default.
 */
export function usePersistentState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const storageKey = `om_ui_${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw === null) return initial;
      const parsed = JSON.parse(raw);
      if (initial && typeof initial === 'object' && !Array.isArray(initial) && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...initial, ...parsed };
      }
      return typeof parsed === typeof initial || initial === null ? parsed : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* storage full or off */ }
  }, [storageKey, value]);
  return [value, setValue];
}
