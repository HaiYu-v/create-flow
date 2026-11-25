import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { jsonSchema, tool, type Tool } from 'ai'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { resolveMaterialWorkbenchDir } from './materialWorkbench'

function resolveMaterialWorkbenchCommand(): string | null {
  const envBin = process.env.MATERIAL_WORKBENCH_BIN?.trim()
  if (envBin && existsSync(envBin)) return envBin

  // Read command from ~/.dsh/profiles/desktop/cordis.patch.yml if configured there
  const desktopPatch = join(homedir(), '.dsh', 'profiles', 'desktop', 'cordis.patch.yml')
  if (existsSync(desktopPatch)) {
    try {
      const raw = readFileSync(desktopPatch, 'utf-8')
      const idx = raw.indexOf('id: mcp-material')
      if (idx !== -1) {
        const slice = raw.slice(idx, idx + 800)
        const match = slice.match(/command:\s*['"]?([^'"\r\n]+)['"]?/)
        const candidate = match?.[1]?.trim()
        if (candidate && existsSync(candidate)) return candidate
      }
    } catch {
      /* ignore */
    }
  }

  const fallback = 'E:\\projects\\material-work\\material_fronend\\src-tauri\\target\\release\\material-workbench.exe'
  return existsSync(fallback) ? fallback : null
}

function formatMcpToolResult(res: unknown): string {
  if (!res || typeof res !== 'object') return String(res ?? '')
  const rec = res as { content?: Array<{ type?: string; text?: string }>; isError?: boolean }
  if (Array.isArray(rec.content)) {
    const texts = rec.content
      .map((c) => (typeof c.text === 'string' ? c.text : JSON.stringify(c)))
      .filter(Boolean)
    const joined = texts.join('\n')
    return rec.isError ? `[MCP Error] ${joined}` : joined
  }
  return JSON.stringify(res)
}

/**
 * Spawn `material-workbench.exe --mcp` over stdio, expose all `mcp__material__*` tools
 * as Vercel AI SDK tools so any API model (OpenAI / DeepSeek / Anthropic / Gemini) can call them,
 * and tear down the child process cleanly when finished.
 */
export async function withMaterialMcpTools<T>(
  fn: (tools: Record<string, Tool>) => Promise<T>,
): Promise<T> {
  const command = resolveMaterialWorkbenchCommand()
  if (!command) {
    throw new Error(
      '未找到 material-workbench.exe，请设置环境变量 MATERIAL_WORKBENCH_BIN 或确认默认路径存在',
    )
  }

  const dataDir = resolveMaterialWorkbenchDir()
  const transport = new StdioClientTransport({
    command,
    args: ['--mcp'],
    env: {
      ...process.env,
      MATERIAL_DATA_DIR: dataDir,
    },
    stderr: 'pipe',
  })

  const client = new Client(
    { name: 'createflow-material-bridge', version: '0.1.0' },
    { capabilities: {} },
  )

  try {
    await client.connect(transport)
    const listed = await client.listTools()
    const sdkTools: Record<string, Tool> = {}

    for (const t of listed.tools) {
      const schemaObj =
        t.inputSchema && typeof t.inputSchema === 'object'
          ? (t.inputSchema as Record<string, unknown>)
          : { type: 'object', properties: {} }

      sdkTools[`mcp__material__${t.name}`] = tool({
        description: t.description || `Material Workbench tool: ${t.name}`,
        inputSchema: jsonSchema(schemaObj as Parameters<typeof jsonSchema>[0]),
        execute: async (input: unknown) => {
          const callRes = await client.callTool({
            name: t.name,
            arguments:
              input && typeof input === 'object' ? (input as Record<string, unknown>) : {},
          })
          return formatMcpToolResult(callRes)
        },
      })
    }

    return await fn(sdkTools)
  } finally {
    try {
      await client.close()
    } catch {
      /* ignore */
    }
    try {
      await transport.close()
    } catch {
      /* ignore */
    }
  }
}
