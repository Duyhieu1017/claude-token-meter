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

async function limitsPath($: EngineInterface) {
  const dir = await claudeDir($)
  return dir ? `${dir}/${LIMITS_FILE}` : null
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
) {
  const now = await $.clock.now()
  // Chưa gửi câu nào trong phiên này ⇒ số này là của lần trả lời cũ (có khi hàng giờ trước):
  // đóng dấu 0 để nó chỉ lấp chỗ trống, không đè số mới của phiên khác.
  const stamp = hasPrompted ? now : 0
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

    const usage = await $.session.usage()
    await takeReading($, usage.rateLimits)

    void $.ui.open({ id: PANE, title: TITLE })
    void scanQuiet($)
    timer?.cancel?.()
    timer = $.clock.every(POLL_MS, () => void scanQuiet($))

    return started
  })

  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    if (e.changed.includes('rateLimits')) await takeReading($, e.rateLimits)
    return result
  })

  on('prompt.submit', async ($, e, next) => {
    hasPrompted = true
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
    const key = `${e.surface}|${dataVersion}|${isLoading}|${Math.floor(Date.now() / 60_000)}`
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
          `Ngưỡng ${limitPercent}% · chỉ cảnh báo`,
        ].filter(Boolean)
      : ['Chờ câu trả lời đầu tiên của model']
    const weekLines = week
      ? [
          week.resetsAt
            ? `Reset sau ${countdown(Date.parse(week.resetsAt) - now)} (${when(Date.parse(week.resetsAt), now)})`
            : '',
          s ? `Máy này ${s.days} ngày: ${fmt(s.models.reduce((n, m) => n + total(m.d7), 0))} token` : '',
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
    const taskFive = (t: TaskRow) => planShare(t.h5.c, h5Cost, r)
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

    const tree = (
      <Box flexDirection="column" gap="md" padding="sm">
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
                  {t.h5.n > 0 ? `5 giờ: ${taskFive(t) === null ? fmt(total(t.h5)) : planText(taskFive(t) ?? 0)} · ` : ''}
                  {ago(t.last, now)}
                </Text>
              </Box>
            </Box>
          ))}
        </Box>

        {s && (
          <Text size="caption" dimColor>
            Máy này · {s.taskCount} task trong {s.days} ngày · cập nhật {clock(s.generatedAt)} · ● = có chạy trong 5
            giờ qua · % gói là ước tính: lấy % thật của Anthropic chia theo chi phí tương đương (Opus nặng gấp đôi
            Sonnet, đọc cache rất nhẹ)
          </Text>
        )}
      </Box>
    )
    lastKey = key
    lastTree = tree
    return tree
  })
}
