import { createApp } from 'vue'
import { createPinia } from 'pinia'

import '@vue-flow/core/dist/style.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import './assets/main.css'

import App from './App.vue'

createApp(App).use(createPinia()).mount('#app')
