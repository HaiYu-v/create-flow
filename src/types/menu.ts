import type { Component } from 'vue'

export interface MenuItem {
  id: string
  label?: string
  icon?: Component
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  separator?: boolean
  divider?: boolean
  header?: string
  searchable?: boolean
  children?: MenuItem[]
}
