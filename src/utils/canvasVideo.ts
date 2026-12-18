export function createCanvasVideo(url: string, repaint: () => void, onError: () => void) {
  const video = document.createElement('video')
  const buffer = document.createElement('canvas')
  const context = buffer.getContext('2d')
  let hasFrame = false
  let failed = false
  video.crossOrigin = 'anonymous'
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.onloadeddata = video.onseeked = repaint
  video.onerror = fail
  video.src = url

  function fail() {
    if (!failed) onError()
    failed = true
  }

  function frameAt(seconds: number, playing: boolean) {
    const limit = Number.isFinite(video.duration) ? video.duration : Infinity
    const target = Math.max(0, Math.min(seconds, limit))
    const tolerance = playing && !video.paused ? 0.2 : 0.01
    if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - target) > tolerance) {
      video.currentTime = target
    }
    if (playing && video.paused && !video.ended && !failed) {
      video.play().catch(error => {
        if (error.name !== 'AbortError') fail()
      })
    }
    if (context && !video.seeking && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      if (buffer.width !== video.videoWidth || buffer.height !== video.videoHeight) {
        buffer.width = video.videoWidth
        buffer.height = video.videoHeight
      }
      context.drawImage(video, 0, 0)
      hasFrame = true
    }
    return hasFrame ? buffer : undefined
  }

  async function seekAndWait(seconds: number): Promise<HTMLCanvasElement | undefined> {
    if (failed) return undefined
    if (video.readyState < 2) {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          video.removeEventListener('loadeddata', finish)
          video.removeEventListener('error', finish)
          resolve()
        }
        const timer = setTimeout(finish, 5000)
        video.addEventListener('loadeddata', finish, { once: true })
        video.addEventListener('error', finish, { once: true })
      })
    }
    if (failed || video.readyState < 2) return hasFrame ? buffer : undefined
    const limit = Number.isFinite(video.duration) ? video.duration : Infinity
    const target = Math.max(0, Math.min(seconds, limit))
    if (Math.abs(video.currentTime - target) > 0.008) {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          video.removeEventListener('seeked', finish)
          video.removeEventListener('error', finish)
          resolve()
        }
        const timer = setTimeout(finish, 1500)
        video.addEventListener('seeked', finish, { once: true })
        video.addEventListener('error', finish, { once: true })
        video.currentTime = target
      })
    }
    if (context && video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      if (buffer.width !== video.videoWidth || buffer.height !== video.videoHeight) {
        buffer.width = video.videoWidth
        buffer.height = video.videoHeight
      }
      context.drawImage(video, 0, 0)
      hasFrame = true
    }
    return hasFrame ? buffer : undefined
  }

  function pause() {
    video.pause()
  }

  function dispose() {
    video.onloadeddata = video.onseeked = video.onerror = null
    pause()
    video.removeAttribute('src')
    video.load()
  }

  return { url, frameAt, seekAndWait, pause, dispose }
}
