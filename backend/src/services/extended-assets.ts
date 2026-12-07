export const EXTENDED_ASSET_TYPES = { animals: '动物', items: '物品', systems: '系统' } as const
export type ExtendedAssetTarget = keyof typeof EXTENDED_ASSET_TYPES

export function extendedAssetType(target: string, subtype = ''): string {
  const category = EXTENDED_ASSET_TYPES[target as ExtendedAssetTarget]
  const raw = String(subtype || '').trim().replace(/^\/+/, '')
  // 已显式标注类别的类型（动物/物品/系统）保留原样；类别由数据说了算，目标任务只提供缺省。
  if (/^(动物|物品|系统)(?:\/|$)/.test(raw)) return raw
  if (!category) return raw
  if (!raw || raw === category) return category
  return raw.startsWith(`${category}/`) ? raw : `${category}/${raw}`
}

export function extractionScope(target: string): string {
  const category = EXTENDED_ASSET_TYPES[target as ExtendedAssetTarget]
  if (category) return `本次仅提取${category}资产，使用 read_existing_props 和 save_dedup_props，type 为${category}/具体类型。${target === 'items' ? '物品任务仅负责大型载具、机甲、重型器械等；弹药、兽核、弹袋、望远镜、油灯及单兵武器归小道具，不重复提取。固定地标归场景布景。' : ''}此任务覆盖旧提示词中只提取角色、场景、小道具的范围和数量限制；保留剧本实际出现且需要外观一致的全部${category}，不适用小道具的 0-3 个上限。其他类别交给独立提取任务，不重复创建。纯声音系统标明无实体，不虚构视觉形象。不要改写剧本。`
  return ['characters', 'props'].includes(target) ? '动物、异兽、神兽、怪物由动物任务提取；飞船、车辆、大炮、机甲等由物品任务提取；系统化身、穿越系统、面板由系统任务提取。本次不要将它们重复创建为普通角色或小道具。按原文提取全部需要固定外观的本类别资产，不适用旧版前三个/0-3个上限。同名仅为候选，主体身份与状态均相同才能复用。' : ''
}

export function assetMentionHeader(prompt: string, names: string[]): string {
  const missing = [...new Set(names.filter(Boolean))].filter(name => !new RegExp(`@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s、，,；;｜|。！？：:])`, 'u').test(prompt))
  if (!missing.length) return prompt
  const lines = prompt.split('\n')
  const references = `资产引用：${missing.map(name => `@${name}`).join('、')}`
  const blockingIndex = lines.findIndex(line => /^(?:画面调度|Blocking|画面演出|화면 연출)\s*[：:]/i.test(line.trim()))
  if (blockingIndex >= 0) lines[blockingIndex] += `；${references}`
  else lines.splice(1, 0, `画面调度：${references}`)
  return lines.join('\n')
}
