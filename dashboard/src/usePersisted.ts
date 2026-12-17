import { useCallback, useState } from 'react';

/** useState that remembers its value in localStorage (per browser), so filters survive tab switches and reloads. */
export function usePersisted<T>(key: string, initial: T) {
  const full = 'sts-dashboard:' + key;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(full);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = useCallback((v: T) => {
    setValue(v);
    try { localStorage.setItem(full, JSON.stringify(v)); } catch { /* storage unavailable: still works for this session */ }
  }, [full]);
  return [value, set] as const;
}
