/**
 * Electron 主进程 — 桌面壳
 *
 * 职责：显示启动页 → 读存储配置 / 取空闲端口 → 准备数据与 workspace →
 * utilityProcess.fork 拉起后端 → 有截止时间的健康检查 → 窗口切入应用页面。
 * 后端与窗口同源（http://127.0.0.1:<port>），前端全部相对路径，无 CORS 问题。
 *
 * 后端可重启（startBackend）：存储位置迁移 = 停后端 → 搬文件 → 换 currentDataDir →
 * 重启后端（见 migrate.ts）；backendRestarting 期间抑制「异常退出」弹窗。
 */
import { app, BrowserWindow, dialog, ipcMain, screen, shell, utilityProcess } from 'electron'
import type { UtilityProcess } from 'electron'
import * as net from 'net'
import * as fs from 'fs'
import * as fsp from 'fs/promises'
import * as path from 'path'
import { registerMigrationIpc } from './migrate'
import { registerUpdater, markQuitting } from './updater'
import { createStartupLog, redactStartupLog, waitForBackend } from './startup'
import { resolveRuntimeResources } from './runtime-resources'
import { migrateBuiltinKnowledgeAssignments, migrateLegacyAudioInstructions, migrateLegacyBuiltinFiles } from './workspace-template'
import { syncPreservedWorkspace } from './workspace-preservation'
import { registerRecovery } from './recovery'

// 主进程打 CJS 产物，__dirname 天然可用（import.meta.url 在 CJS 下为 undefined）
declare const __dirname: string
// desktop/dist → desktop 根
const DESKTOP_ROOT = path.resolve(__dirname, '..')
// dev 模式下仓库各目录
const REPO_ROOT = path.resolve(DESKTOP_ROOT, '..')
const BACKEND_BUNDLE = path.join(DESKTOP_ROOT, 'build', 'backend.mjs')
let backendBundle = BACKEND_BUNDLE
let runtimeResourcesDir = ''

/** workspace 模板版本：内置模板更新时递增，触发向用户目录补缺失文件 */
const TEMPLATE_VERSION = '23'
const STORAGE_CONFIG_FILE = 'storage-config.json'

let mainWindow: BrowserWindow | null = null
let backend: UtilityProcess | null = null
let quitting = false
let backendRestarting = false
let backendPort = 0
let currentDataDir = ''
let backendReady = false
let fatalReported = false
let backendStartupTail = ''

// userData 显式按模式区分：打包版 / dev 版互不干扰（数据库、上传文件、单实例锁均隔离），
// 不依赖 package.json 命名（打包后与 dev 同名会导致单实例锁误杀）
const explicitUserData = process.env.HUOBAO_USER_DATA_DIR
if (explicitUserData && !path.isAbsolute(explicitUserData)) throw new Error('HUOBAO_USER_DATA_DIR must be an absolute path')
const userDataDir = explicitUserData || path.join(
  app.getPath('appData'),
  app.isPackaged ? 'HuobaoDrama' : 'HuobaoDrama-Dev',
)
try {
  fs.mkdirSync(userDataDir, { recursive: true })
  app.setPath('userData', userDataDir)
} catch (error) {
  dialog.showErrorBox('火宝短剧启动失败', `无法准备用户目录：${userDataDir}\n${(error as Error).message}`)
  app.exit(1)
}

const startupLog = createStartupLog(path.join(app.getPath('userData'), 'logs'))
startupLog.write(`launch version=${app.getVersion()} platform=${process.platform} arch=${process.arch} electron=${process.versions.electron} pid=${process.pid}`)

function failStartup(error: unknown) {
  if (fatalReported || quitting) return
  fatalReported = true
  const message = redactStartupLog(error instanceof Error ? error.message : error)
  startupLog.write(`fatal: ${error instanceof Error ? error.stack : error}`)
  showMainWindow()
  dialog.showErrorBox('火宝短剧启动失败', `${message}\n\n启动日志：${startupLog.file}\n请将此日志发给技术支持，无需删除项目数据。`)
  app.quit()
}
process.on('uncaughtException', failStartup)
process.on('unhandledRejection', failStartup)
app.on('child-process-gone', (_event, details) => {
  startupLog.write(`child-process-gone: ${JSON.stringify(details)}`)
})

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

// 从终端启动时若父进程管道关闭（如 `| head` 退出/终端关闭），转发后端日志会写出
// EPIPE 且属于异步回调抛出，try/catch 拦不住，会弹 "write EPIPE" 未捕获异常框
process.stdout.on('error', () => {})
process.stderr.on('error', () => {})

if (!app.requestSingleInstanceLock()) {
  // 双开会抢 SQLite 写锁；让已有实例聚焦窗口即可
  startupLog.write('second launch: handing off to existing instance')
  app.quit()
} else {
  app.on('second-instance', () => {
    startupLog.write('second-instance: showing existing window')
    showMainWindow()
  })
  app.on('activate', showMainWindow)
  // utilityProcess 要求 app ready 之后才能创建
  app.whenReady().then(bootstrap).catch(failStartup)
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo
      srv.close(() => resolve(addr.port))
    })
    srv.on('error', reject)
  })
}

async function waitHealthy(port: number, timeoutMs = 60_000): Promise<void> {
  await waitForBackend(port, timeoutMs, () => quitting || fatalReported)
  backendReady = true
}

// ---- 存储配置（userData/storage-config.json，必须在数据目录之外） ----

function storageConfigPath(): string {
  return path.join(app.getPath('userData'), STORAGE_CONFIG_FILE)
}

/**
 * 读存储配置，返回当前数据目录。容错链：文件不存在→默认；解析失败/非法→warn+默认
 * （不改写坏文件，保留现场）；目录创建失败（盘不在/权限）→warn+默认。永不阻断启动。
 */
function loadStorageConfig(): string {
  const fallback = path.join(app.getPath('userData'), 'data')
  const file = storageConfigPath()
  if (!fs.existsSync(file)) return fallback
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    const dir = parsed?.dataDir
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new Error('dataDir 非绝对路径')
    fs.mkdirSync(dir, { recursive: true })
    return dir
  } catch (err) {
    console.warn(`[main] ${STORAGE_CONFIG_FILE} 读取失败，回退默认数据目录: ${(err as Error).message}`)
    return fallback
  }
}

/** 原子写存储配置（tmp + rename）；仅迁移成功路径调用 */
export function writeStorageConfig(dataDir: string): void {
  const file = storageConfigPath()
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, dataDir }, null, 2))
  fs.renameSync(tmp, file)
}

/** win32 路径比较统一小写 */
export function normCase(p: string): string {
  return process.platform === 'win32' ? p.toLowerCase() : p
}

// ---- workspace 模板 ----

/**
 * workspace 模板拷贝（copy-once + 版本标记）：
 * - 目标无版本标记（首启动）或版本较旧 → 只补缺失文件，永不覆盖用户编辑
 * - 版本一致 → 跳过
 * 例外：prompts/ 随版本升级强制覆盖——prompt 与代码内 DEFAULT_PROMPTS 同源迭代
 * （设置页有「恢复默认」，且编辑场景少）；skills/ 保持只增不覆盖（可能有用户新建）
 */
function syncWorkspaceTemplate(templateDir: string, destDir: string): string[] {
  const marker = path.join(destDir, '.template-version')
  if (!(fs.existsSync(marker) && fs.readFileSync(marker, 'utf8').trim() === TEMPLATE_VERSION)) {
    syncPreservedWorkspace(templateDir, destDir)
    fs.writeFileSync(marker, TEMPLATE_VERSION)
  }
  // 版本号不变时也要清理存量旧音频指令并升级未编辑过的内置技能
  const changed = migrateLegacyBuiltinFiles(destDir, templateDir)
  changed.push(...migrateBuiltinKnowledgeAssignments(destDir, templateDir))
  changed.push(...migrateLegacyAudioInstructions(destDir))
  return changed
}

function resolveResourceDir(): string {
  // 打包后在 resources/（extraResources）；dev 直指仓库目录
  return app.isPackaged ? process.resourcesPath : REPO_ROOT
}

// ---- 后端进程（可重启） ----

/** 停后端并等待退出（kill 后等 exit 事件，5s 超时补刀）；置 backendRestarting 抑制致命弹窗 */
function stopBackend(): Promise<void> {
  return new Promise((resolve) => {
    const cur = backend
    if (!cur) return resolve()
    backendRestarting = true
    const timer = setTimeout(() => cur.kill(), 5000)
    cur.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    cur.kill()
  })
}

function startBackend(): void {
  backendReady = false
  backendStartupTail = ''
  const resources = runtimeResourcesDir || resolveResourceDir()
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(backendPort),
    HOST: '127.0.0.1',
    HUOBAO_DESKTOP: '1',
    // 数据目录单一来源：重启/迁移后只需改 currentDataDir
    HUOBAO_DATA_DIR: currentDataDir,
    SQLITE_PATH: path.join(currentDataDir, 'huobao.sqlite3'),
    WORKSPACE_PATH: currentWorkspaceDir,
    HUOBAO_WORKSPACE_TEMPLATE: app.isPackaged ? path.join(resources, 'workspace-template') : currentWorkspaceDir,
    FRONTEND_DIST: currentFrontendDist,
    HUOBAO_NOVEL_STUDIO_BUNDLE: app.isPackaged ? path.join(resources, 'novel-studio') : path.resolve(app.getAppPath(), '../shared/novel-studio'),
  }
  if (app.isPackaged) {
    const exe = process.platform === 'win32' ? '.exe' : ''
    env.FFMPEG_BIN = path.join(resources, 'bin', `ffmpeg${exe}`)
    env.FFPROBE_BIN = path.join(resources, 'bin', `ffprobe${exe}`)
  }

  backend = utilityProcess.fork(backendBundle, [], {
    env,
    serviceName: 'huobao-backend',
    stdio: 'pipe',
    cwd: currentDataDir,
  })
  const child = backend
  startupLog.write(`backend forked from ${backendBundle}`)
  child.on('spawn', () => startupLog.write(`backend spawned pid=${child.pid}`))
  child.stdout?.on('data', chunk => {
    process.stdout.write(`[backend] ${chunk}`)
    if (!backendReady) startupLog.write(`[backend] ${chunk}`)
  })
  child.stderr?.on('data', chunk => {
    process.stderr.write(`[backend] ${chunk}`)
    if (!backendReady) {
      const safe = redactStartupLog(String(chunk))
      backendStartupTail = (backendStartupTail + safe).slice(-3000)
      startupLog.write(`[backend stderr] ${safe}`)
    }
  })
  child.on('exit', code => {
    if (backend === child) backend = null
    startupLog.write(`backend exited code=${code} restarting=${backendRestarting}`)
    // 迁移/重启期间的退出是预期行为，由调用方接管
    if (!quitting && !backendRestarting) {
      failStartup(new Error(`后台服务异常退出（code ${code}）。${backendStartupTail ? '\n' + backendStartupTail : ''}`))
    }
  })
}

// ---- 窗口 ----

/**
 * 高分辨率 / 27 寸以上大屏自适应。
 * 界面字号是硬编码 px，系统缩放为 100% 的高 DPI 屏上会显得极小。
 * Electron 默认 zoomFactor=1，这里按主显示器逻辑宽度设置缩放：
 * 逻辑宽度越大（高分辨率屏），放大越多；小屏保持 1 不受影响。
 * 用 workArea 的逻辑像素宽度而非物理像素，避免与 Windows 系统缩放叠加放大两次。
 * 用户可用 Ctrl/Cmd + 0 恢复此默认值，或 + / - 手动微调（Electron 原生支持）。
 */
function resolveUiZoomFactor(): number {
  try {
    const display = screen.getPrimaryDisplay()
    const width = display.workAreaSize.width
    // 逻辑宽度 <= 1200：普通屏，保持 1；之后每档递增，封顶 1.5 防止布局过松。
    if (width >= 3000) return 1.5
    if (width >= 2560) return 1.35
    if (width >= 2200) return 1.25
    if (width >= 1920) return 1.15
    if (width >= 1600) return 1.1
    return 1
  } catch {
    return 1
  }
}

function createWindow() {
  const zoomFactor = resolveUiZoomFactor()
  // 大屏用更大的初始窗口（不超过可用工作区），避免 27 寸屏只占一小块。
  let initialWidth = 1440
  let initialHeight = 900
  try {
    const work = screen.getPrimaryDisplay().workAreaSize
    initialWidth = Math.min(Math.max(1440, Math.floor(work.width * 0.9)), work.width)
    initialHeight = Math.min(Math.max(900, Math.floor(work.height * 0.9)), work.height)
  } catch { /* 保留默认窗口尺寸 */ }
  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    title: '火宝短剧',
    show: true,
    backgroundColor: '#f6f7fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  })
  try { mainWindow.webContents.setZoomFactor(zoomFactor) } catch { /* 缩放设置失败不影响启动 */ }
  startupLog.write(`ui zoomFactor=${zoomFactor} (logicalWidth=${screen.getPrimaryDisplay()?.workAreaSize?.width ?? 'n/a'})`)
  mainWindow.once('ready-to-show', showMainWindow)
  mainWindow.webContents.on('render-process-gone', (_event, details) => failStartup(new Error(`界面进程退出：${details.reason} (${details.exitCode})`)))
  mainWindow.webContents.on('unresponsive', () => startupLog.write('renderer unresponsive'))
  // 页面标题自带产品名，避免文件路径兜底标题
  mainWindow.on('page-title-updated', e => e.preventDefault())
  mainWindow.on('closed', () => { mainWindow = null })
  // 外链一律交给系统浏览器：应用内不弹新窗（如设置页「前往 api.firemux.cn 获取 Key」）
  const isAppUrl = (url: string) => {
    try { return new URL(url).origin === `http://127.0.0.1:${backendPort}` } catch { return false }
  }
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !isAppUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // 主窗口意外导航到外部地址时同样拦下并转浏览器
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (isAppUrl(url)) return
    e.preventDefault()
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })
  return mainWindow.loadFile(path.join(__dirname, 'starting.html'))
}

// ---- 启动 ----

let currentWorkspaceDir = ''
let currentFrontendDist = ''
const recovery = registerRecovery({ root: userDataDir, version: app.getVersion(), dataDir: () => currentDataDir,
  workspaceDir: () => currentWorkspaceDir, stop: stopBackend, start: startBackend,
  healthy: () => waitHealthy(backendPort), resumed: () => { backendRestarting = false },
  ...(app.isPackaged && process.platform === 'win32' ? { applicationDir: path.dirname(process.execPath), executableName: path.basename(process.execPath) } : {}) })

async function bootstrap() {
  try {
    await createWindow()
    if (quitting) return
    backendPort = await getFreePort()
    const userData = app.getPath('userData')
    startupLog.write(`port=${backendPort} userData=${userData}`)

    // 存储配置最先读（决定数据目录）；配置损坏时回退默认且不阻断启动
    currentDataDir = loadStorageConfig()
    fs.mkdirSync(currentDataDir, { recursive: true })

    const resources = resolveResourceDir()
    runtimeResourcesDir = app.isPackaged
      ? await resolveRuntimeResources(resources, {
        platform: process.platform,
        version: app.getVersion(),
        userDataDir: userData,
        programDataDir: process.env.ProgramData,
        log: message => startupLog.write(message),
      })
      : resources
    if (app.isPackaged) backendBundle = path.join(runtimeResourcesDir, 'app.asar', 'build', 'backend.mjs')
    const templateDir = app.isPackaged
      ? path.join(runtimeResourcesDir, 'workspace-template')
      : path.join(REPO_ROOT, 'backend', 'workspace')
    currentWorkspaceDir = app.isPackaged
      ? path.join(userData, 'workspace')
      : templateDir
    startupLog.write('preparing workspace')
    if (app.isPackaged) {
      recovery.recoverInterrupted()
      const versionMarker = path.join(userData, '.last-started-version')
      const previousVersion = fs.existsSync(versionMarker) ? fs.readFileSync(versionMarker, 'utf8').trim() : ''
      if (previousVersion !== app.getVersion() && fs.existsSync(path.join(currentDataDir, 'huobao.sqlite3')) && fs.existsSync(currentWorkspaceDir)) recovery.snapshotOffline()
      const migrated = syncWorkspaceTemplate(templateDir, currentWorkspaceDir)
      if (migrated.length) startupLog.write(`workspace legacy audio prompt migrated: ${migrated.length} file(s)`)
    }

    currentFrontendDist = app.isPackaged
      ? path.join(runtimeResourcesDir, 'frontend')
      : path.join(REPO_ROOT, 'frontend', '.output', 'public')

    if (!fs.existsSync(backendBundle)) throw new Error('安装资源缺失：build/backend.mjs')
    if (!fs.existsSync(path.join(currentFrontendDist, 'index.html'))) throw new Error('安装资源缺失：frontend/index.html')
    if (quitting) return
    startBackend()
    await waitHealthy(backendPort)
    if (quitting || fatalReported || !mainWindow || mainWindow.isDestroyed()) return
    backendReady = true
    startupLog.write('backend healthy, loading application')
    await mainWindow.loadURL(`http://127.0.0.1:${backendPort}`)
    // 导航后重放一次缩放，防止某些 Electron 版本在 loadURL 时重置 zoomFactor
    try { mainWindow.webContents.setZoomFactor(resolveUiZoomFactor()) } catch { /* ignore */ }
    showMainWindow()
    startupLog.write('application loaded')
    if (app.isPackaged) fs.writeFileSync(path.join(userData, '.last-started-version'), app.getVersion())
  } catch (err) {
    failStartup(err)
  }
}

// ---- IPC：存储位置 ----

/** 可写探针 */
async function assertWritable(dir: string): Promise<void> {
  const probe = path.join(dir, `.huobao-probe-${Date.now()}`)
  await fsp.writeFile(probe, 'probe')
  await fsp.rm(probe)
}

ipcMain.handle('huobao:pick-directory', async (_event, options?: { forProject?: boolean }) => {
  if (!mainWindow) return { ok: false, error: '窗口未就绪' }
  const forProject = options?.forProject === true
  const res = await dialog.showOpenDialog(mainWindow, {
    title: forProject ? '选择项目媒体存储目录' : '选择数据存储目录',
    properties: ['openDirectory', 'createDirectory'],
  })
  if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true }
  const target = path.resolve(res.filePaths[0])

  // 项目媒体目录允许放在数据目录内外（例如外置硬盘）；只做可写校验。
  // 全局数据目录迁移仍保留「不能互相包含」的约束，避免迁移把自己搬进去。
  if (!forProject) {
    const a = normCase(path.resolve(currentDataDir))
    const b = normCase(target)
    if (b === a) return { ok: false, error: '不能选择当前数据目录' }
    if (b.startsWith(a + path.sep)) return { ok: false, error: '目标目录在当前数据目录内部' }
    if (a.startsWith(b + path.sep)) return { ok: false, error: '目标目录是当前数据目录的上级目录' }
  } else if (target === path.parse(target).root) {
    return { ok: false, error: '不能选择磁盘根目录' }
  }
  try {
    await assertWritable(target)
  } catch {
    return { ok: false, error: '目标目录不可写' }
  }

  let freeBytes: number | null = null
  try {
    const st = await fsp.statfs(target)
    freeBytes = st.bavail * st.bsize
  } catch { /* statfs 不可用时跳过剩余空间展示 */ }
  return { ok: true, path: target, freeBytes }
})

// 存储迁移 IPC（校验/搬移/重启序列见 migrate.ts）
const migrationDeps = {
  getWindow: () => mainWindow,
  getDataDir: () => currentDataDir,
  setDataDir: (d: string) => { currentDataDir = d },
  getPort: () => backendPort,
  isBackendAlive: () => backend !== null,
  stopBackend,
  startBackend,
  waitHealthy,
  markRestartingFalse: () => { backendRestarting = false },
  writeConfig: writeStorageConfig,
  configPath: storageConfigPath,
  normCase,
}
registerMigrationIpc(migrationDeps)
registerUpdater(() => mainWindow, recovery.beforeUpgrade)

app.on('before-quit', () => {
  quitting = true
  markQuitting()
  backend?.kill()
})

app.on('window-all-closed', () => {
  app.quit()
})
