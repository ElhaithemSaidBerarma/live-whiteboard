/** Safe localStorage helpers: never throw, tolerate empty or corrupted data. */
export function loadJSON<T>(key: string, fallback: T, isValid?: (v: unknown) => boolean): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw == null || raw === '') return fallback
    const parsed: unknown = JSON.parse(raw)
    if (parsed == null) return fallback
    if (isValid && !isValid(parsed)) return fallback
    return parsed as T
  } catch {
    return fallback
  }
}

export function saveJSON(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    /* storage unavailable */
  }
}
