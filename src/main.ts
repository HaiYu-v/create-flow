import { createApp } from 'vue'
import { createPinia } from 'pinia'
import Antd from 'ant-design-vue'

import '@vue-flow/core/dist/style.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import 'katex/dist/katex.min.css'
import './assets/main.css'

import App from './App.vue'

createApp(App).use(createPinia()).use(Antd).mount('#app')
