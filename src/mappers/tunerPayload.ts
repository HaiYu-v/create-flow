import { NODE_DEFS } from '@/data/nodeDefs'
import type { FlowEdge, FlowNode } from '@/types/graph'

export interface PromptVersion {
  id: string
  desc: string
  prompt: string
  at: number
}

export interface TunerTarget {
  nodeId: string
  title: string
  kind: string
  builtinMemory: string
}

export interface TunerModePayload {
  targets: TunerTarget[]
  versions: Record<string, PromptVersion[]>
}

export function parseTunerVersions(raw: unknown): Record<string, PromptVersion[]> {
  try {
    const parsed = JSON.parse(String(raw ?? '{}')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, PromptVersion[]>)
      : {}
  } catch {
    return {}
  }
}

/** 收集接入「提示词调优」组件「工具」口的子智能体及其内置记忆与版本快照 */
export function buildTunerModePayload(
  nodes: FlowNode[],
  edges: FlowEdge[],
  tunerNodeId: string,
): TunerModePayload {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const tunerNode = byId.get(tunerNodeId)
  const targets: TunerTarget[] = []

  for (const e of edges) {
    if (e.target !== tunerNodeId || e.targetHandle !== 'tools') continue
    const child = byId.get(e.source)
    if (!child || !NODE_DEFS[child.data.kind]?.isAgentBased) continue
    if (targets.some((t) => t.nodeId === child.id)) continue
    targets.push({
      nodeId: child.id,
      title: child.data.title,
      kind: child.data.kind,
      builtinMemory: String(child.data.widgets?.builtinMemory ?? ''),
    })
  }

  return {
    targets,
    versions: parseTunerVersions(tunerNode?.data.widgets?.versionsJson),
  }
}
