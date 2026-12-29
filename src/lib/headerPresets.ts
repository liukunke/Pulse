export interface HeaderPreset {
  key: string
  value: string
  description: string
}

/** Common HTTP request headers offered in the quick-pick dropdown.
 *  Content-Type presets intentionally exclude multipart/form-data: Form Data
 *  mode generates its own boundary, and x-www-form-urlencoded mode percent-encodes
 *  the body, so both ignore manual Content-Type headers. */
export const HEADER_PRESETS: HeaderPreset[] = [
  { key: 'Accept', value: 'application/json', description: '可接受的响应类型' },
  { key: 'Accept-Language', value: 'zh-CN,zh;q=0.9', description: '首选响应语言' },
  { key: 'Content-Type', value: 'application/json', description: '请求体：JSON' },
  { key: 'Content-Type', value: 'application/x-www-form-urlencoded', description: '请求体：表单编码' },
  { key: 'Content-Type', value: 'text/plain; charset=utf-8', description: '请求体：纯文本' },
  { key: 'Content-Type', value: 'application/xml', description: '请求体：XML' },
  { key: 'Authorization', value: 'Bearer ', description: 'Bearer 令牌鉴权' },
  { key: 'X-API-Key', value: '', description: 'API 密钥' },
  { key: 'Cookie', value: '', description: '请求 Cookie' },
  { key: 'User-Agent', value: 'Pulse API Studio/0.1', description: '客户端标识' },
  { key: 'Origin', value: '', description: '请求来源域' },
  { key: 'Referer', value: '', description: '请求来源页' },
  { key: 'Host', value: '', description: '目标主机（通常由客户端自动设置）' },
  { key: 'X-Request-Id', value: '', description: '请求追踪 ID' },
  { key: 'X-Requested-With', value: 'XMLHttpRequest', description: 'AJAX 请求标识' },
  { key: 'Cache-Control', value: 'no-cache', description: '缓存控制' },
  { key: 'If-None-Match', value: '', description: 'ETag 条件请求' },
  { key: 'If-Modified-Since', value: '', description: '时间条件请求' },
]

/** Case-insensitive filter over header name, description and suggested value.
 *  An empty query returns all presets. */
export const filterHeaderPresets = (
  query: string,
  presets: HeaderPreset[] = HEADER_PRESETS
): HeaderPreset[] => {
  const q = query.trim().toLowerCase()
  if (!q) return presets
  return presets.filter(
    (p) =>
      p.key.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.value.toLowerCase().includes(q)
  )
}
