import { createApp } from 'vue'
import { createPinia } from 'pinia'
import Antd from 'ant-design-vue'

import '@vue-flow/core/dist/style.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import 'katex/dist/katex.min.css'
import './assets/main.css'

import App from './App.vue'
import { useLoadingStore } from './stores/useLoadingStore'

const pinia = createPinia()
const app = createApp(App).use(pinia).use(Antd)

// 全局 fetch 进度条兜底（忽略 SSE 长连接，成功/失败/异常均会收尾）
const loading = useLoadingStore(pinia)
const nativeFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  const isStream = /\/(events|stream)(\?|$)/i.test(url)
  if (isStream) return nativeFetch(input, init)
  loading.start()
  try {
    return await nativeFetch(input, init)
  } finally {
    loading.done()
  }
}

app.mount('#app')
