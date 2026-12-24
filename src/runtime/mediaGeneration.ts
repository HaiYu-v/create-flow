import { useNodePromptStore } from '@/stores/useNodePromptStore'
import type { PlanStep } from '@/types/plan'
import { imageInputs, resolveExactImageSize } from '@/utils/imageRequest'
import type { NodeResult } from './nodeJob'

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(blob)
  })
}

export async function generateLocalMedia(
  endpoint: string, baseUrl: string, step: PlanStep, inputs: Record<string, string>, signal: AbortSignal,
): Promise<NodeResult | undefined> {
  const params = step.params
  async function cache(kind: 'image' | 'audio', source: string, prompt: string, model: string) {
    const response = await fetch(baseUrl + '/api/media/generated', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind, source, prompt, model, nodeTitle: step.title, nodeId: step.id, workflowName: params.__workflowName,
      }),
    })
    if (!response.ok) throw new Error('保存生成结果失败')
    return String((await response.json()).url)
  }

  if (step.type === 'text-to-audio') {
    const input = String(inputs.text ?? Object.values(inputs)[0] ?? '').trim()
    if (!input) throw new Error('请提供合成文本')
    const model = String(params.ttsModel || 'tts-1')
    const voice = String(params.ttsVoice || params.voice || 'alloy')
    const url = endpoint.endsWith('/audio/speech') ? endpoint : endpoint + '/audio/speech'
    const response = await fetch(url, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, model, voice, response_format: 'mp3' }),
    })
    if (!response.ok) throw new Error('语音合成失败 (' + response.status + ')')
    const blob = await response.blob()
    if (!blob.size) throw new Error('语音服务未返回音频')
    const source = await dataUrl(blob.slice(0, blob.size, 'audio/mpeg'))
    return { outputs: { AUDIO: await cache('audio', source, input, model + ':' + voice) } }
  }

  const { finalPrompt, refImages } = imageInputs(step, inputs, useNodePromptStore().overrides[step.type])
  if (refImages.some((src) => !/^(data:image\/|https?:\/\/)/i.test(src))) return
  const model = String(params.model || 'dall-e-3')
  const ratio = String(params.aspectRatio || '1:1').trim()
  const clarity = String(params.clarity || '1K').trim().toUpperCase()
  const payload = {
    model, prompt: finalPrompt, size: resolveExactImageSize(ratio, clarity), aspect_ratio: ratio, n: 1,
    ...(['2K', '4K'].includes(clarity) ? { quality: 'high' } : {}),
    ...(params.transparent === true ? { background: 'transparent' } : {}),
  }
  const refs = [...new Set(refImages)]
  let response: Response | undefined
  if (refs.length) {
    const form = new FormData()
    for (const [key, value] of Object.entries(payload)) form.append(key, String(value))
    for (const [index, src] of refs.entries()) {
      const ref = await fetch(src, { signal })
      if (!ref.ok) throw new Error('读取参考图片失败')
      const blob = await ref.blob()
      form.append(refs.length === 1 ? 'image' : 'image[]', blob, 'ref-' + index + '.' + (blob.type.split('/')[1] || 'png'))
      refs[index] = await dataUrl(blob)
    }
    response = await fetch(endpoint + '/images/edits', { method: 'POST', body: form, signal })
  }
  if (!response || [404, 405].includes(response.status)) {
    response = await fetch(endpoint + '/images/generations', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, ...(refs.length ? { image_urls: refs } : {}) }),
    })
  }
  if (!response.ok) throw new Error('图片生成失败 (' + response.status + ')')
  const item = (await response.json()).data?.[0]
  const source = item?.url || (item?.b64_json && 'data:image/png;base64,' + item.b64_json)
  if (!source) throw new Error('生图服务未返回图片')
  const url = await cache('image', source, finalPrompt, model)
  return { outputs: { IMAGE: url }, previewUrl: url }
}

export async function generateImages(
  count: number, concurrency: number, signal: AbortSignal, generate: (index: number) => Promise<NodeResult>,
): Promise<NodeResult> {
  const results: string[] = []
  let next = 0
  let failure: unknown
  async function worker() {
    while (next < count && !signal.aborted) {
      const index = next++
      try {
        const result = await generate(index)
        results[index] = result.outputs.IMAGE
      } catch (error) {
        failure ??= error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, worker))
  signal.throwIfAborted()
  const urls = results.filter(Boolean)
  if (!urls.length) throw failure ?? new Error('图片生成失败')
  return { outputs: { IMAGE: urls[0], IMAGES: JSON.stringify(urls) }, previewUrl: urls[0] }
}
