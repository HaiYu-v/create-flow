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

  function pause() {
    video.pause()
  }

  function dispose() {
    video.onloadeddata = video.onseeked = video.onerror = null
    pause()
    video.removeAttribute('src')
    video.load()
  }

  return { url, frameAt, pause, dispose }
}
