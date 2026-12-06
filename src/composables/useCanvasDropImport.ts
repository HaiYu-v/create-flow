import { ref, type Ref } from 'vue'
import { NODE_DEFS } from '@/data/nodeDefs'
import { uploadMediaCacheFile, type MediaCacheItem } from '@/services/mediaApi'
import { useGraphStore } from '@/stores/useGraphStore'
import { useMediaStore } from '@/stores/useMediaStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useToastStore } from '@/stores/useToastStore'
import type { NodeKind } from '@/types/graph'

function classifyDroppedFile(file: File): 'image' | 'video' | 'audio' | 'html' | 'text' | 'other' {
  const mime = (file.type || '').toLowerCase()
  const name = (file.name || '').toLowerCase()
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(name)) return 'image'
  if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v|avi|flv)$/.test(name)) return 'video'
  if (mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(name)) return 'audio'
  if (mime === 'text/html' || /\.(html|htm)$/.test(name)) return 'html'
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    /\.(txt|md|markdown|json|jsonl|csv|tsv|xml|yml|yaml|log|py|js|ts|tsx|jsx|vue|css|scss|sql|sh|bat|ps1|ini|toml|env|conf)$/.test(
      name,
    )
  ) {
    return 'text'
  }
  return 'other'
}

export function useCanvasDropImport(opts: {
  canvas: Ref<HTMLElement | null>
  projectPoint: (clientX: number, clientY: number) => { x: number; y: number }
}) {
  const graph = useGraphStore()
  const settings = useSettingsStore()
  const media = useMediaStore()
  const toast = useToastStore()

  const dragOver = ref(false)

  function onDragOver(event: DragEvent) {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    dragOver.value = true
  }

  function onDragLeave(event: DragEvent) {
    const next = event.relatedTarget as Node | null
    if (!next || !opts.canvas.value?.contains(next)) dragOver.value = false
  }

  async function importDroppedFilesToCanvas(files: File[], clientX: number, clientY: number) {
    const basePoint = opts.projectPoint(clientX, clientY)
    let uploadedMedia = false

    const patchPreviewNode = (nodeId: string, patch: Partial<(typeof graph.nodes)[number]['data']>) => {
      const live = graph.nodes.find((n) => n.id === nodeId)
      if (!live) return
      live.data = { ...live.data, ...patch }
      graph.dirty = true
    }

    await Promise.all(
      files.map(async (file, idx) => {
        const pos = {
          x: basePoint.x - 140 + idx * 36,
          y: basePoint.y - 60 + idx * 36,
        }
        const created = graph.addNode('preview', pos)
        const nodeId = created.id
        const title = file.name || '未命名文件'
        const fileKind = classifyDroppedFile(file)

        if (fileKind === 'text') {
          try {
            const text = await file.text()
            patchPreviewNode(nodeId, {
              title,
              locked: true,
              state: 'done',
              progress: 100,
              previewText: text,
              outputs: { TEXT: text },
            })
          } catch (err) {
            patchPreviewNode(nodeId, {
              title,
              state: 'error',
              error: err instanceof Error ? err.message : '读取文本文件失败',
            })
          }
          return
        }

        patchPreviewNode(nodeId, {
          title,
          state: 'running',
          previewText: '正在导入文件…',
        })
        try {
          const res = await uploadMediaCacheFile(settings.normalizedUrl, file)
          if (!res.ok || !res.url) {
            throw new Error(res.error || '导入文件失败')
          }
          uploadedMedia = true
          if (fileKind === 'image') {
            patchPreviewNode(nodeId, {
              locked: true,
              state: 'done',
              progress: 100,
              preview: res.url,
              previewText: undefined,
              outputs: { IMAGE: res.url },
            })
          } else if (fileKind === 'video') {
            patchPreviewNode(nodeId, {
              locked: true,
              state: 'done',
              progress: 100,
              previewText: undefined,
              outputs: { VIDEO: res.url },
            })
          } else if (fileKind === 'audio') {
            patchPreviewNode(nodeId, {
              locked: true,
              state: 'done',
              progress: 100,
              previewText: undefined,
              outputs: { AUDIO: res.url },
            })
          } else if (fileKind === 'html') {
            patchPreviewNode(nodeId, {
              locked: true,
              state: 'done',
              progress: 100,
              previewText: res.url,
              outputs: { HTML: res.url, TEXT: res.url },
            })
          } else {
            patchPreviewNode(nodeId, {
              locked: true,
              state: 'done',
              progress: 100,
              previewText: `[${title}](${res.url})`,
              outputs: { TEXT: res.url, OUT: res.url },
            })
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : '导入文件失败'
          patchPreviewNode(nodeId, {
            state: 'error',
            previewText: undefined,
            error: msg,
          })
          toast.push('error', `导入「${title}」失败`, msg)
        }
      }),
    )

    if (uploadedMedia) {
      void media.refresh()
    }
    toast.push(
      'success',
      files.length === 1 ? '已导入预览节点' : `已导入 ${files.length} 个预览节点`,
      files.length === 1 ? `「${files[0].name}」已锁定缓存` : '文件已添加到工作台并锁定',
    )
  }

  function onDrop(event: DragEvent) {
    event.preventDefault()
    dragOver.value = false
    const mediaRaw = event.dataTransfer?.getData('application/x-createflow-media')
    if (mediaRaw) {
      try {
        const item = JSON.parse(mediaRaw) as MediaCacheItem
        const point = opts.projectPoint(event.clientX, event.clientY)
        const created = graph.addNode('preview', { x: point.x - 140, y: point.y - 60 })
        const title = item.nodeTitle || item.filename
        created.data.title = title
        created.data.locked = true
        created.data.state = 'done'
        created.data.progress = 100
        if (item.kind === 'image') {
          created.data.preview = item.url
          created.data.outputs = { IMAGE: item.url }
        } else if (item.kind === 'audio') {
          created.data.outputs = { AUDIO: item.url }
        } else if (item.kind === 'video') {
          created.data.outputs = { VIDEO: item.url }
        } else if (item.kind === 'html') {
          created.data.outputs = { HTML: item.url, TEXT: item.url }
          created.data.previewText = item.url
        }
        graph.dirty = true
        toast.push('success', '已拖入预览节点', `「${title}」已锁定缓存`)
      } catch {
        /* ignore malformed drag payload */
      }
      return
    }

    const kind = event.dataTransfer?.getData('application/x-createflow-node') as NodeKind | undefined
    if (kind && NODE_DEFS[kind]) {
      const point = opts.projectPoint(event.clientX, event.clientY)
      graph.addNode(kind, { x: point.x - 110, y: point.y - 40 })
      return
    }

    const droppedFiles = Array.from(event.dataTransfer?.files ?? [])
    if (droppedFiles.length > 0) {
      void importDroppedFilesToCanvas(droppedFiles, event.clientX, event.clientY)
    }
  }

  return {
    dragOver,
    onDragOver,
    onDragLeave,
    onDrop,
  }
}
