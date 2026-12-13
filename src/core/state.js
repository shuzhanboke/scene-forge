// 全局可变状态。只在这里声明字段，避免各处动态挂属性导致拼写错误无从发现。
export const state = {
  imageFile: null,
  modelFile: null,
  result: null,
  logs: [],
  polling: null,
  previewUrls: {},
  history: [],
  mode: 'classic',
  // 项目：当前选中的项目 id 与列表；为空表示场景不归属任何项目
  projects: [],
  activeProjectId: null,
  // 质量洞察快照
  insights: null,
  // liveThree 模式下的逐帧回调与累计时间
  liveFrame: null,
  liveClock: 0
}
