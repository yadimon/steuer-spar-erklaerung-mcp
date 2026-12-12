/** A modeless tips window can have a plain Qt frame after reopening a case.
 * Do not generalize this exception to other titles or main-window classes. */
export function isNativeTipsWindow(w: { title: string; cls: string; w: number; h: number; hung: boolean; minimiert: boolean }): boolean {
  return w.title === "Steuer-Spar-Tipps" && (/^Qt\d+QWindowIcon$/u.test(w.cls)
    || (w.cls === "Qt692QWindow" && !w.hung && !w.minimiert && w.w > 0 && w.h > 0 && w.w <= 850 && w.h <= 650));
}
