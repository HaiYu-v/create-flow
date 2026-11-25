import type { Component } from 'vue'
import {
  Box,
  FileCode2,
  FileImage,
  FileText,
  Film,
  Folder,
  Globe,
  Headphones,
} from '@lucide/vue'

export type AssetKind = 'image' | 'video' | 'audio' | 'model' | 'doc' | 'site' | 'folder'

export type TagFilterMode = 'all' | 'any' | 'not'

export interface TagGroupFilter {
  includeAll: number[]
  includeAny: number[]
  exclude: number[]
}

export interface CascadeOption<T extends string | number = string | number> {
  value: T
  title: string
  color?: string
  icon?: Component
  disabled?: boolean
  children?: CascadeOption<T>[]
}

export const TAG_MODE_LABEL: Record<TagFilterMode, string> = {
  all: '包含',
  any: '单一',
  not: '排除',
}

export const EXT_KIND: Record<string, AssetKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  webp: 'image',
  gif: 'image',
  tif: 'image',
  psd: 'image',
  mp4: 'video',
  mov: 'video',
  webm: 'video',
  mkv: 'video',
  wav: 'audio',
  mp3: 'audio',
  flac: 'audio',
  ogg: 'audio',
  blend: 'model',
  fbx: 'model',
  obj: 'model',
  glb: 'model',
  gltf: 'model',
  usd: 'model',
  pdf: 'doc',
  md: 'doc',
  txt: 'doc',
  docx: 'doc',
  html: 'doc',
}

export const KIND_BADGE: Record<AssetKind, string> = {
  image: '图像',
  video: '视频',
  audio: '音频',
  model: '3D',
  doc: '文档',
  site: '网站',
  folder: '文件夹',
}

export const KIND_COLOR: Record<AssetKind, string> = {
  image: '#60a5fa',
  video: '#f472b6',
  audio: '#34d399',
  model: '#a78bfa',
  doc: '#fbbf24',
  site: '#38bdf8',
  folder: '#fb923c',
}

export const ASSET_KINDS: AssetKind[] = ['image', 'video', 'audio', 'model', 'doc', 'site', 'folder']

export const KIND_ICON: Record<AssetKind, Component> = {
  image: FileImage,
  video: Film,
  audio: Headphones,
  model: Box,
  doc: FileText,
  site: Globe,
  folder: Folder,
}

const EXT_ICON: Record<string, Component> = {
  html: FileCode2,
}

export const FORMAT_TREE: CascadeOption<string>[] = ASSET_KINDS.map((kind) => ({
  value: kind,
  title: KIND_BADGE[kind],
  color: KIND_COLOR[kind],
  icon: KIND_ICON[kind],
  children: Object.entries(EXT_KIND)
    .filter(([, value]) => value === kind)
    .map(([ext]) => ({
      value: ext,
      title: ext.toUpperCase(),
      color: KIND_COLOR[kind],
      icon: EXT_ICON[ext] ?? KIND_ICON[kind],
    })),
}))

export const KIND_KEYS: string[] = [...ASSET_KINDS]
