import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { ComboRow, FiveHour, ModelRow, Sort, Summary, TaskRow, Usage } from '../types'

const PANE = 'token-meter'
const TITLE = 'Token & hạn mức'
const STORE_WARNED = 'warned'
/** Số hạn mức dùng chung cho MỌI phiên và mọi bản mod trên máy (bản đang sửa và bản cài có hai kho
 *  `$.store` riêng — kho riêng từng làm hai nhóm phiên hiện hai số khác nhau). */
const LIMITS_FILE = 'token-meter/limits.json'
const WARN_STEPS = [70, 90, 100]
const POLL_MS = 60_000
const HOUR = 3_600_000

const summary = atom({ plugin: 'token-meter', key: 'summary' } as const, null, { shape: 'summary-1' })
const fiveHour = atom({ plugin: 'token-meter', key: 'fiveHour' } as const, null, { shape: 'five-hour-1' })
const sevenDay = atom({ plugin: 'token-meter', key: 'sevenDay' } as const, null, { shape: 'seven-day-1' })
const lastError = atom({ plugin: 'token-meter', key: 'error' } as const, null)
const sortBy = atom({ plugin: 'token-meter', key: 'sort' } as const, 'recent')

let sending = false

async function desktopSession($: EngineInterface) {
  const info = await $.session.info()
  if (info.platform !== 'macos' || info.isHosted || info.isWorkspaceRemote) return null
  const id = await $.session.id()
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) return null
  const root = await claudeDir($)
  const prefix = `${root}/projects/`
  const path = info.transcriptPath
  if (!root || !path.startsWith(prefix) || !path.endsWith(`/${id}.jsonl`)) return null
  if (path.slice(prefix.length).split('/').length !== 2) return null
  return { id, path, status: info.state?.status }
}

type HistoryItem = { id: string; title: string; profile: string; path: string; last: number; accounts?: string[] }
let historyPage = 0
let historyQuery = ''
const pageSize = 8
/** Màu tên phiên đang mở ở cửa sổ này: cam Claude của theme. */
const CURRENT_COLOR = 'claude'
const SIDE_COLORS = { here: '#5B8DEF', there: '#D97757', both: '#8B8D98' } as const
/** Màu cho từng tài khoản theo thứ tự trong danh sách (tài khoản của cửa sổ này luôn đứng đầu). */
const ACCOUNT_COLORS = ['#5B8DEF', '#D97757', '#3FB68B', '#B27CE0', '#E0B04F', '#4FB6C9']
/** Phiên có hoạt động ở cửa sổ kia trong khoảng này thì có thể vẫn đang mở bên đó. */
const OPEN_ELSEWHERE_MS = 5 * 60_000

/** Danh sách tài khoản của nút Chuyển tài khoản đang xổ xuống hay không. */
let switchOpen = false
/** Tab của panel: số liệu của tài khoản đang dùng, hay danh sách phiên của mọi tài khoản. */
let panelTab: 'usage' | 'sessions' = 'usage'
/** Lọc tab Phiên theo một tài khoản (id tài khoản); null là tất cả. */
let sessionsAccount: string | null = null

const sideName = (side: Side | undefined) =>
  side?.label || (side?.account ? `tài khoản ${side.account.slice(0, 8)}` : 'tài khoản kia')

/** Mọi phiên của cả hai tài khoản, mới nhất trước; panel hiện vài phiên đầu, màn Lịch sử hiện hết. */
let allSessions: HistoryItem[] = []

type PlanSample = { t: number; fh?: number; sd?: number }
type Side = { account: string; label: string; plan?: PlanSample | null; profile?: string; here?: boolean }
/** Mọi tài khoản trên máy (mỗi hồ sơ Claude Desktop một tài khoản), tài khoản của cửa sổ này đứng đầu. */
let accountsList: Side[] = []
const accountColor = (account: string) => {
  const index = accountsList.findIndex(acc => acc.account === account)
  return ACCOUNT_COLORS[(index < 0 ? 1 : index) % ACCOUNT_COLORS.length] ?? SIDE_COLORS.there
}

/**
 * Số hạn mức app đã lưu cho tài khoản này (đúng số thẻ hạn mức của app, có ngay khi mở phiên).
 * App không lưu giờ reset: giữ giờ reset đang biết nếu cửa sổ đó chưa qua lúc lấy mẫu.
 */
async function takePlanSample($: EngineInterface, plan: PlanSample | null | undefined) {
  if (!plan?.t) return
  const keep = (r: FiveHour | null) => (r?.resetsAt && Date.parse(r.resetsAt) > plan.t ? r.resetsAt : undefined)
  const shownFive = await read($, fiveHour)
  const shownWeek = await read($, sevenDay)
  await syncLimits($, {
    fiveHour: plan.fh === undefined ? null : { percentUsed: plan.fh, resetsAt: keep(shownFive), readAt: plan.t },
    sevenDay: plan.sd === undefined ? null : { percentUsed: plan.sd, resetsAt: keep(shownWeek), readAt: plan.t },
  })
}
/** Tài khoản của cửa sổ này và của cửa sổ kia, kèm tên hiển thị (email) nếu bên đó đã ghi. */
let sides: { here?: Side; there?: Side } = {}

/**
 * Ghi "phiên này thuộc tài khoản này từ bây giờ" mỗi khi người dùng gửi câu lệnh. scan.py dùng nó để
 * chia câu trả lời của phiên dùng chung hai tài khoản đúng cho tài khoản đã trả lời.
 */
async function markOwner($: EngineInterface) {
  const account = await accountId($)
  const dir = await claudeDir($)
  if (!account || !dir) return
  const session = await $.session.id()
  const path = `${dir}/token-meter/owners.jsonl`
  let lines: string[] = []
  try {
    lines = (await $.fs.read(path)).split('\n').filter(Boolean)
  } catch {
    // chưa có file
  }
  // Bỏ ghi chép trùng tài khoản liên tiếp của cùng phiên; giữ tối đa 5.000 dòng gần nhất.
  const last = [...lines].reverse().find(line => line.includes(`"s":"${session}"`))
  if (last && last.includes(`"a":"${account}"`)) return
  lines.push(JSON.stringify({ s: session, a: account, t: await $.clock.now() }))
  try {
    await $.fs.write(path, `${lines.slice(-5000).join('\n')}\n`)
  } catch {
    // lần sau ghi lại
  }
}

/** Ghi email của tài khoản đang chạy vào accounts.json để cửa sổ kia hiện được tên tài khoản này. */
async function rememberAccount($: EngineInterface) {
  const account = await accountId($)
  const email = await $.env.get('CLAUDE_CODE_USER_EMAIL')
  const dir = await claudeDir($)
  if (!account || !email || !dir) return
  const path = `${dir}/token-meter/accounts.json`
  let known: Record<string, string> = {}
  try {
    known = JSON.parse(await $.fs.read(path)) as Record<string, string>
  } catch {
    // chưa có file
  }
  if (known[account] === email) return
  try {
    await $.fs.write(path, JSON.stringify({ ...known, [account]: email }))
  } catch {
    // lần sau ghi lại
  }
}

async function loadSessions($: EngineInterface, id: string, quiet: boolean) {
  try {
    const root = await claudeDir($)
    const python = await findPython($)
    const result = await $.process.run([
      ...python, '-I', `${$.plugin.root}/scripts/history.py`, `${root}/projects`, id, (await accountId($)) ?? '',
    ], { timeoutMs: 30_000 })
    const data = JSON.parse(result.stdout) as {
      rows?: HistoryItem[]
      error?: string
      here?: Side
      there?: Side
      accounts?: Side[]
    }
    if (!data.rows) {
      if (!quiet) $.ui.toast(data.error ?? 'Không đọc được lịch sử.')
      return false
    }
    await takePlanSample($, data.here?.plan)
    const next = { here: data.here, there: data.there }
    const nextAccounts = data.accounts ?? [data.here, data.there].filter((x): x is Side => !!x?.account)
    if (
      JSON.stringify(data.rows) !== JSON.stringify(allSessions) ||
      JSON.stringify(next) !== JSON.stringify(sides) ||
      JSON.stringify(nextAccounts) !== JSON.stringify(accountsList)
    ) {
      allSessions = data.rows
      sides = next
      accountsList = nextAccounts
      bump($)
    }
    return true
  } catch {
    if (!quiet) $.ui.toast('Không đọc được danh sách phiên trên máy.')
    return false
  }
}

/** Đang đọc danh sách phiên lần đầu (chưa có gì để hiện). */
let sessionsLoading = false

/**
 * Mở tab Phiên ngay bằng danh sách đã có (đọc nền theo nhịp quét log), rồi đọc lại ở nền:
 * không bắt người dùng chờ history.py mỗi lần bấm tab.
 */
async function showHistory($: EngineInterface, id: string) {
  panelTab = 'sessions'
  historyQuery = ''
  historyPage = 0
  sessionsLoading = allSessions.length === 0
  bump($)
  try {
    await loadSessions($, id, !sessionsLoading)
  } finally {
    if (sessionsLoading) {
      sessionsLoading = false
      bump($)
    }
  }
}

/** Nút ↻ của tab Phiên: đọc lại ngay, báo lỗi nếu có. */
async function reloadSessions($: EngineInterface, id: string) {
  if (await loadSessions($, id, false)) $.ui.toast('Đã đọc lại danh sách phiên.')
}

/** Đọc lại danh sách phiên cùng nhịp quét log, không báo lỗi (chạy nền). */
async function refreshSessions($: EngineInterface) {
  const local = await desktopSession($).catch(() => null)
  if (local) await loadSessions($, local.id, true)
}

/** Từ mức này panel nhắc /compact trước khi mở phiên ở tài khoản kia (bộ nhớ đệm gắn với từng tài khoản). */
const COMPACT_MIN_TOKENS = 40_000

/** Số token ngữ cảnh của phiên đang mở, cập nhật sau mỗi câu trả lời. */
let contextTokens = 0

/** Mức dùng cao nhất trong hai cửa sổ 5 giờ và tuần; undefined khi chưa có số. */
const worst = (acc?: Side) => {
  const xs = [acc?.plan?.fh, acc?.plan?.sd].filter((x): x is number => x !== undefined)
  return xs.length ? Math.round(Math.max(...xs)) : undefined
}
/** Từ mức này coi tài khoản là sắp hết: không gợi ý chuyển sang, tô cảnh báo. */
const HOT_PERCENT = 90
const level = (acc?: Side) => {
  const w = worst(acc)
  return w === undefined ? 'unknown' : w >= HOT_PERCENT ? 'hot' : w >= 70 ? 'warm' : 'ok'
}
const accountLevelColor = (acc?: Side) => ({ hot: 'error', warm: 'warning' } as Record<string, string>)[level(acc)]
const usageText = (acc?: Side) =>
  [acc?.plan?.fh === undefined ? '' : `5h ${Math.round(acc.plan.fh)}%`, acc?.plan?.sd === undefined ? '' : `tuần ${Math.round(acc.plan.sd)}%`]
    .filter(Boolean)
    .join(' · ')
/** Tài khoản còn dư nhiều nhất đứng đầu; chưa có số xếp cuối. */
const rankAccounts = (list: Side[]) => [...list].sort((a, b) => (worst(a) ?? 101) - (worst(b) ?? 101))

/** Thu gọn ngữ cảnh trước khi chuyển phiên để tài khoản mới không phải đọc lại cả ngữ cảnh dài. */
async function compactFirst($: EngineInterface) {
  $.ui.toast('Đang thu gọn ngữ cảnh…', { timeoutMs: 8_000 })
  try {
    const result = await $.session.compact({})
    if (result && 'skip' in result && result.skip) $.ui.toast(`Không thu gọn: ${result.skip}`)
    else $.ui.toast('Đã thu gọn. Giờ chuyển phiên sẽ nhẹ hơn.')
  } catch {
    $.ui.toast('Chưa thu gọn được lúc này. Gõ /compact trong ô chat.')
  }
}

const SWIFT_MESSAGES: Record<string, string> = {
  COUNT: 'Không đọc được các bản Claude đang chạy trên máy.',
  FOCUS: 'Không xác định được cửa sổ nguồn. Bấm lại từ cửa sổ đang dùng.',
  PROFILE: 'Không mở được hồ sơ Claude của tài khoản đó.',
  MISSING: 'Chưa tìm thấy file lịch sử của phiên này.',
  'ERROR -1743': 'macOS từ chối quyền Tự động hóa tới Claude.',
  LAUNCHED: 'Đã mở Claude của tài khoản đó.',
  BEHIND: 'Cửa sổ đã mở nhưng nằm sau cửa sổ này vì macOS chặn. Bấm Cmd+Tab để sang, hoặc bật quyền Trợ năng cho Claude (Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng) để mod tự đưa lên.',
  LAUNCHED_BEHIND: 'Đã mở Claude của tài khoản đó. Cửa sổ đã mở nhưng nằm sau cửa sổ này vì macOS chặn. Bấm Cmd+Tab để sang, hoặc bật quyền Trợ năng cho Claude (Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng) để mod tự đưa lên.',
  SENT: 'Đã gửi yêu cầu mở phiên. Kiểm tra tài khoản và phiên ở cửa sổ đích.',
  LAUNCHED_SENT: 'Đã mở Claude của tài khoản đó và chuyển phiên sang.',
}

/** Nơi phát hành: plugin.json trên nhánh main của repo GitHub. */
const RELEASE_MARKETPLACE = 'claude-token-meter'
const RELEASE_MANIFEST = 'https://raw.githubusercontent.com/Duyhieu1017/claude-token-meter/main/.claude-plugin/plugin.json'
/** Kiểm tra bản mới mỗi 6 giờ (và lúc mở phiên). */
const UPDATE_CHECK_MS = 6 * 60 * 60_000

/** Bản trên GitHub mới hơn bản đang chạy; null khi không có hoặc chưa kiểm tra được. */
let newerVersion: string | null = null
let updating = false

/** So hai bản dạng 0.8.0 / 0.8.0-beta.3: >0 khi a mới hơn b. Bản chính thức mới hơn bản beta cùng số. */
export function compareVersions(a: string, b: string) {
  const parse = (v: string) => {
    const [core = '', pre] = v.trim().split('-', 2)
    return { nums: core.split('.').map(n => Number.parseInt(n, 10) || 0), pre }
  }
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0)
    if (d) return d
  }
  if (x.pre === y.pre) return 0
  if (!x.pre) return 1
  if (!y.pre) return -1
  const n = (p: string) => Number.parseInt(p.split('.').pop() ?? '', 10)
  const [pa, pb] = [n(x.pre), n(y.pre)]
  return Number.isNaN(pa) || Number.isNaN(pb) ? x.pre.localeCompare(y.pre) : pa - pb
}

/** Plugin cài từ marketplace nằm ở .../plugins/cache/<marketplace>/<plugin>/<bản>; bản chạy thử từ thư mục khác thì không cập nhật. */
function installedFrom($: EngineInterface) {
  const parts = $.plugin.root.replace(/\\/g, '/').split('/')
  const i = parts.lastIndexOf('cache')
  return i >= 0 && parts[i - 1] === 'plugins' ? parts[i + 1] : undefined
}

async function localVersion($: EngineInterface) {
  const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version?: string }
  return manifest.version ?? '0.0.0'
}

/** Chỉ đọc plugin.json công khai trên GitHub (GET, không gửi dữ liệu gì của máy). */
async function checkForUpdate($: EngineInterface) {
  if (installedFrom($) !== RELEASE_MARKETPLACE) return
  try {
    const res = await $.http.fetch(RELEASE_MANIFEST, { timeoutMs: 10_000 })
    if (!res.ok) return
    const remote = (JSON.parse(res.text) as { version?: string }).version
    const next = remote && compareVersions(remote, await localVersion($)) > 0 ? remote : null
    if (next !== newerVersion) {
      newerVersion = next
      bump($)
    }
  } catch {
    // Mất mạng hay GitHub lỗi: thử lại lần sau, không báo.
  }
}

/** Đường dẫn chương trình claude đang chạy phiên này (app desktop không để claude trong PATH). */
async function claudeBinary($: EngineInterface) {
  const pid = (await $.process.hookEnv()).CLAUDE_PID
  if (pid && /^\d+$/.test(pid)) {
    const ps = await $.process.run(['ps', '-o', 'comm=', '-p', pid]).catch(() => null)
    const path = ps?.stdout.trim()
    if (ps?.exitCode === 0 && path?.startsWith('/')) return path
  }
  return 'claude'
}

async function runUpdate($: EngineInterface) {
  if (updating || !newerVersion) return
  updating = true
  bump($)
  const target = newerVersion
  try {
    const claude = await claudeBinary($)
    // Đọc lại danh mục của marketplace trước, rồi mới cập nhật plugin.
    await $.process.run([claude, 'plugin', 'marketplace', 'update', RELEASE_MARKETPLACE], { timeoutMs: 120_000 })
    const result = await $.process.run([claude, 'plugin', 'update', `token-meter@${RELEASE_MARKETPLACE}`], { timeoutMs: 120_000 })
    if (result.exitCode === 0) {
      newerVersion = null
      $.ui.toast(`Đã tải bản ${target}. Mở phiên mới để dùng bản này.`, { timeoutMs: 15_000 })
    } else {
      $.ui.toast(`Chưa cập nhật được. Chạy trong terminal: claude plugin update token-meter@${RELEASE_MARKETPLACE}`, { timeoutMs: 20_000 })
    }
  } catch {
    $.ui.toast(`Chưa cập nhật được. Chạy trong terminal: claude plugin update token-meter@${RELEASE_MARKETPLACE}`, { timeoutMs: 20_000 })
  } finally {
    updating = false
    bump($)
  }
}

async function runSwift($: EngineInterface, args: string[]) {
  const result = await $.process.run(
    ['/usr/bin/swift', `${$.plugin.root}/scripts/resume-desktop.swift`, ...args],
    { timeoutMs: 120_000 },
  )
  if (result.exitCode !== 0) throw new Error('swift')
  return result.stdout.trim()
}

/** Chỉ chuyển tài khoản: đưa cửa sổ của hồ sơ đó lên trước (mở app nếu chưa chạy), không mở phiên nào. */
async function focusProfile($: EngineInterface, profile: string) {
  $.ui.toast('Đang chuyển tài khoản… (mở app nếu chưa chạy)', { timeoutMs: 8_000 })
  try {
    const out = await runSwift($, ['focus', profile])
    if (out !== 'FOCUSED') $.ui.toast(SWIFT_MESSAGES[out] ?? 'macOS chưa xác nhận việc chuyển cửa sổ.', { timeoutMs: 15_000 })
  } catch {
    $.ui.toast('Không chạy được Swift. Kiểm tra Xcode Command Line Tools trên Mac.')
  }
}

/** Đóng app Claude của hồ sơ đó (như Cmd+Q); không đóng cửa sổ đang dùng. */
async function quitProfile($: EngineInterface, profile: string, name: string) {
  try {
    const out = await runSwift($, ['quit', profile])
    const messages: Record<string, string> = {
      QUIT: `Đã đóng app của ${name}.`,
      QUIT_PENDING: `Đã yêu cầu đóng app của ${name}. Nếu app hỏi xác nhận, trả lời trong cửa sổ đó.`,
      QUIT_REFUSED: `App của ${name} không chịu đóng. Đóng tay bằng Cmd+Q trong cửa sổ đó.`,
      NOT_RUNNING: `App của ${name} đang không mở.`,
      SELF: 'Đây là app đang dùng, không tự đóng được từ đây.',
    }
    $.ui.toast(messages[out] ?? 'Không đóng được app của tài khoản đó.')
  } catch {
    $.ui.toast('Không chạy được Swift. Kiểm tra Xcode Command Line Tools trên Mac.')
  }
}

/** Thêm tài khoản: tạo hồ sơ Claude-<n> mới và mở app để đăng nhập tài khoản mới. */
async function addAccount($: EngineInterface) {
  $.ui.toast('Đang tạo hồ sơ mới…', { timeoutMs: 8_000 })
  try {
    const out = await runSwift($, ['add'])
    const [kind = '', name = ''] = out.split(' ')
    const next = 'Đăng nhập tài khoản mới trong cửa sổ đó, rồi mở một phiên Code bất kỳ để token-meter nhận tài khoản.'
    const behind = kind.endsWith('_BEHIND') ? ` ${SWIFT_MESSAGES.BEHIND}` : ''
    if (kind.startsWith('ADDED')) {
      $.ui.toast(`Đã tạo và mở hồ sơ mới ${name}. ${next}${behind}`, { timeoutMs: 20_000 })
    } else if (kind.startsWith('REUSED')) {
      $.ui.toast(`Hồ sơ ${name} đã thêm trước đó nhưng chưa đăng nhập, mở lại hồ sơ này. ${next}${behind}`, {
        timeoutMs: 20_000,
      })
    } else {
      $.ui.toast('Không tạo được hồ sơ mới.')
    }
  } catch {
    $.ui.toast('Không chạy được Swift. Kiểm tra Xcode Command Line Tools trên Mac.')
  }
}

async function resumeDesktop($: EngineInterface, displayedId: string, selected?: HistoryItem, profile?: string) {
  if (sending) return
  sending = true
  try {
    const current = await desktopSession($)
    if (!current || current.id !== displayedId) {
      $.ui.toast('Phiên đã thay đổi. Mở lại bảng Token Meter.')
      return
    }
    // Chỉ cần đợi khi chuyển CHÍNH phiên đang chạy sang tài khoản kia (hai cửa sổ cùng ghi một phiên).
    // Mở một phiên khác trong cửa sổ này thì phiên đang chạy vẫn chạy tiếp ở nền.
    if (!selected && current.status !== 'idle') {
      $.ui.toast('Chờ Claude hoàn tất lượt hiện tại rồi mới chuyển phiên này sang tài khoản kia.')
      return
    }
    if (!selected) $.ui.toast('Đang chuyển phiên sang tài khoản kia… (mở app nếu chưa chạy)', { timeoutMs: 8_000 })
    const result = await $.process.run([
      '/usr/bin/swift', `${$.plugin.root}/scripts/resume-desktop.swift`,
      ...(selected ? [selected.id, selected.path, 'here'] : profile ? [current.id, current.path, 'to', profile] : [current.id, current.path]),
    ], { timeoutMs: 120_000 })
    if (result.exitCode !== 0) {
      $.ui.toast('Không chạy được Swift. Kiểm tra Xcode Command Line Tools trên Mac.')
      return
    }
    $.ui.toast(SWIFT_MESSAGES[result.stdout.trim()] ?? 'macOS chưa xác nhận yêu cầu mở phiên.')
  } catch {
    $.ui.toast('Không gọi được trình mở phiên trên macOS.')
  } finally {
    sending = false
  }
}

// ---- Nén ở tài khoản gốc rồi chép sang ----------------------------------------------------------
// Cửa sổ muốn nhận phiên ghi một yêu cầu vào requests.json; mod trong phiên gốc (tiến trình của tài
// khoản cũ) kiểm file mỗi 3 giây, thấy yêu cầu cho chính nó thì đợi lượt xong, nén bằng tài khoản cũ
// (đọc từ cache nên rẻ) rồi gửi phiên sang hồ sơ của cửa sổ đã yêu cầu.

type CompactRequest = {
  id: string
  session: string
  path: string
  /** Hồ sơ nhận phiên (cửa sổ đã bấm Nén). */
  to: string
  /** Hồ sơ của tài khoản gốc, để mở phiên ở đó nếu nó chưa chạy. */
  from: string
  fromLabel: string
  state: 'pending' | 'compacting' | 'sent' | 'failed'
  note?: string
  at: number
}

const REQUEST_POLL_MS = 3_000
/** Không có phiên gốc nào nhận sau chừng này thì coi như phiên gốc không chạy. Không tự mở phiên ở
 * tài khoản gốc: app chỉ hiện phiên chứ chưa chạy nó (chưa có ai gõ), nên mod trong đó không nhận được,
 * mà cửa sổ tài khoản gốc lại bị kéo lên trước. */
const REQUEST_PICKUP_MS = 12_000
const REQUEST_EXPIRE_MS = 20 * 60_000
let requestTimer: Timer | undefined
/** Yêu cầu do cửa sổ này gửi, để báo lại khi xong / lỗi. */
const myRequests = new Set<string>()
let handlingRequest = false

async function requestsPath($: EngineInterface) {
  const dir = await claudeDir($)
  return dir ? `${dir}/token-meter/requests.json` : null
}

async function loadRequests($: EngineInterface): Promise<CompactRequest[]> {
  const path = await requestsPath($)
  if (!path) return []
  try {
    const list = JSON.parse(await $.fs.read(path)) as CompactRequest[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

async function saveRequests($: EngineInterface, list: CompactRequest[]) {
  const path = await requestsPath($)
  if (!path) return
  const now = await $.clock.now()
  try {
    await $.fs.write(path, JSON.stringify(list.filter(r => now - r.at < REQUEST_EXPIRE_MS)))
  } catch {
    // lần sau ghi lại
  }
}

async function patchRequest($: EngineInterface, id: string, patch: Partial<CompactRequest>) {
  const list = await loadRequests($)
  await saveRequests($, list.map(r => (r.id === id ? { ...r, ...patch } : r)))
}

/** Tài khoản đang giữ phiên: ghi chép chủ phiên gần nhất, không có thì tài khoản khác đầu tiên đã mở phiên. */
async function sourceAccount($: EngineInterface, row: HistoryItem) {
  const here = accountsList.find(acc => acc.here)?.account
  const dir = await claudeDir($)
  let last: string | undefined
  if (dir) {
    try {
      const lines = (await $.fs.read(`${dir}/token-meter/owners.jsonl`)).split('\n').filter(Boolean)
      for (const line of lines) {
        const rec = JSON.parse(line) as { s?: string; a?: string }
        if (rec.s === row.id && rec.a) last = rec.a
      }
    } catch {
      // chưa có ghi chép
    }
  }
  const candidates = (row.accounts ?? []).filter(acc => acc !== here)
  const pick = last && last !== here && candidates.includes(last) ? last : candidates[0]
  return accountsList.find(acc => acc.account === pick)
}

/** Nút Nén: nhờ phiên gốc nén ở tài khoản cũ rồi chép sang cửa sổ này. */
async function requestCompact($: EngineInterface, row: HistoryItem) {
  const here = accountsList.find(acc => acc.here)
  const source = await sourceAccount($, row)
  if (!here?.profile || !source?.profile) {
    $.ui.toast('Không xác định được tài khoản gốc của phiên này. Dùng Sao chép.')
    return
  }
  const list = await loadRequests($)
  if (list.some(r => r.session === row.id && (r.state === 'pending' || r.state === 'compacting'))) {
    $.ui.toast('Phiên này đang được nén, đợi chút.')
    return
  }
  const request: CompactRequest = {
    id: `${row.id.slice(0, 8)}-${Math.round(await $.clock.now())}`,
    session: row.id,
    path: row.path,
    to: here.profile,
    from: source.profile,
    fromLabel: sideName(source),
    state: 'pending',
    at: await $.clock.now(),
  }
  await saveRequests($, [...list, request])
  myRequests.add(request.id)
  $.ui.toast(`Đã nhờ ${sideName(source)} nén phiên này rồi chép sang. Mất khoảng 1–2 phút.`, { timeoutMs: 10_000 })
}

/** Chạy mỗi 3 giây ở mọi phiên: làm yêu cầu gửi tới chính phiên này, và báo kết quả yêu cầu mình đã gửi. */
async function pollRequests($: EngineInterface) {
  const list = await loadRequests($)
  if (list.length === 0 && myRequests.size === 0) return
  const now = await $.clock.now()
  // Vai người yêu cầu: báo kết quả; quá lâu chưa ai nhận thì báo phiên gốc không chạy.
  for (const r of list) {
    if (!myRequests.has(r.id)) continue
    if (r.state === 'sent') {
      myRequests.delete(r.id)
      $.ui.toast(`${r.fromLabel} đã nén xong và chép phiên sang cửa sổ này.`, { timeoutMs: 10_000 })
    } else if (r.state === 'failed') {
      myRequests.delete(r.id)
      $.ui.toast(`Không nén được ở ${r.fromLabel}: ${r.note ?? 'lỗi không rõ'}. Có thể dùng Sao chép rồi nén ở đây.`, {
        timeoutMs: 15_000,
      })
    } else if (r.state === 'pending' && now - r.at > REQUEST_PICKUP_MS) {
      myRequests.delete(r.id)
      await patchRequest($, r.id, { state: 'failed', note: 'phiên gốc không chạy' })
      $.ui.toast(
        `Phiên này không đang chạy ở cửa sổ ${r.fromLabel}, nên không nén ở đó được. ` +
          `Bấm Sao chép rồi /compact ở đây, hoặc sang cửa sổ ${r.fromLabel} gõ /compact vào phiên đó rồi mới Sao chép.`,
        { timeoutMs: 20_000 },
      )
    }
  }
  // Vai phiên gốc: yêu cầu cho chính phiên này. Đánh dấu đang xử lý trước mọi bước chờ, để hai lượt
  // kiểm chồng nhau không cùng nhận một yêu cầu (nén hai lần).
  if (handlingRequest) return
  handlingRequest = true
  let mine: CompactRequest | undefined
  try {
    const local = await desktopSession($).catch(() => null)
    if (!local) return
    mine = list.find(r => r.session === local.id && r.state === 'pending')
    if (!mine) return
    await patchRequest($, mine.id, { state: 'compacting' })
    // Đợi lượt đang chạy xong (tối đa 10 phút).
    for (let i = 0; i < 200; i++) {
      const info = await $.session.info()
      if (info.state?.status === 'idle') break
      await $.clock.sleep(REQUEST_POLL_MS)
    }
    const tokens = (await $.session.usage()).context.tokens ?? 0
    if (tokens >= COMPACT_MIN_TOKENS) {
      $.ui.toast(`Đang nén phiên này (${fmt(tokens)} token) để chép sang tài khoản khác…`, { timeoutMs: 60_000 })
      const result = await $.session.compact({
        instructions:
          'Phiên này sẽ được mở tiếp ở một tài khoản Claude khác. Giữ đủ để làm tiếp không đứt mạch: ' +
          'mục tiêu, các quyết định đã chốt, file và nhánh đang sửa, việc đang dở, bước tiếp theo, ' +
          'và những điều người dùng đã dặn.',
      })
      if (result.skip) {
        await patchRequest($, mine.id, { state: 'failed', note: result.skip })
        return
      }
    }
    const out = await runSwift($, [local.id, local.path, 'to', mine.to])
    if (out === 'SENT' || out === 'LAUNCHED_SENT') await patchRequest($, mine.id, { state: 'sent' })
    else await patchRequest($, mine.id, { state: 'failed', note: SWIFT_MESSAGES[out] ?? out })
  } catch {
    if (mine) await patchRequest($, mine.id, { state: 'failed', note: 'nén bị lỗi (có thể tài khoản gốc đã hết hạn mức)' })
  } finally {
    handlingRequest = false
  }
}

const total = (u: Usage) => u.in + u.out + u.cr + u.cw

const fmt = (n: number) => {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`
  return String(n)
}

const shortModel = (m: string) => {
  const name = m.replace(/^claude-/, '').replace(/-\d{8}$/, '')
  const [family, ...ver] = name.split('-')
  return family ? `${family.charAt(0).toUpperCase()}${family.slice(1)} ${ver.join('.')}`.trim() : name
}

const MODEL_COLORS: Record<string, string> = {
  opus: '#D97757',
  sonnet: '#5B8DEF',
  haiku: '#3FB68B',
  fable: '#B27CE0',
}
const modelColor = (m: string) => {
  const family = m.replace(/^claude-/, '').split('-')[0] ?? ''
  return MODEL_COLORS[family] ?? '#9AA0A6'
}

const pad2 = (n: number) => String(n).padStart(2, '0')

const clock = (ms: number) => {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}


const when = (ms: number, now: number) => {
  const d = new Date(ms)
  const sameDay = new Date(now).toDateString() === d.toDateString()
  return sameDay ? clock(ms) : `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)} ${clock(ms)}`
}

const countdown = (ms: number) => {
  const mins = Math.max(0, Math.round(ms / 60_000))
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  if (d > 0) return `${d} ngày ${h}g`
  if (h > 0) return `${h}g ${pad2(m)}p`
  return `${m} phút`
}

const ago = (ms: number, now: number) => {
  const mins = Math.round((now - ms) / 60_000)
  if (mins < 1) return 'vừa xong'
  if (mins < 60) return `${mins} phút trước`
  if (mins < 1440) return `${Math.floor(mins / 60)} giờ trước`
  return `${Math.floor(mins / 1440)} ngày trước`
}

const levelColor = (pct: number) => (pct >= 90 ? '#E5484D' : pct >= 70 ? '#F5A524' : '#30A46C')

type Pace = { expected: number; label: string; color: string }

/** Nhịp đều: nếu tiêu đều cả cửa sổ thì lúc này nên ở bao nhiêu %. */
const pace = (used: number, resetsAt: string | undefined, windowMs: number, now: number): Pace | null => {
  if (!resetsAt) return null
  const end = Date.parse(resetsAt)
  const expected = Math.min(100, Math.max(0, ((now - (end - windowMs)) / windowMs) * 100))
  const diff = used - expected
  if (diff > 5) return { expected, label: `Nhanh hơn nhịp +${Math.round(diff)}%`, color: '#F5A524' }
  if (diff < -5) return { expected, label: `Chậm hơn nhịp −${Math.round(-diff)}%`, color: '#30A46C' }
  return { expected, label: 'Đúng nhịp', color: '#8B8D98' }
}

const pctText = (part: number, whole: number) => {
  if (whole <= 0) return '0%'
  const p = (part / whole) * 100
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`
}

const planText = (p: number) => (p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`)

/** % gói của một phần = phần chi phí tương đương / tổng chi phí cửa sổ × % thật của cửa sổ. */
const planShare = (part: number, whole: number, windowPct: number | null) =>
  windowPct === null || whole <= 0 ? null : (part / whole) * windowPct

type Seg = { pct: number; color: string }

const GAP = 'transparent'
const TICK_COLOR = '#6B6E76'

/**
 * Thanh mảnh bo tròn (kiểu bản 0.3.0), viết gọn cho nhẹ khi cuộn: không <style>,
 * không media query, mã clip riêng cho từng thanh.
 */
const barSvg = (id: string, segs: Seg[]) => {
  const W = 420
  const H = 8
  let x = 0
  let body = ''
  for (const seg of segs) {
    const w = (Math.max(0, Math.min(100, seg.pct)) / 100) * W
    if (w <= 0) continue
    if (seg.color !== GAP) {
      body += `<rect x="${x.toFixed(1)}" width="${Math.max(1.5, w).toFixed(1)}" height="${H}" fill="${seg.color}"/>`
    }
    x += w
  }
  const cid = `c${id.replace(/[^a-zA-Z0-9]/g, '')}`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">` +
    `<clipPath id="${cid}"><rect width="${W}" height="${H}" rx="4"/></clipPath>` +
    `<rect width="${W}" height="${H}" rx="4" fill="#8B8D98" fill-opacity="0.18"/>` +
    `<g clip-path="url(#${cid})">${body}</g></svg>`
  )
}

/** Chèn vạch nhịp đều (rộng 0,5%) vào dãy đoạn màu, tách đoạn nếu vạch rơi giữa đoạn. */
const withTick = (segs: Seg[], tick: number | null): Seg[] => {
  if (tick === null) return segs
  const t = Math.max(0, Math.min(99.5, tick))
  const out: Seg[] = []
  let x = 0
  let placed = false
  for (const seg of segs) {
    if (!placed && t >= x && t < x + seg.pct) {
      if (t > x) out.push({ pct: t - x, color: seg.color })
      out.push({ pct: 0.5, color: TICK_COLOR })
      const rest = x + seg.pct - t - 0.5
      if (rest > 0) out.push({ pct: rest, color: seg.color })
      placed = true
    } else {
      out.push(seg)
    }
    x += seg.pct
  }
  if (!placed) {
    if (t > x) out.push({ pct: t - x, color: GAP })
    out.push({ pct: 0.5, color: TICK_COLOR })
  }
  return out
}

/** Đoạn màu của thanh task: dài theo task tốn nhất, chia theo model. */
const taskSegs = (t: TaskRow, max: number): Seg[] => {
  const len = max === 0 ? 0 : Math.max(1, (t.d7.c / max) * 100)
  const all = t.models.reduce((n, m) => n + m.c, 0)
  return t.models
    .filter(m => m.c > 0 && all > 0)
    .map(m => ({ pct: (m.c / all) * len, color: modelColor(m.model) }))
}

type ModelBar = { label: string; suffix: string; total: number | null; segs: Seg[] }


const EFFORT_LEVEL: Record<string, number> = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4 }
const effortName = (e: string) => (e === '?' ? 'không rõ' : e)

/** Màu tổ hợp: màu của model, effort càng thấp càng pha trắng (low nhạt nhất, max đậm nhất). */
const comboColor = (model: string, effort: string) => {
  const base = modelColor(model)
  const level = EFFORT_LEVEL[effort] ?? 1
  const mixWhite = [0.62, 0.42, 0.22, 0, -0.18][level] ?? 0.42
  const rgb = [1, 3, 5].map(i => parseInt(base.slice(i, i + 2), 16))
  const out = rgb.map(c => Math.round(mixWhite >= 0 ? c + (255 - c) * mixWhite : c * (1 + mixWhite)))
  return `#${out.map(c => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('')}`
}

const comboName = (model: string, effort: string) => `${shortModel(model)} · ${effortName(effort)}`

/** Ba hàng (5 giờ / hôm nay / tuần này), đơn vị % gói, mỗi đoạn là một tổ hợp model · effort. */
const comboBars = (combos: ComboRow[], fivePct: number | null, weekPct: number | null): ModelBar[] => {
  const sumC = (pick: (r: ComboRow) => Usage) => combos.reduce((n, r) => n + pick(r).c, 0)
  const wkCost = sumC(r => r.wk)
  // Xếp đoạn theo model rồi theo effort để màu cùng model đứng cạnh nhau.
  const ordered = [...combos].sort(
    (a, b) => a.model.localeCompare(b.model) || (EFFORT_LEVEL[a.effort] ?? 9) - (EFFORT_LEVEL[b.effort] ?? 9),
  )
  const defs: { label: string; suffix: string; windowPct: number | null; pick: (r: ComboRow) => Usage; whole: number }[] = [
    { label: '5 giờ', suffix: 'gói 5h', windowPct: fivePct, pick: r => r.h5, whole: sumC(r => r.h5) },
    { label: 'Hôm nay', suffix: 'tuần', windowPct: weekPct, pick: r => r.today, whole: wkCost },
    { label: 'Tuần này', suffix: 'tuần', windowPct: weekPct, pick: r => r.wk, whole: wkCost },
  ]
  return defs.map(d => {
    const segs = ordered
      .map(r => ({ pct: planShare(d.pick(r).c, d.whole, d.windowPct) ?? 0, color: comboColor(r.model, r.effort) }))
      .filter(seg => seg.pct > 0)
    return {
      label: d.label,
      suffix: d.suffix,
      total: d.windowPct === null ? null : segs.reduce((n, seg) => n + seg.pct, 0),
      segs,
    }
  })
}

/** Tổ hợp chính của task, ví dụ "Opus 5.5 · xhigh 70% · Sonnet 5.5 · medium 30%". */
const comboMix = (t: TaskRow) => {
  const list = (t.combos ?? []).filter(x => x.c > 0)
  const all = list.reduce((n, x) => n + x.c, 0)
  if (list.length === 0) return ''
  if (list.length === 1) return comboName(list[0]?.model ?? '', list[0]?.effort ?? '?')
  return list
    .slice(0, 2)
    .map(x => `${comboName(x.model, x.effort)} ${pctText(x.c, all)}`)
    .join(' / ')
}

const modelMix = (t: TaskRow) => {
  const all = t.models.reduce((n, m) => n + m.c, 0)
  return t.models
    .filter(m => m.c > 0)
    .sort((a, b) => b.c - a.c)
    .slice(0, 3)
    .map(m => `${shortModel(m.model)} ${pctText(m.c, all)}`)
    .join(' · ')
}

let limitPercent = 100
let days = 7
let isScanning = false
// Màn chờ khi người dùng bấm làm mới / đổi cách xếp; dấu vân số liệu để bỏ qua lần quét không đổi gì.
let isLoading = false
let lastFingerprint = ''
let timer: Timer | undefined
let updateTimer: Timer | undefined
// Đo và nhớ lần vẽ: app có thể gọi vẽ lại nhiều lần (cuộn, đổi kích thước) khi dữ liệu không đổi.
let renderCalls = 0
let renderBuilds = 0
let lastKey = ''
let lastTree: unknown = null
// Tăng mỗi khi mod ghi dữ liệu panel; lần vẽ trùng phiên bản trả ngay bản đã dựng.
let dataVersion = 0

function bump($: EngineInterface) {
  dataVersion += 1
  $.ui.invalidate('ui.render')
}

function ratio(fh: FiveHour | null) {
  return fh ? (fh.percentUsed / limitPercent) * 100 : null
}

/**
 * Gộp hai số của CÙNG một loại cửa sổ: số đọc MỚI NHẤT thắng.
 *
 * Không so theo % hay mốc reset: % tuần có lúc giảm và mốc reset có lúc dời (17/12 thấy 96% / reset
 * 21:00 cũ đè 91% / reset 15:00 thật). Chống số cũ bằng cách khác: số một phiên chỉ được đóng dấu
 * thời gian thật khi phiên đó vừa gửi câu lệnh (xem `hasPrompted`); số phiên rảnh mang theo lúc mở
 * lại mang dấu 0 nên luôn thua.
 */
export function mergeReading(a: FiveHour | null | undefined, b: FiveHour | null | undefined, now: number) {
  if (!a) return b ?? null
  if (!b) return a
  // Số của cửa sổ đã qua mốc reset luôn thua số của cửa sổ còn hiệu lực, dù đọc trước hay sau.
  const ended = (r: FiveHour) => !!r.resetsAt && Date.parse(r.resetsAt) <= now
  if (ended(a) !== ended(b)) return ended(a) ? b : a
  return b.readAt > a.readAt ? b : a
}

/** Cửa sổ đã qua mốc reset ⇒ số cũ không còn nghĩa: coi như 0% của cửa sổ mới, chờ số mới. */
export function current(r: FiveHour | null, windowMs: number, now: number): FiveHour | null {
  if (!r?.resetsAt) return r
  const end = Date.parse(r.resetsAt)
  if (now < end) return r
  const next = end + Math.ceil((now - end + 1) / windowMs) * windowMs
  return { percentUsed: 0, resetsAt: new Date(next).toISOString(), readAt: r.readAt }
}

type Limits = { fiveHour: FiveHour | null; sevenDay: FiveHour | null }

const same = (a: FiveHour | null, b: FiveHour | null) =>
  a === b || (!!a && !!b && a.percentUsed === b.percentUsed && a.resetsAt === b.resetsAt)

/**
 * Thư mục cấu hình Claude Code: CLAUDE_CONFIG_DIR nếu có, không thì ~/.claude.
 * Windows thường không có HOME, nên lấy USERPROFILE (C:\Users\<tên>).
 */
async function claudeDir($: EngineInterface) {
  const custom = await $.env.get('CLAUDE_CONFIG_DIR')
  if (custom) return custom.replace(/[\\/]+$/, '')
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE'))
  return home ? `${home.replace(/[\\/]+$/, '')}/.claude` : null
}

/** Lệnh python dùng được, dò một lần: python3 (macOS/Linux), rồi python, rồi py -3 (Windows). */
let pythonArgv: string[] | null = null

/** Phiên này đã gửi câu lệnh nào chưa: chỉ khi đó số hạn mức đọc được mới chắc là số mới. */
let hasPrompted = false

async function findPython($: EngineInterface) {
  if (pythonArgv) return pythonArgv
  const candidates = [['python3'], ['python'], ['py', '-3']]
  for (const argv of candidates) {
    try {
      // Lối tắt python3 của Microsoft Store chạy được nhưng không in "3": phải kiểm đầu ra.
      const { exitCode, stdout } = await $.process.run([...argv, '-c', 'import sys; print(sys.version_info[0])'], {
        timeoutMs: 15_000,
      })
      if (exitCode === 0 && stdout.trim() === '3') {
        pythonArgv = argv
        return argv
      }
    } catch {
      // không có lệnh này, thử lệnh sau
    }
  }
  throw new Error('Không tìm thấy Python 3 (đã thử python3, python, py -3)')
}

/**
 * Tài khoản đang đăng nhập: app desktop truyền CLAUDE_CODE_ACCOUNT_UUID cho từng phiên. Hai tài khoản
 * trên một máy có hạn mức riêng, nên mỗi tài khoản một file số hạn mức; trước đây dùng chung một file
 * thì số tài khoản này đè số tài khoản kia (17/12: 96%/reset 21:00 đè 91%/15:00).
 */
async function accountId($: EngineInterface) {
  const id = await $.env.get('CLAUDE_CODE_ACCOUNT_UUID')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null
}

/** Nhãn ngắn của tài khoản để hiện trên panel: "tap…@gmail.com". */
let accountLabel = ''

async function loadAccountLabel($: EngineInterface) {
  const email = await $.env.get('CLAUDE_CODE_USER_EMAIL')
  if (email && email.includes('@')) {
    const [user = '', domain = ''] = email.split('@')
    accountLabel = `${user.slice(0, 3)}…@${domain}`
  } else {
    const id = await accountId($)
    accountLabel = id ? `tài khoản ${id.slice(0, 8)}` : ''
  }
}

async function limitsPath($: EngineInterface) {
  const dir = await claudeDir($)
  if (!dir) return null
  const account = await accountId($)
  // Không biết tài khoản (CLI chạy ngoài app desktop): dùng file chung như bản cũ.
  return account ? `${dir}/token-meter/limits-${account}.json` : `${dir}/${LIMITS_FILE}`
}

async function loadLimits($: EngineInterface): Promise<Limits> {
  const path = await limitsPath($)
  if (!path) return { fiveHour: null, sevenDay: null }
  try {
    const raw = JSON.parse(await $.fs.read(path)) as Partial<Limits>
    return { fiveHour: raw.fiveHour ?? null, sevenDay: raw.sevenDay ?? null }
  } catch {
    // Chưa có file, hoặc đọc trúng lúc phiên khác đang ghi dở — lượt sau đọc lại.
    return { fiveHour: null, sevenDay: null }
  }
}

/**
 * Gộp `incoming` (số phiên này vừa có) với file chung và số đang hiện, ghi lại file khi kết quả tốt
 * hơn file, rồi hiện kết quả. Hai phiên ghi chồng nhau thì lượt gộp sau của phiên kia ghi bù — gộp
 * chỉ đi một chiều nên file luôn về số đúng.
 */
async function syncLimits($: EngineInterface, incoming: Partial<Limits> = {}) {
  const file = await loadLimits($)
  const now = await $.clock.now()
  const shown: Limits = { fiveHour: await read($, fiveHour), sevenDay: await read($, sevenDay) }
  const merged: Limits = {
    fiveHour: mergeReading(mergeReading(file.fiveHour, shown.fiveHour, now), incoming.fiveHour, now),
    sevenDay: mergeReading(mergeReading(file.sevenDay, shown.sevenDay, now), incoming.sevenDay, now),
  }
  if (!same(merged.fiveHour, file.fiveHour) || !same(merged.sevenDay, file.sevenDay)) {
    const path = await limitsPath($)
    if (path) {
      try {
        await $.fs.write(path, JSON.stringify(merged))
      } catch {
        // Ghi hỏng (file đang bận) — lượt sau ghi lại.
      }
    }
  }
  let changed = false
  if (!same(merged.fiveHour, shown.fiveHour)) {
    await update($, fiveHour, () => merged.fiveHour)
    changed = true
  }
  if (!same(merged.sevenDay, shown.sevenDay)) {
    await update($, sevenDay, () => merged.sevenDay)
    changed = true
  }
  if (changed) bump($)
  return merged
}

async function showStatus($: EngineInterface) {
  const now = await $.clock.now()
  const fh = current(await read($, fiveHour), 5 * HOUR, now)
  const s = await read($, summary)
  const parts: string[] = []
  const r = ratio(fh)
  if (fh && r !== null) {
    const reset = fh.resetsAt ? ` · reset ${clock(Date.parse(fh.resetsAt))}` : ''
    parts.push(`5h: ${Math.round(r)}% hạn mức${reset}`)
  }
  const week = current(await read($, sevenDay), 7 * 24 * HOUR, now)
  if (week) parts.push(`tuần: ${Math.round(week.percentUsed)}% gói`)
  if (s) {
    const h5 = s.models.reduce((n, m) => n + total(m.h5), 0)
    if (h5 > 0) parts.push(`${fmt(h5)} token/5h`)
  }
  $.ui.status(parts.length ? parts.join(' · ') : undefined)
}

/** Mốc đầu cửa sổ thật = resetsAt - độ dài cửa sổ; 0 nếu chưa có số. */
async function windowStart($: EngineInterface, which: 'h5' | 'wk') {
  const now = await $.clock.now()
  const reading =
    which === 'h5'
      ? current(await read($, fiveHour), 5 * HOUR, now)
      : current(await read($, sevenDay), 7 * 24 * HOUR, now)
  if (!reading?.resetsAt) return 0
  return Date.parse(reading.resetsAt) - (which === 'h5' ? 5 * HOUR : 7 * 24 * HOUR)
}

async function setLoading($: EngineInterface, on: boolean) {
  isLoading = on
  bump($)
  // Cho app kịp vẽ màn chờ trước khi làm phần nặng.
  if (on) await $.clock.sleep(60)
}

/** Người dùng bấm: hiện màn chờ, quét, rồi mới hiện bảng. */
async function refresh($: EngineInterface) {
  if (isScanning) return
  await setLoading($, true)
  try {
    await scan($, true)
  } finally {
    await setLoading($, false)
  }
}

async function changeSort($: EngineInterface, next: Sort) {
  await setLoading($, true)
  try {
    await update($, sortBy, () => next)
  } finally {
    await setLoading($, false)
  }
}

/** Lượt quét chạy nền: phiên đã đóng giữa chừng thì bỏ qua, không thành lỗi chưa bắt. */
function scanQuiet($: EngineInterface) {
  return scan($).catch(() => undefined)
}

async function scan($: EngineInterface, force = false) {
  if (isScanning) return
  isScanning = true
  // Số 5 giờ / tuần chung của cả máy: phiên rảnh cũng thấy số phiên khác vừa nhận.
  await syncLimits($)
  try {
    const dir = await claudeDir($)
    if (!dir) throw new Error('Không tìm thấy thư mục người dùng (HOME / USERPROFILE)')
    const python = await findPython($)
    const { exitCode, stdout, stderr } = await $.process.run(
      [
        ...python,
        '-I',
        `${$.plugin.root}/scripts/scan.py`,
        `${dir}/projects`,
        `${dir}/token-meter/cache.json`,
        String(days),
        '0',
        '0',
        (await accountId($)) ?? '',
      ],
      { timeoutMs: 300_000 },
    )
    if (exitCode !== 0) throw new Error(stderr.trim().split('\n').pop() || `scan.py thoát mã ${exitCode}`)
    const parsed = JSON.parse(stdout) as Summary
    // Bỏ các trường đổi mỗi lần quét; số liệu y nguyên thì không vẽ lại (đỡ giật khi đang xem).
    const fingerprint = JSON.stringify([parsed.models, parsed.tasks])
    const hadError = (await read($, lastError)) !== null
    if (force || hadError || fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint
      await update($, summary, () => parsed)
      await update($, lastError, () => null)
      bump($)
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await update($, lastError, () => message)
    bump($)
  } finally {
    isScanning = false
  }
  await showStatus($)
}

async function takeReading(
$: EngineInterface,
limits: { kind: string; percentUsed: number; resetsAt?: string }[],
fresh = false,
) {
  const now = await $.clock.now()
  // Số đến từ một câu trả lời vừa xong (session.measure) là số mới, kể cả khi mod vừa nạp lại.
  // Số đọc lúc mở phiên mà chưa gửi câu nào là của lần trả lời cũ (có khi hàng giờ trước):
  // đóng dấu 0 để nó chỉ lấp chỗ trống, không đè số mới của phiên khác.
  const stamp = fresh || hasPrompted ? now : 0
  const pick = (kind: string): FiveHour | null => {
    const l = limits.find(x => x.kind === kind)
    return l ? { percentUsed: l.percentUsed, resetsAt: l.resetsAt, readAt: stamp } : null
  }
  const merged = await syncLimits($, { fiveHour: pick('five_hour'), sevenDay: pick('seven_day') })
  const reading = current(merged.fiveHour, 5 * HOUR, now)
  if (!reading) {
    await showStatus($)
    return
  }

  // Cảnh báo mỗi mốc một lần trong một cửa sổ 5 giờ, chung mọi phiên trên máy.
  const r = ratio(reading) ?? 0
  const step = [...WARN_STEPS].reverse().find(s => r >= s)
  if (step !== undefined) {
    const windowKey = reading.resetsAt ?? 'unknown'
    const held = await $.store.get(STORE_WARNED, { isVersioned: true })
    const prev = held.value as { window: string; step: number } | undefined
    const isNew = !prev || prev.window !== windowKey || prev.step < step
    if (isNew) {
      const { isSet } = await $.store.set(
        STORE_WARNED,
        { window: windowKey, step },
        { ifVersion: held.version },
      )
      if (isSet) {
        const reset = reading.resetsAt ? `, reset lúc ${clock(Date.parse(reading.resetsAt))}` : ''
        $.ui.toast(
          step >= 100
            ? `Đã dùng hết hạn mức 5 giờ tự đặt (${Math.round(r)}%${reset}). Chỉ cảnh báo, không chặn.`
            : `Đã dùng ${Math.round(r)}% hạn mức 5 giờ${reset}.`,
          { timeoutMs: 10_000 },
        )
      }
    }
  }
  await showStatus($)
}

export const register: Register = (on, options) => {
  limitPercent = Math.max(1, Number(options?.limitPercent ?? 100) || 100)
  days = Math.max(1, Math.min(30, Math.round(Number(options?.days ?? 7) || 7)))

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'token-meter', description: 'Mở bảng token theo task và theo model' })
    await loadAccountLabel($)
    await rememberAccount($)
    const usage = await $.session.usage()
    contextTokens = usage.context.tokens ?? 0
    await takeReading($, usage.rateLimits)

    void $.ui.open({ id: PANE, title: TITLE })
    void scanQuiet($)
    void refreshSessions($)
    void checkForUpdate($)
    updateTimer?.cancel?.()
    updateTimer = $.clock.every(UPDATE_CHECK_MS, () => void checkForUpdate($))
    timer?.cancel?.()
    timer = $.clock.every(POLL_MS, () => {
      void scanQuiet($)
      void refreshSessions($)
    })
    requestTimer?.cancel?.()
    requestTimer = $.clock.every(REQUEST_POLL_MS, () => void pollRequests($).catch(() => undefined))
    // Phiên vừa được mở để làm yêu cầu Nén (mở ở tài khoản gốc) thì nhận ngay, không chờ nhịp đầu.
    void pollRequests($).catch(() => undefined)

    return started
  })

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    if (e.changed.includes('context')) {
      const tokens = e.context.tokens ?? 0
      // Chỉ vẽ lại khi vượt / tụt qua ngưỡng nhắc, không vẽ lại mỗi câu.
      if ((tokens >= COMPACT_MIN_TOKENS) !== (contextTokens >= COMPACT_MIN_TOKENS)) bump($)
      contextTokens = tokens
    }
    if (e.changed.includes('rateLimits')) await takeReading($, e.rateLimits, true)
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    hasPrompted = true
    try {
      await markOwner($)
    } catch {
      // không chặn câu lệnh
    }
    // Chỉ nhắc — đọc số hỏng thì vẫn gửi câu lệnh, không bao giờ chặn người dùng.
    try {
      const r = ratio(current(await read($, fiveHour), 5 * HOUR, await $.clock.now()))
      if (r !== null && r >= 100) $.ui.toast(`Đang vượt hạn mức 5 giờ tự đặt (${Math.round(r)}%).`)
    } catch {
      // bỏ qua
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'token-meter' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    void refresh($).catch(() => undefined)
    return { text: `Đã mở bảng token. App gọi vẽ ${renderCalls} lần, mod dựng lại ${renderBuilds} lần.` }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    renderCalls += 1
    // App gọi vẽ lại mỗi lần cuộn: dữ liệu chưa đổi thì trả ngay bản đã dựng, không hỏi app gì.
    const local = e.surface === 'desktop' ? await desktopSession($).catch(() => null) : null
    const key = `${e.surface}|${local?.id}|${dataVersion}|${isLoading}|${Math.floor(Date.now() / 60_000)}`
    if (key === lastKey && lastTree !== null) return lastTree as never
    if (isLoading && e.surface !== 'terminal') {
      const { Box, Text, Progress } = $.ui.resolve(e)
      const waiting = (
        <Box flexDirection="column" gap="sm" padding="md" borderStyle="round" borderDimColor alignItems="center">
          <Progress label="Đang làm mới số liệu…" />
          <Text size="caption" dimColor>
            Đang đọc log phiên trên máy, vài giây là xong
          </Text>
        </Box>
      )
      lastKey = key
      lastTree = waiting
      return waiting
    }
    const s = await read($, summary)
    const now = await $.clock.now()
    const fh = current(await read($, fiveHour), 5 * HOUR, now)
    const week = current(await read($, sevenDay), 7 * 24 * HOUR, now)
    const error = await read($, lastError)
    const sort = (await read($, sortBy)) as Sort
    renderBuilds += 1
    const r = ratio(fh)

    const fivePace = fh ? pace(r ?? 0, fh.resetsAt, 5 * HOUR, now) : null
    const weekPace = week ? pace(week.percentUsed, week.resetsAt, 7 * 24 * HOUR, now) : null
    const fiveLines = fh
      ? [
          fh.resetsAt ? `Reset sau ${countdown(Date.parse(fh.resetsAt) - now)} (${clock(Date.parse(fh.resetsAt))})` : '',
          limitPercent !== 100 ? `Ngưỡng ${limitPercent}%` : '',
        ].filter(Boolean)
      : ['Chờ câu trả lời đầu tiên của model']
    const weekLines = week
      ? [
          week.resetsAt
            ? `Reset sau ${countdown(Date.parse(week.resetsAt) - now)} (${when(Date.parse(week.resetsAt), now)})`
            : '',
        ].filter(Boolean)
      : ['Chờ câu trả lời đầu tiên của model']

    const tasks = s
      ? [...s.tasks]
          .sort((a, b) => (sort === 'tokens' ? b.d7.c - a.d7.c : b.last - a.last))
          .slice(0, 10)
      : []
    const maxTask = Math.max(0, ...tasks.map(t => t.d7.c))
    const wkCost = s ? s.models.reduce((n, m) => n + m.wk.c, 0) : 0
    const h5Cost = s ? s.models.reduce((n, m) => n + m.h5.c, 0) : 0
    const weekPct = week?.percentUsed ?? null
    const taskWeek = (t: TaskRow) => planShare(t.wk.c, wkCost, weekPct)
    const headline = (t: TaskRow) => {
      const share = taskWeek(t)
      return share !== null && t.wk.n > 0 ? `${planText(share)} tuần` : `${fmt(total(t.d7))} token`
    }

    if (e.surface === 'terminal') {
      const { Box, Text, Button, Progress } = $.ui.resolve(e)
      return (
        <Box flexDirection="column" gap={1}>
          <Progress
            label="5 giờ"
            value={Math.min(r ?? 0, 100)}
            max={100}
            valueText={r === null ? 'chưa có số' : `${Math.round(r)}% · ${fiveLines[0] ?? ''}`}
            color={levelColor(r ?? 0)}
          />
          <Progress
            label="Tuần"
            value={Math.min(week?.percentUsed ?? 0, 100)}
            max={100}
            valueText={week ? `${Math.round(week.percentUsed)}% · ${weekLines[0] ?? ''}` : 'chưa có số'}
            color={levelColor(week?.percentUsed ?? 0)}
          />
          <Box flexDirection="row" gap={1}>
            <Button key="sort-recent" label="Gần đây" onPress={() => changeSort($, 'recent')} />
            <Button key="sort-tokens" label="Tốn nhất" onPress={() => changeSort($, 'tokens')} />
            <Button key="refresh" label="Làm mới" onPress={() => refresh($)} />
          </Box>
          {error && <Text color="error">Lỗi quét log: {error}</Text>}
          {tasks.map(t => (
            <Text>
              {headline(t).padStart(10)} {t.title || t.id.slice(0, 8)} <Text dimColor>· {modelMix(t)}</Text>
            </Text>
          ))}
        </Box>
      )
    }

    const { Box, Text, Button, Svg } = $.ui.resolve(e)
    const bar = (key: string, segs: Seg[]) => <Svg key={key} alt="" source={barSvg(key, segs)} />

    // Một dòng phiên, dùng chung cho thẻ trên panel và màn Xem tất cả.
    const sessionRow = (row: HistoryItem, keyPrefix: string) => {
      const title = row.title || `Phiên ${row.id.slice(0, 8)}`
      const owners = (row.accounts ?? []).map(id => accountsList.find(acc => acc.account === id) ?? { account: id, label: '' })
      const side =
        owners.length > 1
          ? { color: SIDE_COLORS.both, text: owners.map(acc => sideName(acc)).join(', ') }
          : owners.length === 1
            ? { color: accountColor(owners[0]?.account ?? ''), text: sideName(owners[0]) }
            : row.profile === 'there'
              ? { color: SIDE_COLORS.there, text: sideName(sides.there) }
              : { color: SIDE_COLORS.here, text: sideName(sides.here) }
      if (local && row.id === local.id) {
        return (
          // Phiên đang mở: tên màu cam Claude để nổi khỏi các dòng khác.
          <Box key={`${keyPrefix}-${row.id}`} flexDirection="column" gap="xs" paddingX="sm" paddingY="xs">
            <Text weight="medium" color={CURRENT_COLOR} wrap="truncate-end">
              {title}
            </Text>
            <Text size="caption" dimColor>
              Đang mở ở cửa sổ này
            </Text>
          </Box>
        )
      }
      const maybeOpenElsewhere = row.profile !== 'here' && now - row.last < OPEN_ELSEWHERE_MS
      const elsewhereText = owners.length > 2 ? '· có thể đang mở ở cửa sổ khác' : '· có thể đang mở ở cửa sổ kia'
      // Phiên có tài khoản khác giữ: thêm nút Nén (nhờ phiên gốc nén ở tài khoản cũ rồi chép sang).
      // Chỉ phiên vừa hoạt động ở tài khoản khác (nhiều khả năng còn đang chạy ở cửa sổ đó) mới nhờ nén được.
      const canCompact =
        now - row.last < OPEN_ELSEWHERE_MS &&
        (row.accounts ?? []).some(id => id !== accountsList.find(acc => acc.here)?.account)
      return (
        <Box key={`row-${keyPrefix}-${row.id}`} flexDirection="row" alignItems="center" gap="sm" paddingX="sm" paddingY="xs">
          <Box flexDirection="column" gap="xs" flexGrow={1} flexShrink={1}>
            <Text weight="medium" wrap="truncate-end">
              {title}
            </Text>
            <Box flexDirection="row" gap="xs">
              <Text size="caption" color={side.color}>
                ●
              </Text>
              <Text size="caption" dimColor wrap="truncate-end">
                {side.text} · {ago(row.last, now)}
              </Text>
              {maybeOpenElsewhere && (
                <Text size="caption" color="warning">
                  {elsewhereText}
                </Text>
              )}
            </Box>
          </Box>
          <Box flexDirection="row" gap="xs" flexShrink={0}>
            <Button
              key={`${keyPrefix}-${row.id}`}
              label="Sao chép"
              variant="secondary"
              onPress={() => local && resumeDesktop($, local.id, row)}
            />
            {canCompact && (
              <Button key={`compact-${row.id}`} label="Nén" variant="secondary" onPress={() => requestCompact($, row)} />
            )}
          </Box>
        </Box>
      )
    }

    const { Input, Select } = $.ui.resolve(e)
    const ownsRow = (row: HistoryItem, account: string) => {
      if (row.accounts?.length) return row.accounts.includes(account)
      // Dòng chưa ghi tài khoản: suy từ hồ sơ của cửa sổ.
      const side = row.profile === 'there' ? sides.there : sides.here
      return side?.account === account
    }
    const filterAccounts = accountsList.filter(acc => acc.account)
    if (sessionsAccount && !filterAccounts.some(acc => acc.account === sessionsAccount)) sessionsAccount = null
    const filtered = allSessions.filter(
      row =>
        (!sessionsAccount || ownsRow(row, sessionsAccount)) &&
        `${row.title} ${row.id}`.toLowerCase().includes(historyQuery.toLowerCase()),
    )
    const pickAccount = (account: string | null) => {
      sessionsAccount = account
      historyPage = 0
      bump($)
    }
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
    const start = historyPage * pageSize
    const sessionsContent = local && (
      <Box flexDirection="column" gap="sm">
        <Box flexDirection="row" gap="xs" alignItems="center">
          <Box flexGrow={1} flexShrink={1}>
            <Input key="history-query" placeholder="Tìm phiên" value={historyQuery} submitLabel="Tìm"
              onSubmit={value => { historyQuery = value.trim(); historyPage = 0; bump($) }} />
          </Box>
          {filterAccounts.length > 1 && (
            <Select
              key="filter-account"
              value={sessionsAccount ?? 'all'}
              options={[
                { value: 'all', label: 'Mọi tài khoản' },
                ...filterAccounts.map(acc => ({ value: acc.account, label: sideName(acc) })),
              ]}
              onSelect={value => pickAccount(value === 'all' ? null : value)}
            />
          )}
          <Button key="reload-history" label="↻" variant="secondary" onPress={() => reloadSessions($, local.id)} />
        </Box>
        <Box flexDirection="column" gap="sm" padding="xs" borderStyle="round" borderDimColor>
          {filtered.length === 0 && (
            <Box paddingX="sm" paddingY="xs">
              <Text size="caption" dimColor>{sessionsLoading ? 'Đang đọc danh sách phiên…' : 'Không có phiên nào khớp.'}</Text>
            </Box>
          )}
          {filtered.slice(start, start + pageSize).map(row => sessionRow(row, 'open'))}
        </Box>
        {pages > 1 && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Button key="prev" label="‹ Trước" variant="secondary" onPress={() => { if (historyPage > 0) { historyPage--; bump($) } }} />
            <Text size="caption" dimColor tabular>
              Trang {historyPage + 1} / {pages}
            </Text>
            <Button key="next" label="Sau ›" variant="secondary" onPress={() => { if (start + pageSize < filtered.length) { historyPage++; bump($) } }} />
          </Box>
        )}
      </Box>
    )

    const tree = (
      <Box flexDirection="column" gap="md" padding="sm">
        {newerVersion && (
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
            <Text size="caption" color="claude">Có bản mới {newerVersion}</Text>
            <Button
              key="update-plugin"
              label={updating ? 'Đang cập nhật…' : 'Cập nhật'}
              variant="secondary"
              onPress={() => void runUpdate($)}
            />
          </Box>
        )}
        {local && (() => {
          const others = rankAccounts(accountsList.filter(acc => !acc.here && acc.account))
          const best = others.find(acc => level(acc) !== 'hot')
          // Tài khoản này: dùng đúng số của hai thẻ 5 GIỜ / TUẦN (số mới nhất của mọi nguồn), không số app lưu lúc trước.
          const here: Side | undefined = sides.here && {
            ...sides.here,
            plan: { t: now, fh: fh?.percentUsed ?? sides.here.plan?.fh, sd: week?.percentUsed ?? sides.here.plan?.sd },
          }
          const hereHot = level(here) === 'hot'
          const busy = local.status !== 'idle'
          const moveTo = (acc: Side) => {
            switchOpen = false
            bump($)
            void resumeDesktop($, local.id, undefined, acc.profile)
          }
          return (
            <Box flexDirection="column" gap="xs">
              <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
                <Box flexDirection="row" gap="xs" flexShrink={1}>
                  <Text size="caption" color={SIDE_COLORS.here}>●</Text>
                  <Text size="caption" dimColor wrap="truncate-end">{sideName(sides.here)}</Text>
                  {usageText(here) && (
                    <Text size="caption" tabular color={accountLevelColor(here)} dimColor={!accountLevelColor(here)}>
                      · {usageText(here)}
                    </Text>
                  )}
                </Box>
                <Button
                  key="switch-account"
                  label={switchOpen ? 'Tài khoản ▴' : 'Tài khoản ▾'}
                  variant="secondary"
                  onPress={() => {
                    switchOpen = !switchOpen
                    bump($)
                  }}
                />
              </Box>
              {switchOpen && (
                <Box flexDirection="column" gap="sm" padding="sm" borderStyle="round" borderDimColor>
                  {others.length === 0 && (
                    <Text size="caption" dimColor>Máy này mới có một tài khoản.</Text>
                  )}
                  {others.length > 0 && !best && (
                    <Text size="caption" color="warning">Mọi tài khoản đều sắp hết hạn mức.</Text>
                  )}
                  {others.map(acc => {
                    const isBest = acc === best
                    return (
                      <Box key={`switch-acc-${acc.account}`} flexDirection="column" gap="xs">
                        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
                          <Box flexDirection="row" gap="xs" flexShrink={1}>
                            <Text color={accountColor(acc.account)}>●</Text>
                            <Text weight="medium" wrap="truncate-end">{sideName(acc)}</Text>
                            {isBest && <Text size="caption" color="success">nên dùng</Text>}
                          </Box>
                          <Text size="caption" tabular color={accountLevelColor(acc)} dimColor={!accountLevelColor(acc)}>
                            {usageText(acc) || 'chưa có số'}
                          </Text>
                        </Box>
                        <Box flexDirection="row" gap="xs" flexWrap="wrap" alignItems="center">
                          <Button
                            key={`switch-only-${acc.account}`}
                            label="Đổi tài khoản"
                            variant="secondary"
                            onPress={() => {
                              switchOpen = false
                              bump($)
                              if (acc.profile) void focusProfile($, acc.profile)
                            }}
                          />
                          {busy ? (
                            <Text size="caption" dimColor>Chuyển phiên được khi lượt xong</Text>
                          ) : (
                            <Button
                              key={`switch-session-${acc.account}`}
                              label="Chuyển phiên"
                              variant="secondary"
                              onPress={() => moveTo(acc)}
                            />
                          )}
                          <Button
                            key={`quit-${acc.account}`}
                            label="Đóng app"
                            variant="secondary"
                            onPress={() => {
                              switchOpen = false
                              bump($)
                              if (acc.profile) void quitProfile($, acc.profile, sideName(acc))
                            }}
                          />
                        </Box>
                      </Box>
                    )
                  })}
                  {contextTokens >= COMPACT_MIN_TOKENS && others.length > 0 && (
                    <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
                      <Box flexShrink={1}><Text size="caption" color="warning">
                        Ngữ cảnh {fmt(contextTokens)} token sẽ tính lại ở tài khoản mới.
                      </Text></Box>
                      {!busy && (
                        <Button key="compact-first" label="Thu gọn trước" variant="secondary" onPress={() => compactFirst($)} />
                      )}
                    </Box>
                  )}
                  <Button
                    key="add-account"
                    label="+ Thêm tài khoản"
                    plain
                    dimColor
                    onPress={() => {
                      switchOpen = false
                      bump($)
                      void addAccount($)
                    }}
                  />
                </Box>
              )}
            </Box>
          )
        })()}
        {local && (
          // Tab kiểu gạch chân: tab đang chọn chữ đậm có gạch chân, tab kia chữ mờ; khác hẳn các nút bấm.
          <Box flexDirection="row" gap="md">
            {([
              ['usage', 'Tài khoản này'],
              ['sessions', `Phiên các tài khoản${allSessions.length ? ` (${allSessions.length})` : ''}`],
            ] as const).map(([tab, label]) => {
              const active = panelTab === tab
              return (
                <Button
                  key={`tab-${tab}`}
                  plain
                  onPress={() => {
                    if (tab === 'sessions') void showHistory($, local.id)
                    else {
                      panelTab = 'usage'
                      bump($)
                    }
                  }}
                >
                  <Box paddingY="xs">
                    <Text weight={active ? 'semibold' : undefined} underline={active} dimColor={!active}>
                      {label}
                    </Text>
                  </Box>
                </Button>
              )
            })}
          </Box>
        )}
        {local && panelTab === 'sessions' ? sessionsContent : (
        <Box flexDirection="column" gap="md">
        <Box flexDirection="row" gap="sm">
          {[
            { key: 'five', title: '5 GIỜ', pct: r, unit: 'hạn mức', lines: fiveLines, pace: fivePace },
            { key: 'week', title: 'TUẦN NÀY', pct: weekPct, unit: 'gói tuần', lines: weekLines, pace: weekPace },
          ].map(card => (
            <Box
              key={`limit-${card.key}`}
              flexDirection="column"
              gap="xs"
              padding="sm"
              borderStyle="round"
              borderDimColor
              flexGrow={1}
              flexShrink={1}
              width="50%"
            >
              <Box flexDirection="row" justifyContent="space-between" alignItems="center">
                <Text size="footnote" weight="semibold" dimColor>
                  {card.title}
                </Text>
                {card.pace && (
                  <Text size="caption" weight="semibold" color={card.pace.color}>
                    {card.pace.label}
                  </Text>
                )}
              </Box>
              <Box flexDirection="row" alignItems="flex-end" gap="xs">
                <Text size="title" weight="bold" tabular color={card.pct === null ? undefined : levelColor(card.pct)}>
                  {card.pct === null ? '–' : `${Math.round(card.pct)}%`}
                </Text>
                <Text size="caption" dimColor>
                  {card.unit}
                </Text>
              </Box>
              {bar(
                `bar-${card.key}`,
                withTick(
                  card.pct === null ? [] : [{ pct: Math.min(100, card.pct), color: levelColor(card.pct) }],
                  card.pace ? card.pace.expected : null,
                ),
              )}
              {card.lines.map(line => (
                <Text size="caption" dimColor wrap="truncate-end">
                  {line}
                </Text>
              ))}
            </Box>
          ))}
        </Box>

        {s && (s.combos?.length ?? 0) > 0 && (
          <Box flexDirection="column" gap="xs">
            <Text size="footnote" weight="semibold" dimColor>
              THEO MODEL · EFFORT
            </Text>
            <Box flexDirection="column" gap="sm" padding="sm" borderStyle="round" borderDimColor>
              {comboBars(s.combos ?? [], r, weekPct).map(row => (
                <Box key={`combo-${row.label}`} flexDirection="column" gap="xs">
                  <Box flexDirection="row" justifyContent="space-between">
                    <Text size="caption" dimColor>
                      {row.label}
                    </Text>
                    <Text size="caption" weight="semibold" tabular>
                      {row.total === null ? 'chưa có số' : `${planText(row.total)} ${row.suffix}`}
                    </Text>
                  </Box>
                  {bar(`bar-combo-${row.label}`, row.segs)}
                </Box>
              ))}
              <Box flexDirection="column" gap="xs" paddingTop="xs">
                {(s.combos ?? [])
                  .filter(x => x.wk.c > 0 || x.h5.c > 0)
                  .map(x => {
                    const all = s.combos ?? []
                    const wkShare = planShare(x.wk.c, all.reduce((n, y) => n + y.wk.c, 0), weekPct)
                    const h5Share = planShare(x.h5.c, all.reduce((n, y) => n + y.h5.c, 0), r)
                    const h5Text = h5Share === null ? '–' : x.h5.c === 0 ? '0%' : planText(h5Share)
                    return (
                      <Box
                        key={`combo-row-${x.model}-${x.effort}`}
                        flexDirection="row"
                        justifyContent="space-between"
                        alignItems="center"
                        gap="sm"
                      >
                        <Box flexDirection="row" gap="xs" flexShrink={1}>
                          <Text size="caption" color={comboColor(x.model, x.effort)}>
                            ●
                          </Text>
                          <Text size="caption" wrap="truncate-end">
                            {comboName(x.model, x.effort)}
                          </Text>
                        </Box>
                        <Box flexDirection="row" gap="xs" flexShrink={0}>
                          <Text size="caption" tabular dimColor>
                            {h5Text} 5h ·
                          </Text>
                          <Text size="caption" weight="semibold" tabular>
                            {wkShare === null ? '–' : planText(wkShare)} tuần
                          </Text>
                        </Box>
                      </Box>
                    )
                  })}
              </Box>
            </Box>
          </Box>
        )}

        <Box flexDirection="column" gap="xs">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center">
            <Text size="footnote" weight="semibold" dimColor>
              THEO TASK
            </Text>
            <Box flexDirection="row" gap="xs">
              <Button
                key="sort-recent"
                label="Gần đây"
                variant={sort === 'recent' ? 'primary' : 'secondary'}
                onPress={() => changeSort($, 'recent')}
              />
              <Button
                key="sort-tokens"
                label="Tốn nhất"
                variant={sort === 'tokens' ? 'primary' : 'secondary'}
                onPress={() => changeSort($, 'tokens')}
              />
              <Button key="refresh" label="↻" variant="secondary" onPress={() => refresh($)} />
            </Box>
          </Box>

          {error && <Text color="error">Lỗi quét log: {error}</Text>}
          {!s && !error && <Text dimColor>Đang quét log phiên…</Text>}

          {tasks.map(t => (
            <Box
              key={`task-${t.id}`}
              flexDirection="column"
              gap="xs"
              padding="sm"
              borderStyle="round"
              borderDimColor
            >
              <Box flexDirection="row" justifyContent="space-between" gap="sm">
                <Box flexShrink={1}>
                  <Text weight="semibold" wrap="truncate-end">
                    {t.h5.n > 0 ? '● ' : ''}
                    {t.title || `Chưa đặt tên · ${t.id.slice(0, 8)}`}
                  </Text>
                </Box>
                <Text weight="bold" tabular>
                  {headline(t)}
                </Text>
              </Box>
              {bar(`bar-task-${t.id}`, taskSegs(t, maxTask))}
              <Box flexDirection="row" justifyContent="space-between" gap="sm">
                <Text size="caption" dimColor wrap="truncate-end">
                  {[t.project, comboMix(t) || modelMix(t)].filter(Boolean).join(' · ')}
                </Text>
                <Text size="caption" dimColor>
                  {ago(t.last, now)}
                </Text>
              </Box>
            </Box>
          ))}
        </Box>

        {s && (
          <Text size="caption" dimColor>
            Cập nhật {clock(s.generatedAt)} · % theo model và task là ước tính
          </Text>
        )}
        </Box>
        )}
      </Box>
    )
    lastKey = key
    lastTree = tree
    return tree
  })
}
