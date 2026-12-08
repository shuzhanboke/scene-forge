// 统一的 OpenAI 兼容 LLM 客户端：三种能力里只有「AI 操纵 Blender」和「AI 直写 Three.js」用它。
// 不配 SCENE_LLM_URL/KEY 时返回 null，由调用方降级到内置模板（离线也能演示完整链路）。

export function llmConfig () {
  const url = process.env.SCENE_LLM_URL
  const key = process.env.SCENE_LLM_KEY
  return url && key ? { url, key, model: process.env.SCENE_LLM_MODEL || 'gpt-4o-mini' } : null
}

/** 让 LLM 返回纯文本 / JSON。失败返回 null（由调用方决定回退策略）。 */
export async function askLLM ({ system, user, json = false, temperature = 0.4, timeoutMs = 90000 }) {
  const cfg = llmConfig()
  if (!cfg) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const body = {
      model: cfg.model,
      temperature,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user }
      ]
    }
    if (json) body.response_format = { type: 'json_object' }
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify(body),
      signal: controller.signal
    })
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`)
    const data = await res.json()
    return data.choices?.[0]?.message?.content ?? null
  } catch (err) {
    console.warn('[aiClient] LLM 调用失败:', err.message)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** 从可能带 ```json 代码围栏的回复里抽出 JSON 对象。 */
export function extractJSON (text) {
  if (!text) return null
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1] : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return null
  }
}

