import { BookOpen, Boxes, Database, FolderOpen, Puzzle, Sparkles, Tags } from '@lucide/vue'

export function resolvePluginMenuIcon(name?: string) {
  switch ((name || '').toLowerCase()) {
    case 'folder':
    case 'library':
      return FolderOpen
    case 'tags':
    case 'tag':
      return Tags
    case 'book':
      return BookOpen
    case 'database':
      return Database
    case 'sparkles':
      return Sparkles
    case 'boxes':
      return Boxes
    default:
      return Puzzle
  }
}
