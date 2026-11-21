import { defaultWidgets } from '@/data/nodeDefs'
import type { GraphNodeData, NodeKind } from '@/types/graph'
import type { SerializedEdge, SerializedNode, SerializedWorkflow } from '@/types/workflow'

function node(
  id: string,
  kind: NodeKind,
  x: number,
  y: number,
  title: string,
  widgets: Record<string, string | number | boolean> = {},
): SerializedNode {
  const data: GraphNodeData = {
    kind,
    title,
    widgets: { ...defaultWidgets(kind), ...widgets },
    state: 'idle',
    progress: 0,
  }
  return { id, type: kind, position: { x, y }, data }
}

/**
 * A four-node starter graph: write a prompt, generate an image, preview it and
 * save it. Small enough to understand at a glance.
 */
export function createExampleWorkflow(): SerializedWorkflow {
  const nodes: SerializedNode[] = [
    node('1', 'text-input', 0, 220, '画面描述', {
      text: '黄昏的海边灯塔，雾气弥漫，电影感宽画幅',
    }),
    node('2', 'text-to-image', 300, 180, '文生图', {
      clarity: '1K',
      aspectRatio: '16:9',
      count: 1,
    }),
    node('3', 'preview', 610, 40, '结果预览'),
    node('4', 'save-file', 610, 420, '保存到本地', {
      directory: '~/CreateFlow',
      naming: '{date}-{index}',
    }),
  ]

  const edges: SerializedEdge[] = [
    { id: 'e1', source: '1', target: '2', sourceHandle: 'TEXT', targetHandle: 'prompt' },
    { id: 'e2', source: '2', target: '3', sourceHandle: 'IMAGE', targetHandle: 'image' },
    { id: 'e3', source: '2', target: '4', sourceHandle: 'IMAGE', targetHandle: 'image' },
  ]

  return { version: 1, name: 'lighthouse-xl', nodes, edges }
}
