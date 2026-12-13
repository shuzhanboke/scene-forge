// 后端接口的唯一入口。统一处理 HTTP 错误与非 JSON 响应，
// 调用方只关心「拿到数据」或「抛出可展示的错误」。

async function request (url, options) {
  const res = await fetch(url, options)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `服务器返回 ${res.status}`)
  return data
}

const json = (method, body) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body ?? {})
})

export const api = {
  health: () => request('/api/health'),

  listScenes: (projectId) => request(
    projectId ? `/api/scenes?project=${encodeURIComponent(projectId)}` : '/api/scenes'
  ),
  getScene: (id) => request(`/api/scenes/${id}/result`),
  getJob: (id) => request(`/api/jobs/${id}`),
  generate: (form) => request('/api/generate', { method: 'POST', body: form }),

  // 项目：场景的容器，承载共享色板/风格/参考素材
  listProjects: () => request('/api/projects'),
  createProject: (body) => request('/api/projects', json('POST', body)),
  updateProject: (id, body) => request(`/api/projects/${id}`, json('PATCH', body)),
  deleteProject: (id) => request(`/api/projects/${id}`, { method: 'DELETE' }),

  // 反馈：好评/差评与备注
  feedback: (id, body) => request(`/api/scenes/${id}/feedback`, json('POST', body)),
  insights: () => request('/api/insights'),

  async code (url) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`代码加载失败 HTTP ${res.status}`)
    return res.text()
  }
}
