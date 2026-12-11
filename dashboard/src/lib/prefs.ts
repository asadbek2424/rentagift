/** Brauzer sozlamalari (localStorage bo'lmasa yoki xato bersa — jim davom etamiz). */
export function loadPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`ares.${key}`);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
export function savePref(key: string, value: unknown) {
  try {
    localStorage.setItem(`ares.${key}`, JSON.stringify(value));
  } catch {
    /* private rejim yoki to'lgan xotira */
  }
}

export const isMobile = () => {
  try {
    return window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 820;
  } catch {
    return false;
  }
};
