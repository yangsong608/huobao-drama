export async function watchAsyncResult(check, attempts = 60, interval = 4000) {
  for (let index = 0; index < attempts; index++) {
    await new Promise(resolve => setTimeout(resolve, interval))
    if (await check()) return true
  }
  return false
}
