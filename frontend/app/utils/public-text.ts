/**
 * 用户可见文本统一净化：AI 回执、岗位记录和审核意见中可能残留内部阶段代号，
 * 展示层统一替换为业务名称，避免把实现术语暴露给操作者。
 */
export function toPublicText(value: unknown): string {
  const source = value == null ? '' : String(value)
  return source
    .replace(/\bD0\b/g, '导演剧本方案')
    .replace(/\bD1\b/g, '导演拍摄方案')
    .replace(/\bV3\b/g, '分镜计划流程')
}
