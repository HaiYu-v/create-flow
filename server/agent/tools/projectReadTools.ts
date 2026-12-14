import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  createFindTool,
  createGrepTool,
  createLsTool,
  createReadTool,
} from '@mariozechner/pi-coding-agent'
import type { PiToolDef } from '../piRuntime'

export interface ProjectReadToolConfig {
  nodeId: string
  name: string
  rootDir: string
  /** 允许阅读的子目录/路径前缀列表（空数组表示整个项目根目录） */
  includePaths: string[]
  /** 排除的目录或文件名模式（支持 * 通配符，如 node_modules、.git、.env*） */
  excludePatterns: string[]
  /** 启用的只读工具列表 */
  enabledTools: Array<'read' | 'grep' | 'find' | 'ls'>
  usageNote?: string
}

const DEFAULT_EXCLUDES = ['node_modules', '.git', 'dist', '.env', '.env.*']

function toPosix(p: string): string {
  return p.split(sep).join('/').replace(/^\/+|\/+$/g, '')
}

function wildcardToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

function normalizeScopeList(raw?: string | string[]): string[] {
  if (Array.isArray(raw)) {
    return raw.map((s) => toPosix(String(s ?? '').trim())).filter(Boolean)
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[\n,;，；]+/)
      .map((s) => toPosix(s.trim()))
      .filter(Boolean)
  }
  return []
}

function matchesExclude(relPosix: string, excludeRegs: RegExp[]): boolean {
  if (!relPosix || excludeRegs.length === 0) return false
  const segments = relPosix.split('/').filter(Boolean)
  for (const reg of excludeRegs) {
    if (reg.test(relPosix)) return true
    if (segments.some((seg) => reg.test(seg))) return true
  }
  return false
}

function matchesInclude(relPosix: string, includes: string[], allowAncestor: boolean): boolean {
  if (includes.length === 0) return true
  if (!relPosix) return allowAncestor
  const lowerRel = relPosix.toLowerCase()
  for (const inc of includes) {
    const lowerInc = inc.toLowerCase()
    if (lowerRel === lowerInc || lowerRel.startsWith(`${lowerInc}/`)) return true
    if (allowAncestor && lowerInc.startsWith(`${lowerRel}/`)) return true
  }
  return false
}

function extractPiToolText(result: unknown): string {
  if (!result || typeof result !== 'object') return String(result ?? '')
  const obj = result as { content?: Array<{ type?: string; text?: string; mimeType?: string }> }
  if (!Array.isArray(obj.content)) return JSON.stringify(result)
  return obj.content
    .map((part) => {
      if (part.type === 'text') return part.text ?? ''
      if (part.type === 'image') return `[image: ${part.mimeType ?? 'image'}]`
      return JSON.stringify(part)
    })
    .filter(Boolean)
    .join('\n')
}

function filterOutputByScope(
  toolName: 'grep' | 'find' | 'ls',
  rawOutput: string,
  baseRelPosix: string,
  includes: string[],
  excludeRegs: RegExp[],
): string {
  if (!rawOutput.trim()) return rawOutput
  const lines = rawOutput.split(/\r?\n/)
  const kept: string[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      kept.push(line)
      continue
    }

    // 保留 pi 工具自带的截断/统计提示行
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      kept.push(line)
      continue
    }

    let candidatePath = ''
    if (toolName === 'ls') {
      const entryName = trimmed.replace(/\/+$/, '')
      candidatePath = baseRelPosix ? `${baseRelPosix}/${entryName}` : entryName
    } else if (toolName === 'find') {
      const clean = trimmed.replace(/^\.\//, '')
      candidatePath = baseRelPosix && !clean.startsWith(`${baseRelPosix}/`) ? `${baseRelPosix}/${clean}` : clean
    } else if (toolName === 'grep') {
      // grep 输出常见格式：path/to/file.ts:12: code 或 path/to/file.ts-12- context
      const m = line.match(/^([^:\n]+?)(?::\d+:|-\d+-)/)
      if (m?.[1]) {
        const clean = m[1].trim().replace(/^\.\//, '')
        candidatePath = baseRelPosix && !clean.startsWith(`${baseRelPosix}/`) ? `${baseRelPosix}/${clean}` : clean
      }
    }

    if (candidatePath) {
      const posixPath = toPosix(candidatePath)
      if (matchesExclude(posixPath, excludeRegs)) continue
      if (
        !matchesInclude(
          posixPath,
          includes,
          toolName === 'ls', // ls 列出上级目录时允许展示通往目标子目录的父文件夹
        )
      ) {
        continue
      }
    }
    kept.push(line)
  }

  return kept.join('\n')
}

export function registerProjectReadTools(
  configs: ProjectReadToolConfig[],
  tools: Record<string, PiToolDef>,
  pushLog?: (line: string) => void,
): void {
  if (configs.length === 0) return

  configs.forEach((cfg, cfgIndex) => {
    const rawRoot = (cfg.rootDir ?? '').trim()
    if (!rawRoot) return

    const resolvedRoot = resolve(rawRoot)
    const canonicalRoot = existsSync(resolvedRoot) ? realpathSync(resolvedRoot) : resolvedRoot
    const includes = normalizeScopeList(cfg.includePaths)
    const excludes = normalizeScopeList(cfg.excludePatterns)
    const effectiveExcludes = excludes.length > 0 ? excludes : DEFAULT_EXCLUDES
    const excludeRegs = effectiveExcludes.map(wildcardToRegExp)

    const enabled = new Set(
      cfg.enabledTools?.length ? cfg.enabledTools : (['read', 'grep', 'find', 'ls'] as const),
    )

    const scopeDesc = [
      `项目根目录：${canonicalRoot}`,
      includes.length > 0 ? `限定阅读范围：${includes.join(', ')}` : '阅读范围：整个项目根目录',
      `排除模式：${effectiveExcludes.join(', ')}`,
    ].join('；')

    const resolveAndValidate = (rawPath: string | undefined, allowAncestor: boolean): { abs: string; relPosix: string } => {
      if (!existsSync(canonicalRoot) || !statSync(canonicalRoot).isDirectory()) {
        throw new Error(`项目目录不存在或不是文件夹：${canonicalRoot}`)
      }
      const targetInput = (rawPath ?? '').trim() || '.'
      const absTarget = isAbsolute(targetInput)
        ? resolve(targetInput)
        : resolve(canonicalRoot, targetInput)
      const canonicalTarget = existsSync(absTarget) ? realpathSync(absTarget) : absTarget
      const rel = relative(canonicalRoot, canonicalTarget)
      if (rel.startsWith('..') || isAbsolute(rel)) {
        throw new Error(`拒绝访问：路径「${targetInput}」超出项目阅读范围（${canonicalRoot}）`)
      }
      const relPosix = toPosix(rel === '.' ? '' : rel)
      if (relPosix && matchesExclude(relPosix, excludeRegs)) {
        throw new Error(`拒绝访问：路径「${relPosix}」命中排除规则`)
      }
      if (!matchesInclude(relPosix, includes, allowAncestor)) {
        throw new Error(
          `拒绝访问：路径「${relPosix || '.'}」不在允许的阅读范围内（仅限：${includes.join(', ')}）`,
        )
      }
      return { abs: canonicalTarget, relPosix }
    }

    const prefix = configs.length > 1 ? `p${cfgIndex + 1}_` : ''

    const wrapPiTool = (
      kind: 'read' | 'grep' | 'find' | 'ls',
      piToolInstance: { description: string; parameters: unknown; execute: Function },
    ) => {
      const toolName = `${prefix}${kind}`
      const readHint =
        kind === 'read'
          ? '\n[读取建议] 单次默认支持最多 2000 行 / 50KB；常规源码文件请直接不传 limit 一次性读完，不要每次只传 60~100 行反复分页调用。'
          : ''
      tools[toolName] = {
        description: `${piToolInstance.description}\n[项目阅读限制 · ${cfg.name}] ${scopeDesc}${readHint}`,
        jsonSchema: piToolInstance.parameters as Record<string, unknown>,
        execute: async (input: Record<string, unknown>) => {
          const rawPath = typeof input?.path === 'string' ? input.path : undefined
          const allowAncestor = kind !== 'read'
          const { relPosix } = resolveAndValidate(rawPath, allowAncestor)

          pushLog?.(`[项目阅读:${cfg.name}] ${toolName}(${relPosix || '.'})`)

          const safeArgs: Record<string, unknown> = { ...(input ?? {}) }
          if (rawPath !== undefined) {
            safeArgs.path = relPosix || '.'
          } else if (kind !== 'read' && includes.length === 1) {
            // 若只限定了单个子目录，未传 path 时默认直接定位到该子目录
            safeArgs.path = includes[0]
          }

          const callId = `projread-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
          const res = await piToolInstance.execute(callId, safeArgs, undefined)
          const text = extractPiToolText(res)

          if (kind === 'read') return text
          return filterOutputByScope(kind, text, relPosix, includes, excludeRegs)
        },
      }
    }

    if (enabled.has('read')) {
      wrapPiTool('read', createReadTool(canonicalRoot))
    }
    if (enabled.has('grep')) {
      wrapPiTool('grep', createGrepTool(canonicalRoot))
    }
    if (enabled.has('find')) {
      wrapPiTool('find', createFindTool(canonicalRoot))
    }
    if (enabled.has('ls')) {
      wrapPiTool('ls', createLsTool(canonicalRoot))
    }
  })
}
