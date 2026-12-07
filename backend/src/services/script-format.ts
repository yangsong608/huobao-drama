const SCENE_HEADER_RE = /^#{1,4}\s*S\s*\d+\b.*\|.*\|/i
// 风格档位的单元行（如「### U01 | 功能：… | 情绪：…」）；只标节奏骨架，不带秒数与镜头语言。
const UNIT_HEADER_RE = /^#{1,4}\s*U\s*\d+\b/i
const UNIT_SECONDS_RE = /\d+(?:\.\d+)?\s*[-–—~至到]\s*\d+(?:\.\d+)?\s*秒/
const ACTION_LINE_RE = /^\s*[△▲]\s*\S/
const DIALOGUE_LINE_RE = /^\s*(?:@)?([\u4e00-\u9fa5A-Za-z0-9·]{1,16})\s*(?:[（(][^）)]*[）)])?\s*[：:]\s*\S/
// 「镜头」也可能是角色手里的相机镜头道具；只拦截明确的分镜/摄影调度词。
const CAMERA_LANGUAGE_RE = /(景别|机位|运镜|特写|近景|中景|全景|远景|俯拍|仰拍|推镜|拉镜|摇镜|移镜|跟拍|镜头(?:编号|推|拉|摇|移|跟|升|降|切|转|特写|近景|中景|全景|远景|俯|仰))/

export function scriptFormatIssues(messages: string[]) {
  return messages.map(message => ({
    ruleId: 'SC-FORMAT',
    severity: 'error' as const,
    message,
    evidence: '剧本格式',
    action: '按格式化剧本规则修正后重试',
  }))
}

/** 从 Agent 回复中截取格式化剧本正文；用于模型忘记调用 save_script 时的服务端兜底。 */
export function extractFormattedScreenplay(text: string): string {
  const source = String(text || '')
  const match = /#{1,4}\s*S\s*\d+\b[^\n]*\|[^\n]*\|[^\n]*/i.exec(source)
  if (!match || match.index == null) return ''
  return source.slice(match.index).trim()
}

/** 格式化剧本落库前的确定性门禁：只检查会破坏下游拆分与资产提取的结构问题。 */
export function validateFormattedScript(content: string): string[] {
  const text = String(content || '').trim()
  const errors: string[] = []
  if (!text) return ['剧本内容为空']
  if (/^```/m.test(text)) errors.push('不要使用 Markdown 代码围栏，直接输出剧本正文')
  if (!/^##\s*S[^\n|]*\|[^\n|]+\|[^\n]+/m.test(text)) {
    errors.push('缺少场景头；格式必须是「## S编号 | 内景/外景 · 地点 | 时间段」')
  }
  if (/【\s*镜头\s*\d+\s*】/.test(text) || /^\s*镜头\s*\d+\s*[：:]/m.test(text)) {
    errors.push('剧本里不能写镜头编号；分镜拆解由下游完成')
  }
  if (/^\s*画面调度\s*[：:]/m.test(text) || /^\s*负面约束\s*[：:]/m.test(text)) {
    errors.push('剧本里不能写视频提示词的「画面调度/负面约束」分区')
  }
  if (/^\s*\d+(?:\.\d+)?\s*[-–—~至到]\s*\d+(?:\.\d+)?\s*秒\s*[：:]/m.test(text)) {
    errors.push('剧本里不能写时间帧；分镜阶段再按镜头时长拆分')
  }

  const lines = text.split('\n')
  const firstHeader = lines.findIndex(line => SCENE_HEADER_RE.test(line.trim()))
  if (firstHeader >= 0) {
    for (let index = firstHeader; index < lines.length; index += 1) {
      const line = lines[index].trim()
      if (!line || SCENE_HEADER_RE.test(line)) continue
      if (UNIT_HEADER_RE.test(line)) {
        if (UNIT_SECONDS_RE.test(line)) {
          errors.push(`第 ${index + 1} 行单元头写了秒数区间；单元只标功能与情绪，时长由台词字数预算保证`)
        }
        continue
      }
      if (ACTION_LINE_RE.test(line)) {
        const action = line.replace(/^[△▲]\s*/, '').trim()
        if (!action) {
          errors.push(`第 ${index + 1} 行动作行为空；请写可见或可听的具体动作`)
          continue
        }
        const camera = action.match(CAMERA_LANGUAGE_RE)
        if (camera) errors.push(`第 ${index + 1} 行动作行含镜头语言「${camera[1]}」；动作行只写人物与环境的可见动作`)
        continue
      }
      if (DIALOGUE_LINE_RE.test(line)) continue
      errors.push(`第 ${index + 1} 行不是剧本动作或对白：「${line.slice(0, 24)}」；动作行必须以「△ 」开头，对白必须写成「角色（状态/语气）：台词」`)
    }
  }
  return errors
}
