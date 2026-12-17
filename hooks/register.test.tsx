import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { mergeReading } from './register'

const PANE = {
  plugin: 'token-meter',
  component: 'Pane',
  requestId: 'token-meter',
  props: {
    title: 'Token theo task / model',
    isFocused: false,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const usage = (n: number) => ({ in: 1, out: n, cr: n * 10, cw: n, n: 3, c: n / 1000 })

const SUMMARY = {
  generatedAt: Date.parse('2026-12-16T03:00:00Z'),
  days: 7,
  scanMs: 80,
  h5From: 0,
  wkFrom: 0,
  taskCount: 1,
  models: [{ model: 'claude-opus-5-5', h5: usage(1000), today: usage(2000), d7: usage(5000), wk: usage(4000) }],
  efforts: [
    { effort: 'medium', h5: usage(600), today: usage(1200), d7: usage(3000), wk: usage(2400) },
    { effort: 'xhigh', h5: usage(400), today: usage(800), d7: usage(2000), wk: usage(1600) },
  ],
  combos: [
    { model: 'claude-opus-5-5', effort: 'xhigh', h5: usage(400), today: usage(800), d7: usage(2000), wk: usage(1600) },
    { model: 'claude-opus-5-5', effort: 'medium', h5: usage(600), today: usage(1200), d7: usage(3000), wk: usage(2400) },
  ],
  tasks: [
    {
      id: 'abc12345-0000',
      title: 'Viết báo cáo tuần',
      project: 'demo-app',
      first: Date.parse('2026-12-15T03:00:00Z'),
      last: Date.parse('2026-12-16T02:00:00Z'),
      d7: usage(5000),
      h5: usage(1000),
      wk: usage(4000),
      models: [{ model: 'claude-opus-5-5', ...usage(5000) }],
      efforts: [{ effort: 'xhigh', ...usage(5000) }],
      combos: [{ model: 'claude-opus-5-5', effort: 'xhigh', ...usage(5000) }],
    },
  ],
}

type Reading = { percentUsed: number; resetsAt?: string; readAt: number }

/** Dựng các handler chung; `files` là ổ đĩa giả cho file số hạn mức dùng chung. */
function setup(
  on: On,
  usage: { kind: string; percentUsed: number; resetsAt?: string }[],
  files: Map<string, string>,
  toasts: string[],
) {
  const store = new Map<string, { value: unknown; version: number }>()
  on('command.register', () => ({ value: { command: 'token-meter' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000 }, rateLimits: usage } }))
  on('clock.now', () => ({ value: Date.parse('2026-12-16T03:00:00Z') }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/test' : undefined }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      // Lần dò python (`-c`) trả "3"; lần chạy scan.py trả bảng tổng hợp.
      stdout: e.argv.includes('-c') ? '3\n' : JSON.stringify(SUMMARY),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('store.get', (_, e) => {
    const held = store.get(e.key)
    return { value: held?.value, version: held?.version ?? 0 }
  })
  on('store.set', (_, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text ?? '')
    return { value: undefined }
  })
}

const LIMITS = '/home/test/.claude/token-meter/limits.json'

test('phiên rảnh mở lại không lấy số cũ đè số mới của phiên khác', async ($, on) => {
  const files = new Map<string, string>()
  // Phiên khác vừa ghi 99% của cửa sổ 5 giờ hiện tại; tuần cùng cửa sổ 69%.
  const fresh = {
    fiveHour: { percentUsed: 99, resetsAt: '2026-12-16T05:00:00Z', readAt: 1 },
    sevenDay: { percentUsed: 69, resetsAt: '2026-12-18T08:00:00Z', readAt: 1 },
  }
  files.set(LIMITS, JSON.stringify(fresh))
  // Phiên này mang số cũ từ lần trả lời gần nhất của nó: cùng cửa sổ nhưng thấp hơn,
  // và một số tuần của cửa sổ TRƯỚC.
  setup(on, [
    { kind: 'five_hour', percentUsed: 91, resetsAt: '2026-12-16T05:00:00Z' },
    { kind: 'seven_day', percentUsed: 90, resetsAt: '2026-12-11T08:00:00Z' },
  ], files, [])

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const saved = JSON.parse(files.get(LIMITS) ?? '{}') as { fiveHour: Reading; sevenDay: Reading }
  expect(saved.fiveHour.percentUsed).toBe(99)
  expect(saved.sevenDay.percentUsed).toBe(69)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toContain('99%')
  await ui.unmount()
})

test('số của cửa sổ đã reset thua số của cửa sổ còn hiệu lực, và được ghi vào file chung', async ($, on) => {
  const files = new Map<string, string>()
  files.set(LIMITS, JSON.stringify({
    fiveHour: { percentUsed: 99, resetsAt: '2026-12-16T00:00:00Z', readAt: 1 },
    sevenDay: null,
  }))
  setup(on, [{ kind: 'five_hour', percentUsed: 12, resetsAt: '2026-12-16T05:00:00Z' }], files, [])

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const saved = JSON.parse(files.get(LIMITS) ?? '{}') as { fiveHour: Reading }
  expect(saved.fiveHour.percentUsed).toBe(12)
  expect(saved.fiveHour.resetsAt).toBe('2026-12-16T05:00:00Z')
})

test('bảng hiện cửa sổ 5 giờ và task, cảnh báo khi qua 70%', async ($, on) => {
  const toasts: string[] = []
  const store = new Map<string, { value: unknown; version: number }>()
  const files = new Map<string, string>()
  on('fs.read', (_, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })

  on('command.register', () => ({ value: { command: 'token-meter' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 200000 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 75, resetsAt: '2026-12-16T05:00:00Z' },
        { kind: 'seven_day', percentUsed: 41, resetsAt: '2026-12-20T00:00:00Z' },
      ],
    },
  }))
  on('clock.now', () => ({ value: Date.parse('2026-12-16T03:00:00Z') }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/test' : undefined }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      // Lần dò python (`-c`) trả "3"; lần chạy scan.py trả bảng tổng hợp.
      stdout: e.argv.includes('-c') ? '3\n' : JSON.stringify(SUMMARY),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('store.get', (_, e) => {
    const held = store.get(e.key)
    return { value: held?.value, version: held?.version ?? 0 }
  })
  on('store.set', (_, e) => {
    const version = (store.get(e.key)?.version ?? 0) + 1
    store.set(e.key, { value: e.value, version })
    return { value: { isSet: true, version } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text ?? '')
    return { value: undefined }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'desktop') expect(await ui.find({ type: 'Text', text: /THEO TASK/ })).toBeTruthy()
    if (surface === 'desktop') expect(await ui.find({ type: 'Text', text: /THEO MODEL · EFFORT/ })).toBeTruthy()
    if (surface === 'terminal') expect((await ui.find({ type: 'Text' }))?.text).toContain('75%')
    else expect(await ui.find({ type: 'Text', text: /5 GIỜ/ })).toBeTruthy()
    await ui.unmount()
  }
  expect(toasts.some(t => t.includes('75%'))).toBe(true)
})

test('Windows: không có HOME thì dùng USERPROFILE, python3 là lối tắt Store thì dùng python', async ($, on) => {
  const runs: string[][] = []
  on('fs.read', () => {
    throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
  })
  on('fs.write', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'token-meter' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] } }))
  on('clock.now', () => ({ value: Date.parse('2026-12-16T03:00:00Z') }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined, version: 0 }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('env.get', (_, e) => ({ value: e.name === 'USERPROFILE' ? 'C:\\Users\\chi' : undefined }))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    // Lối tắt Store: chạy được nhưng không in phiên bản, thoát mã 9009.
    if (e.argv[0] === 'python3') return { value: { exitCode: 9009, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const stdout = e.argv.includes('-c') ? '3\n' : JSON.stringify(SUMMARY)
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // Quét chạy nền sau session.start: nhường lượt cho tới khi lệnh scan.py được gọi.
  for (let i = 0; i < 500 && !runs.some(r => r.includes('-I')); i++) await Promise.resolve()

  const scanRun = runs.find(r => r.includes('-I'))
  expect(scanRun?.[0]).toBe('python')
  expect(scanRun).toContain('C:\\Users\\chi/.claude/projects')
  expect(scanRun).toContain('C:\\Users\\chi/.claude/token-meter/cache.json')
})

test('số đọc mới nhất thắng, kể cả khi % thấp hơn hoặc mốc reset dời sớm hơn', () => {
  const now = Date.parse('2026-12-17T07:40:00Z')
  // Ngày 17/12: file giữ 96% / reset 14:00 đọc lúc 07:30; số thật mới đọc lúc 07:39 là 91% / reset 08:00 ngày 18.
  const old = { percentUsed: 96, resetsAt: '2026-12-18T14:00:00Z', readAt: Date.parse('2026-12-17T07:30:00Z') }
  const fresh = { percentUsed: 91, resetsAt: '2026-12-18T08:00:00Z', readAt: Date.parse('2026-12-17T07:39:00Z') }
  expect(mergeReading(old, fresh, now)?.percentUsed).toBe(91)
  expect(mergeReading(fresh, old, now)?.percentUsed).toBe(91)
  // Số phiên rảnh mang theo (dấu 0) không đè được số mới.
  expect(mergeReading(fresh, { ...old, readAt: 0 }, now)?.percentUsed).toBe(91)
})
