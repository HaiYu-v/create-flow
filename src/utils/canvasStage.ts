import { paintScene, finishScene, paintWords } from './huozhe/art'
import type { Clip, active } from './canvasTimeline'

type Context = CanvasRenderingContext2D
type Layers = ReturnType<typeof active>

export interface StageExtraResolvers {
  motionCanvasFor?: (clip: Clip, localTime: number) => HTMLCanvasElement | undefined
  videoFor?: (clip: Clip, localTime: number) => HTMLVideoElement | undefined
}

function shape(ctx: Context, d: string, color: string) {
  ctx.fillStyle = color
  ctx.fill(new Path2D(d))
}
function circle(ctx: Context, x: number, y: number, r: number, color: string) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
}

function drawCoverMedia(
  ctx: Context,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW = 1280,
  targetH = 720,
) {
  if (!srcW || !srcH) return
  const factor = Math.max(targetW / srcW, targetH / srcH)
  const w = srcW * factor
  const h = srcH * factor
  ctx.drawImage(source, -w / 2, -h / 2, w, h)
}

function paintAsset(ctx: Context, clip: Clip, image: HTMLImageElement | undefined, time: number, progress: number) {
  const { color, type } = clip
  if (clip.src) {
    if (image?.naturalWidth) {
      if (type === '图片' || clip.shotType === 'image') {
        const eff = clip.imageEffect ?? 'none'
        ctx.save()
        if (eff === 'zoom-in') {
          const s = 1 + 0.14 * progress
          ctx.scale(s, s)
        } else if (eff === 'zoom-out') {
          const s = 1.14 - 0.14 * progress
          ctx.scale(s, s)
        } else if (eff === 'pan-left') {
          ctx.scale(1.12, 1.12)
          ctx.translate((0.5 - progress) * 120, 0)
        } else if (eff === 'pan-right') {
          ctx.scale(1.12, 1.12)
          ctx.translate((progress - 0.5) * 120, 0)
        }
        drawCoverMedia(ctx, image, image.naturalWidth, image.naturalHeight, 1280, 720)
        ctx.restore()
        return
      }
      const factor = type === '背景' ? Math.max(1280 / image.width, 720 / image.height) : 360 / Math.max(image.width, image.height)
      const w = image.width * factor
      const h = image.height * factor
      ctx.drawImage(image, -w / 2, -h / 2, w, h)
    }
    return
  }
  switch (type) {
    case '背景': {
      const sky = ctx.createLinearGradient(0, -360, 0, 360)
      sky.addColorStop(0, color)
      sky.addColorStop(0.68, '#ffcea2')
      sky.addColorStop(1, '#485874')
      ctx.fillStyle = sky
      ctx.fillRect(-640, -360, 1280, 720)
      circle(ctx, 248, -90, 86, '#fff1c6')
      shape(ctx, 'M-640 24 Q-310 -178 0 57 T640 12 V360 H-640Z', '#5a5c80')
      shape(ctx, 'M-640 176 Q-220 28 120 134 T640 71 V360 H-640Z', '#303754')
      break
    }
    case '建筑':
      ctx.fillStyle = color
      ctx.fillRect(-146, -42, 292, 194)
      shape(ctx, 'M-192 -36 L0 -166 L192 -36Z', '#222940')
      ctx.fillStyle = '#ffdc99'
      for (const x of [-112, 66]) ctx.fillRect(x, 0, 46, 54)
      ctx.fillStyle = '#222940'
      ctx.fillRect(-28, 56, 56, 96)
      break
    case '人物': {
      const step = clip.action === '行走' ? Math.sin(time * 9) * 0.57 : 0
      ctx.lineCap = 'round'
      for (const side of [-1, 1]) {
        for (const arm of [false, true]) {
          ctx.save()
          ctx.translate(side * (arm ? 31 : 15), arm ? -42 : 49)
          ctx.rotate(arm ? -side * (0.27 + step) : side * step)
          ctx.strokeStyle = arm ? color : '#151b2b'
          ctx.lineWidth = arm ? 22 : 27
          ctx.stroke(new Path2D('M0 0V89'))
          ctx.restore()
        }
      }
      shape(ctx, 'M-40 -48Q0 -85 40 -48L52 61H-52Z', color)
      circle(ctx, 0, -103, 47, '#f1b785')
      shape(ctx, 'M-49 -96Q-55 -174 25 -150Q50 -139 50 -96L13 -125Q-6 -108 -49 -96', '#242136')
      for (const x of [-15, 15]) circle(ctx, x, -95, 4, '#242136')
      break
    }
    case '道具':
      shape(ctx, 'M0 -133L32 -42L134 -39L51 23L78 121L0 62L-78 121L-51 23L-134 -39L-32 -42Z', color)
      break
    case '特效':
      for (let i = 0; i < 72; i++) {
        const y = 360 - ((i * 137 + time * 79) % 720)
        circle(ctx, Math.sin(i * 7) * 587 + Math.sin(time + i) * 34, y, 2 + (i % 5), color)
      }
      break
    default:
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = (type === '标题' ? 'bold 86px' : '48px') + ' "Microsoft YaHei",sans-serif'
      ctx.fillStyle = color
      ctx.shadowBlur = 9
      ctx.shadowColor = '#000'
      const lines = clip.text.split('\n')
      lines.forEach((line, i) => ctx.fillText(line, 0, (i - (lines.length - 1) / 2) * (type === '标题' ? 104 : 62), 1180))
  }
}

export function drawStage(
  canvas: HTMLCanvasElement,
  layers: Layers,
  imageFor: (src: string) => HTMLImageElement,
  extra?: StageExtraResolvers,
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width, height } = canvas
  ctx.fillStyle = '#10141e'
  ctx.fillRect(0, 0, width, height)
  ctx.save()
  ctx.translate(width / 2, height / 2)
  ctx.scale(width / 1280, height / 720)
  const scene = layers.find((l) => l.kind === 'animation' && l.clip.type === '故事分镜' && !l.clip.src)
  // Camera layers compose in track order. Screen text remains outside camera transforms.
  for (const kind of ['animation', 'text']) {
    ctx.save()
    if (kind === 'animation') {
      for (const layer of layers.filter((l) => l.kind === 'camera')) transform(layer)
    }
    for (const layer of layers.filter((l) => l.kind === kind)) {
      const { clip, progress } = layer
      ctx.save()
      transform(layer)
      const time = progress * clip.duration
      if (clip.action === '淡入淡出') ctx.globalAlpha = Math.min(1, progress * 6, (1 - progress) * 6)
      if (clip.action === '漂浮') ctx.translate(0, 18 * Math.sin(time * 3))
      if (clip.action === '旋转') ctx.rotate(progress * Math.PI * 2)

      // 统一 Motion Canvas 渲染通道（与分镜-canvas 共用同一套 Stage/Player 离屏缓冲）
      if (
        kind === 'animation' &&
        (clip.shotType === 'canvas' || clip.type === 'MotionCanvas') &&
        clip.code?.trim()
      ) {
        const mcFrame = extra?.motionCanvasFor?.(clip, time)
        if (mcFrame && mcFrame.width > 0 && mcFrame.height > 0) {
          ctx.drawImage(mcFrame, -640, -360, 1280, 720)
        } else {
          ctx.fillStyle = '#161b26'
          ctx.fillRect(-640, -360, 1280, 720)
          ctx.fillStyle = '#94a3b8'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.font = '26px "Microsoft YaHei",sans-serif'
          ctx.fillText(`正在渲染分镜：${clip.text || 'Motion Canvas'}…`, 0, 0)
        }
        ctx.restore()
        continue
      }

      // 视频片段渲染通道
      if (kind === 'animation' && (clip.shotType === 'video' || clip.type === '视频') && clip.src) {
        const video = extra?.videoFor?.(clip, time)
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          drawCoverMedia(ctx, video, video.videoWidth, video.videoHeight, 1280, 720)
        }
        ctx.restore()
        continue
      }

      // Match square drawing units in portrait and landscape.
      const unit = Math.min(width / 1280, height / 720)
      if (clip.type !== '背景' && clip.type !== '图片' && clip.shotType !== 'image') {
        ctx.scale((unit * 1280) / width, (unit * 720) / height)
      }
      if (kind === 'animation' && clip.type === '故事分镜' && clip.scene !== undefined && !clip.src) {
        ctx.scale(2 / 3, 2 / 3)
        ctx.translate(-960, -540)
        paintScene(ctx, clip.scene, progress, time)
      } else if (kind === 'text' && clip.typography) {
        ctx.scale(2 / 3, 2 / 3)
        ctx.translate(-960, -540)
        paintWords(ctx, clip.typography, clip.text, clip.color, progress, clip.duration)
      } else {
        paintAsset(ctx, clip, clip.src ? imageFor(clip.src) : undefined, time, progress)
      }
      ctx.restore()
    }
    ctx.restore()
    if (kind === 'animation' && scene) {
      ctx.save()
      ctx.scale(2 / 3, 2 / 3)
      ctx.translate(-960, -540)
      finishScene(ctx)
      ctx.restore()
    }
  }
  if (scene && [6, 51].includes(scene.clip.scene ?? -1)) {
    const u = Math.min(1, Math.max(0, (scene.progress - 0.883) / 0.115))
    ctx.fillStyle = 'rgba(9,14,21,' + u * u * (3 - 2 * u) + ')'
    ctx.fillRect(-640, -360, 1280, 720)
  }
  ctx.restore()
  function transform({ kind, clip: c, progress: p }: Layers[number]) {
    const eased = c.easing === 'outCubic' ? 1 - (1 - p) ** 3 : c.easing === 'linear' ? p : p * p * (3 - 2 * p)
    const u = (kind === 'camera' ? c.type === '运镜' : ['移动', '行走'].includes(c.action)) ? eased : 0
    const mix = (a: number, b: number) => a + (b - a) * u
    const zoom = mix(c.scale, c.endScale) / 100
    ctx!.translate(mix(c.x, c.endX) * 12.8, mix(c.y, c.endY) * 7.2)
    ctx!.scale(zoom, zoom)
  }
}
