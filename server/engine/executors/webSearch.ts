import { runWebFetch, runWebSearch } from '../../runners/webSearchRunner'
import { paramStr, type AutoExecuteResult, type ExecutorContext, type NodeExecutor } from '../llmClient'

async function executeWebSearch(ctx: ExecutorContext): Promise<AutoExecuteResult> {
  const { step, resolvedInputs } = ctx
  const rawInput = (resolvedInputs.query ?? paramStr(step, 'query', '')).trim()
  if (!rawInput) {
    throw new Error('请输入搜索关键词或要抓取的网页 URL')
  }
  const baseUrl = paramStr(step, 'baseUrl', 'https://api.deepseek.com')
  const apiKeyEnv = paramStr(step, 'apiKeyEnv', 'DEEPSEEK_API_KEY')
  const defaultCount = Number(step.params?.defaultCount ?? 10) || 10
  const needContent = step.params?.needContent === true

  if (/^https?:\/\//i.test(rawInput)) {
    const fetched = await runWebFetch({
      url: rawInput,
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
      logMessage: `DeepSeek Fetch 已抓取「${fetched.title || rawInput}」（${fetched.content.length} 字）`,
    }
  }

  const res = await runWebSearch({
    query: rawInput,
    count: defaultCount,
    needContent,
    baseUrl,
    apiKeyEnv,
  })
  const json = JSON.stringify(res, null, 2)
  const textSummary = res.results
    .map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.summary || r.snippet || ''}`)
    .join('\n\n')
  return {
    handled: true,
    outputs: {
      JSON: json,
      TEXT: textSummary,
      OUT: json,
    },
    previewText: json,
    logMessage: `DeepSeek Search「${rawInput}」命中 ${res.count} 条`,
  }
}

export const webSearchExecutors: Record<string, NodeExecutor> = {
  'web-search': executeWebSearch,
}
