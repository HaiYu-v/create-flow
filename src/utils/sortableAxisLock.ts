/**
 * Locks SortableJS's fallback clone movement strictly to a single axis ('x' or 'y')
 * by clamping the `translate3d(dx, dy, 0)` transform SortableJS writes during mousemove.
 */
export function lockSortableFallbackAxis(axis: 'x' | 'y'): () => void {
  let observer: MutationObserver | null = null
  let rafId: number | null = null
  let rewriting = false

  const clamp = (el: HTMLElement) => {
    if (rewriting) return
    const raw = el.style.transform
    if (!raw) return
    const match = raw.match(/translate3d\(\s*([^,]+),\s*([^,]+),\s*([^)]+)\)/)
    if (!match) return
    const [, dx, dy, dz] = match
    const next =
      axis === 'y'
        ? `translate3d(0px, ${dy}, ${dz})`
        : `translate3d(${dx}, 0px, ${dz})`
    if (next === raw) return
    rewriting = true
    el.style.transform = next
    rewriting = false
  }

  const attach = () => {
    const el = document.querySelector<HTMLElement>('.sortable-fallback')
    if (!el) {
      rafId = requestAnimationFrame(attach)
      return
    }
    clamp(el)
    observer = new MutationObserver(() => clamp(el))
    observer.observe(el, { attributes: true, attributeFilter: ['style'] })
  }

  attach()

  return () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    observer?.disconnect()
    observer = null
  }
}
