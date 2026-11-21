import { shallowRef } from 'vue'

const MAX_THUMB_WIDTH = 480
const cache = new Map<string, string>()
const pending = new Set<string>()

/** Bumped whenever any thumbnail finishes generating so Vue components reactively swap in the blob URL. */
export const thumbVersion = shallowRef(0)

function cacheKey(src: string): string {
  if (src.length <= 160) return src
  return `${src.length}:${src.slice(0, 64)}:${src.slice(-64)}`
}

async function generateThumb(src: string, key: string) {
  try {
    const resp = await fetch(src)
    const blob = await resp.blob()
    const bitmap = await createImageBitmap(blob)
    const scale = bitmap.width > MAX_THUMB_WIDTH ? MAX_THUMB_WIDTH / bitmap.width : 1
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close()
      return
    }
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.82),
    )
    if (!outBlob) return
    const url = URL.createObjectURL(outBlob)
    cache.set(key, url)
    thumbVersion.value += 1
  } catch {
    /* keep original src on failure */
  } finally {
    pending.delete(key)
  }
}

/**
 * Returns a lightweight cached `blob:` thumbnail URL for large `data:image/...` strings
 * so scrolling virtualized lists doesn't re-decode multi-megabyte base64 PNGs.
 * Falls back to `src` immediately until the async thumbnail is ready.
 */
export function getThumbnailUrl(src: string | undefined): string {
  if (!src) return ''
  // Only downscale large data URLs (> 40 KB); small images or HTTP URLs are already lightweight.
  if (!src.startsWith('data:image/') || src.length < 40_000) return src

  // Touch reactive version so callers re-evaluate once thumbnail finishes.
  void thumbVersion.value

  const key = cacheKey(src)
  const hit = cache.get(key)
  if (hit) return hit

  if (!pending.has(key)) {
    pending.add(key)
    void generateThumb(src, key)
  }
  return src
}
