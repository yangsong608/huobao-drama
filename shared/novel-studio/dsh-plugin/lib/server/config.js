export function scenesPerChapter() {
  const value = Number(process.env.SCENES_PER_CHAPTER ?? 3)
  if (!Number.isSafeInteger(value) || value < 1) {
    throw Object.assign(new Error('SCENES_PER_CHAPTER 必须是正整数'), {
      status: 503,
    })
  }
  return value
}
