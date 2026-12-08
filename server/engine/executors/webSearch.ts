import { runWebFetch, runWebSearch } from '../../runners/webSearchRunner'
import { paramStr, type AutoExecuteResult, type ExecutorContext, type NodeExecutor } from '../llmClient'

async function executeWebSearch(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const rawInput = (resolvedInputs.query ?? paramStr(step, 'query', '')).trim()
  if (!rawInput) {
    throw new Error('请输入搜索关键词或要读取的网页 URL')
  }
  const model = paramStr(step, 'model', 'deepseek-chat')
  const baseUrl = paramStr(step, 'baseUrl', 'https://api.deepseek.com')
  const apiKeyEnv = paramStr(step, 'apiKeyEnv', 'DEEPSEEK_API_KEY')
  const defaultCount = Number(step.params?.defaultCount ?? 10) || 10

  if (/^https?:\/\//i.test(rawInput)) {
    const fetched = await runWebFetch({
      url: rawInput,
      model,
      baseUrl,
      apiKeyEnv,
    })
    const json = JSON.stringify(fetched, null, 2)
    return {
      handled: true,
      outputs: {
        JSON: json,
        TEXT: fetched.content,
        OUT: json,
      },
      previewText: fetched.content.slice(0, 2000),
      logMessage: `DeepSeek 内置联网已读取「${fetched.title || rawInput}」（${fetched.content.length} 字）`,
    }
  }

  const res = await runWebSearch({
    query: rawInput,
    count: defaultCount,
    model,
    baseUrl,
    apiKeyEnv,
  })
  const json = JSON.stringify(res, null, 2)
  const sourcesText = res.results
    .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ''}`)
    .join('\n\n')
  const textOut = [res.answer, sourcesText ? `---\n参考来源：\n${sourcesText}` : ''].filter(Boolean).join('\n\n')
  return {
    handled: true,
    outputs: {
      JSON: json,
      TEXT: textOut,
      OUT: json,
    },
    previewText: textOut || json,
    logMessage: `DeepSeek 内置联网搜索「${rawInput}」完成（${res.count} 条来源）`,
  }
}

export const webSearchExecutors: Record<string, NodeExecutor> = {
  'web-search': executeWebSearch,
}
