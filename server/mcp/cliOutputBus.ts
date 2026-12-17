import { broadcastLivePatches } from '../agent/livePatchBus'

export type CliMcpOutputType = 'MEDIA' | 'TEXT' | 'IMAGE' | 'VIDEO' | 'AUDIO'

export interface CliMcpOutputRecord {
  nodeId: string
  output: string
  outputType: CliMcpOutputType
  summary?: string
  at: number
}

const latestOutputs = new Map<string, CliMcpOutputRecord>()

/** 记录由外部 CLI 通过 CreateFlow MCP 工具传回的节点输出，并实时广播到画布节点 */
export function recordCliMcpOutput(params: {
  nodeId: string
  output: string
  outputType?: CliMcpOutputType
  summary?: string
}): CliMcpOutputRecord {
  const nodeId = params.nodeId.trim()
  const output = String(params.output ?? '').trim()
  const outputType: CliMcpOutputType = params.outputType || 'MEDIA'
  const summary = params.summary?.trim() || undefined
  const record: CliMcpOutputRecord = {
    nodeId,
    output,
    outputType,
    ...(summary ? { summary } : {}),
    at: Date.now(),
  }
  latestOutputs.set(nodeId, record)

  const outputs: Record<string, string> = {
    OUT: output,
    TEXT: output,
  }
  if (outputType !== 'MEDIA' && outputType !== 'TEXT') {
    outputs[outputType] = output
  }

  broadcastLivePatches([
    { nodeId, key: 'mcpOutput', value: output },
    {
      nodeId,
      key: 'mcpOutputMeta',
      value: JSON.stringify({ outputType, summary: summary ?? '', at: record.at }),
    },
    { nodeId, key: 'lastResponse', value: output },
    { nodeId, key: '__NODE_OUTPUTS__', value: JSON.stringify({ outputs }) },
    { nodeId, key: '__PREVIEW_TEXT__', value: (summary || output).slice(0, 300) },
  ])

  return record
}

/** 读取某个 Cli端 节点通过 MCP 传回的最新输出（可指定起始时间戳，仅取本轮产出） */
export function getCliMcpOutput(nodeId: string, sinceMs = 0): CliMcpOutputRecord | null {
  const rec = latestOutputs.get(nodeId.trim())
  if (!rec) return null
  if (sinceMs > 0 && rec.at < sinceMs) return null
  return rec
}

export function clearCliMcpOutput(nodeId: string): void {
  latestOutputs.delete(nodeId.trim())
}
