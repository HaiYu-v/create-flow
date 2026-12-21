/**
 * Locks SortableJS's fallback clone movement strictly to a single axis ('x' or 'y')
 * by clamping the `matrix(...)` / `matrix3d(...)` / `translate3d(...)` transform
 * SortableJS writes during mousemove.
 */
function clampTransformAxis(raw: string, axis: 'x' | 'y'): string | null {
  const matrixMatch = raw.match(
    /^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^)]+)\s*\)$/,
  )
  if (matrixMatch) {
    const [, a, b, c, d, tx, ty] = matrixMatch
    if (axis === 'y') {
      return Number(tx.trim()) === 0 ? null : `matrix(${a}, ${b}, ${c}, ${d}, 0, ${ty})`
    }
    return Number(ty.trim()) === 0 ? null : `matrix(${a}, ${b}, ${c}, ${d}, ${tx}, 0)`
  }

  const matrix3dMatch = raw.match(/^matrix3d\(([^)]+)\)$/)
  if (matrix3dMatch) {
    const values = matrix3dMatch[1].split(',').map((v) => v.trim())
    if (values.length === 16) {
      const index = axis === 'y' ? 12 : 13
      if (Number(values[index]) === 0) return null
      values[index] = '0'
      return `matrix3d(${values.join(', ')})`
    }
  }

  const translateMatch = raw.match(
    /^translate3d\(\s*([^,]+),\s*([^,]+),\s*([^)]+)\s*\)$/,
  )
  if (translateMatch) {
    const [, dx, dy, dz] = translateMatch
    if (axis === 'y') {
      return parseFloat(dx) === 0 ? null : `translate3d(0px, ${dy}, ${dz})`
    }
    return parseFloat(dy) === 0 ? null : `translate3d(${dx}, 0px, ${dz})`
  }

  return null
}

export function lockSortableFallbackAxis(axis: 'x' | 'y'): () => void {
  let observer: MutationObserver | null = null
  let rafId: number | null = null
  let rewriting = false

  const clamp = (el: HTMLElement) => {
    if (rewriting) return
    const raw = el.style.transform.trim()
    if (!raw) return
    const next = clampTransformAxis(raw, axis)
    if (!next || next === raw) return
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
