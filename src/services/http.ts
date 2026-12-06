export function cleanBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}
