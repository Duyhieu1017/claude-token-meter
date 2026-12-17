import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { compareVersions, mergeReading } from './register'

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
  requests: string[][] = [],
  context: () => { window: number; tokens?: number } = () => ({ window: 200000 }),
  env: Record<string, string> = {},
) {
  const store = new Map<string, { value: unknown; version: number }>()
  on('command.register', () => ({ value: { command: 'token-meter' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: { startedAt: 0, context: context(), rateLimits: usage } }))
  on('clock.now', () => ({ value: Date.parse('2026-12-16T03:00:00Z') }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/test' : env[e.name] }))
  on('process.run', (_, e) => {
    if (e.argv.some(arg => arg.endsWith('/history.py'))) {
      const id = '22222222-2222-4222-8222-222222222222'
      const row = { id, title: 'Thử mở từ A', profile: 'there', path: `/home/test/.claude/projects/demo/${id}.jsonl`, last: HISTORY_LAST }
      const stdout = JSON.stringify({
        rows: [{ ...row, accounts: [ACCOUNTS[1]?.account] }],
        here: ACCOUNTS[0],
        there: ACCOUNTS[1],
        accounts: ACCOUNTS,
      })
      return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (e.argv[0] === '/usr/bin/swift') {
      requests.push([...e.argv])
      return { value: { exitCode: 0, stdout: 'SENT', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    }
    return {
      value: {
        exitCode: 0,
        // Lần dò python (`-c`) trả "3"; lần chạy scan.py trả bảng tổng hợp.
        stdout: e.argv.includes('-c') ? '3\n' : JSON.stringify(SUMMARY),
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      },
    }
  })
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

/** Lần hoạt động cuối của phiên giả trong tab Phiên các tài khoản. */
let HISTORY_LAST = 123
let ACCOUNTS: { account: string; label: string; profile: string; here: boolean; plan?: { t: number; fh?: number; sd?: number } }[] = []
const TWO_ACCOUNTS = [
  { account: 'aaaa1111-0000-4000-8000-000000000000', label: 'chinh@example.com', profile: 'Claude', here: true },
  { account: 'bbbb2222-0000-4000-8000-000000000000', label: 'phu@example.com', profile: 'Claude-Second', here: false },
]
ACCOUNTS = TWO_ACCOUNTS

const LIMITS = '/home/test/.claude/token-meter/limits.json'

test('ẩn nút cho phiên từ xa', async ($, on) => {
  setup(on, [], new Map(), [])
  on('session.info', () => ({ value: { platform: 'macos', isWorkspaceRemote: true, transcriptPath: '/tmp/test.jsonl' } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Button', key: 'resume-other-desktop' })).toBeFalsy()
  await ui.unmount()
})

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


test('Lịch sử A/B mở đúng ID đã chọn trong cửa sổ hiện tại', async ($, on) => {
  const requests: string[][] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], new Map(), [], requests)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  await ui.press({ key: 'tab-sessions' })
  await ui.press({ key: `open-${target}` })
  expect(requests[0]?.slice(-3)).toEqual([target, `/home/test/.claude/projects/demo/${target}.jsonl`, 'here'])
  await ui.unmount()
})

test('hai tài khoản trên một máy: mỗi tài khoản một file hạn mức, không đè nhau', async ($, on) => {
  const files = new Map<string, string>()
  const A = '6786a6b3-eabd-4b53-9145-73b1f3557bc7'
  const B = 'c35b841e-ff46-4af1-aa31-56a76cd1ec1c'
  // Tài khoản B đã ghi 96% của nó.
  files.set(
    `/home/test/.claude/token-meter/limits-${B}.json`,
    JSON.stringify({ fiveHour: null, sevenDay: { percentUsed: 96, resetsAt: '2026-12-18T14:00:00Z', readAt: 9e15 } }),
  )
  setup(on, [{ kind: 'seven_day', percentUsed: 91, resetsAt: '2026-12-18T08:00:00Z' }], files, [], [], undefined, {
    CLAUDE_CODE_ACCOUNT_UUID: A,
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const a = JSON.parse(files.get(`/home/test/.claude/token-meter/limits-${A}.json`) ?? '{}') as { sevenDay: Reading }
  expect(a.sevenDay.percentUsed).toBe(91)
  const b = JSON.parse(files.get(`/home/test/.claude/token-meter/limits-${B}.json`) ?? '{}') as { sevenDay: Reading }
  expect(b.sevenDay.percentUsed).toBe(96)
  expect(files.has(LIMITS)).toBe(false)
})

test('panel hiện sẵn phiên của hai tài khoản, bấm là mở trong cửa sổ này', async ($, on) => {
  const requests: string[][] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], new Map(), [], requests)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  // Danh sách đọc nền sau khi mở phiên: nhường lượt cho tới khi có.
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  // Mặc định ở tab Tài khoản này: chưa thấy dòng phiên cho tới khi sang tab Phiên.
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeFalsy()
  await ui.press({ key: 'tab-sessions' })
  expect(await ui.find({ key: 'history-query' })).toBeTruthy()
  await ui.press({ key: `open-${target}` })
  expect(requests[0]?.slice(-3)).toEqual([target, `/home/test/.claude/projects/demo/${target}.jsonl`, 'here'])
  await ui.unmount()
})

test('danh sách phiên ghi tên tài khoản; nút Chuyển tài khoản xổ danh sách và gửi phiên sang cửa sổ kia', async ($, on) => {
  const requests: string[][] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], new Map(), [], requests, () => ({ window: 1_000_000, tokens: 540_000 }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  // Mặc định ở tab Tài khoản này: chưa thấy dòng phiên cho tới khi sang tab Phiên.
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeFalsy()
  await ui.press({ key: 'tab-sessions' })
  expect(await ui.find({ type: 'Button', key: 'resume-other-desktop' })).toBeFalsy()
  // Tab Phiên các tài khoản: dòng phiên ghi tên tài khoản; quay về tab Tài khoản này để chuyển.
  expect(await ui.find({ type: 'Text', text: /phu@example\.com · / })).toBeTruthy()
  // Lọc theo tài khoản: phiên của phu@ ẩn khi chọn chinh@, hiện lại khi chọn phu@ hoặc Tất cả.
  await ui.select({ key: 'filter-account', value: 'aaaa1111-0000-4000-8000-000000000000' })
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeFalsy()
  await ui.select({ key: 'filter-account', value: 'bbbb2222-0000-4000-8000-000000000000' })
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeTruthy()
  await ui.select({ key: 'filter-account', value: 'all' })
  await ui.press({ key: 'tab-usage' })
  // Nút Tài khoản: xổ danh sách, có nút Thu gọn trước (không tự thu gọn), chọn là gửi phiên sang cửa sổ kia.
  expect(await ui.find({ type: 'Button', key: 'switch-session-bbbb2222-0000-4000-8000-000000000000' })).toBeFalsy()
  await ui.press({ key: 'switch-account' })
  expect(await ui.find({ type: 'Text', text: /540K token/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'compact-first' })).toBeTruthy()
  const B = 'bbbb2222-0000-4000-8000-000000000000'
  await ui.press({ key: `switch-session-${B}` })
  expect(requests[0]?.slice(-4)).toEqual([id, `/home/test/.claude/projects/demo/${id}.jsonl`, 'to', 'Claude-Second'])
  expect(await ui.find({ type: 'Button', key: `switch-session-${B}` })).toBeFalsy()
  // Chỉ chuyển tài khoản: chỉ đưa cửa sổ của hồ sơ đó lên, không mở phiên nào.
  await ui.press({ key: 'switch-account' })
  await ui.press({ key: `switch-only-${B}` })
  expect(requests[1]?.slice(-2)).toEqual(['focus', 'Claude-Second'])
  // Đóng app của tài khoản đó.
  await ui.press({ key: 'switch-account' })
  await ui.press({ key: `quit-${B}` })
  expect(requests[2]?.slice(-2)).toEqual(['quit', 'Claude-Second'])
  await ui.unmount()
})

test('phiên hiện tại đang chạy vẫn mở được phiên khác; chỉ chuyển chính nó mới phải đợi', async ($, on) => {
  const requests: string[][] = []
  const toasts: string[] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'busy' },
  } }))
  setup(on, [], new Map(), toasts, requests)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  // Mặc định ở tab Tài khoản này: chưa thấy dòng phiên cho tới khi sang tab Phiên.
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeFalsy()
  await ui.press({ key: 'tab-sessions' })
  // Mở phiên khác trong cửa sổ này: được, dù phiên hiện tại đang chạy.
  await ui.press({ key: `open-${target}` })
  expect(requests.length).toBe(1)
  expect(requests[0]?.slice(-3)).toEqual([target, `/home/test/.claude/projects/demo/${target}.jsonl`, 'here'])
  // Chuyển chính phiên đang chạy sang tài khoản kia: phải đợi.
  await ui.press({ key: 'switch-account' })
  // Đang chạy thì không hiện nút chuyển phiên, chỉ báo khi nào chuyển được; vẫn mở được cửa sổ.
  expect(await ui.find({ type: 'Button', key: 'switch-session-bbbb2222-0000-4000-8000-000000000000' })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /khi lượt xong/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'switch-only-bbbb2222-0000-4000-8000-000000000000' })).toBeTruthy()
  expect(requests.length).toBe(1)
  await ui.unmount()
})

test('ba tài khoản: danh sách xổ xuống có đủ hai tài khoản khác, chuyển đúng hồ sơ, có nút Thêm tài khoản', async ($, on) => {
  const requests: string[][] = []
  const toasts: string[] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const C = 'cccc3333-0000-4000-8000-000000000000'
  ACCOUNTS = [
    ...TWO_ACCOUNTS,
    { account: C, label: 'ba@example.com', profile: 'Claude-3', here: false, plan: { t: 1, sd: 42 } },
  ]
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], new Map(), toasts, requests)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  await ui.press({ key: 'switch-account' })
  expect(await ui.find({ type: 'Button', key: 'switch-session-bbbb2222-0000-4000-8000-000000000000' })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `switch-session-${C}` })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /tuần 42%/ })).toBeTruthy()
  await ui.press({ key: `switch-session-${C}` })
  expect(requests[0]?.slice(-2)).toEqual(['to', 'Claude-3'])
  await ui.press({ key: 'switch-account' })
  await ui.press({ key: 'add-account' })
  expect(requests[1]?.slice(-1)).toEqual(['add'])
  await ui.unmount()
  ACCOUNTS = TWO_ACCOUNTS
})

test('tài khoản này sắp hết: không chèn dòng gợi ý, danh sách Tài khoản đánh dấu tài khoản nên dùng', async ($, on) => {
  const requests: string[][] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const [A, B] = TWO_ACCOUNTS
  const C = 'cccc3333-0000-4000-8000-000000000000'
  ACCOUNTS = [
    { ...A!, plan: { t: 1, fh: 20, sd: 95 } },
    { ...B!, plan: { t: 1, fh: 15, sd: 98 } },
    { account: C, label: 'ba@example.com', profile: 'Claude-3', here: false, plan: { t: 1, fh: 5, sd: 30 } },
  ]
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], new Map(), [], requests)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'switch-account' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  // Giao diện giống mọi cửa sổ: không chèn dòng "Sắp hết hạn mức" + nút Chuyển phiên.
  expect(await ui.find({ type: 'Button', key: `suggest-${C}` })).toBeFalsy()
  expect(await ui.find({ type: 'Text', text: /Sắp hết hạn mức/ })).toBeFalsy()
  // Trong danh sách: ba@ (còn dư nhiều nhất) được đánh dấu nên dùng.
  await ui.press({ key: 'switch-account' })
  expect(await ui.find({ type: 'Text', text: /nên dùng/ })).toBeTruthy()
  await ui.unmount()
  ACCOUNTS = TWO_ACCOUNTS
})

test('so bản: bản chính thức mới hơn beta cùng số, beta.15 mới hơn beta.9', () => {
  expect(compareVersions('0.8.0', '0.8.0-beta.15')).toBeGreaterThan(0)
  expect(compareVersions('0.8.0-beta.15', '0.8.0-beta.9')).toBeGreaterThan(0)
  expect(compareVersions('0.8.1', '0.8.0')).toBeGreaterThan(0)
  expect(compareVersions('0.7.3', '0.8.0-beta.1')).toBeLessThan(0)
  expect(compareVersions('0.8.0', '0.8.0')).toBe(0)
})


test('Nén: cửa sổ nhận ghi yêu cầu; phiên gốc nén trước rồi mới chép sang đúng hồ sơ', async ($, on) => {
  const requests: string[][] = []
  const files = new Map<string, string>()
  const order: string[] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  ACCOUNTS = TWO_ACCOUNTS
  // Phiên đang mở là phiên gốc của yêu cầu (vai tài khoản cũ).
  let sessionId = id
  on('session.id', () => ({ value: sessionId }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${sessionId}.jsonl`, state: { status: 'idle' },
  } }))
  on('session.compact', () => {
    order.push('compact')
    return { messages: [{ role: 'user' as const, text: 'Tóm tắt', toolUses: [] }] }
  })
  // Cửa sổ khác đã gửi yêu cầu cho phiên này; phiên mở ra là nhận ngay.
  const REQ = '/home/test/.claude/token-meter/requests.json'
  files.set(REQ, JSON.stringify([{
    id: 'r1', session: id, path: `/home/test/.claude/projects/demo/${id}.jsonl`, to: 'Claude-3', from: 'Claude',
    fromLabel: 'chinh@example.com', state: 'pending', at: Date.parse('2026-12-16T03:00:00Z'),
  }]))
  setup(on, [], files, [], requests, () => ({ window: 1_000_000, tokens: 500_000 }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const state = () => (JSON.parse(files.get(REQ) ?? '[]') as { state: string }[])[0]?.state
  for (let i = 0; i < 20000 && state() !== 'sent' && state() !== 'failed'; i++) await Promise.resolve()
  expect(order).toEqual(['compact'])
  expect(requests.at(-1)?.slice(-4)).toEqual([id, `/home/test/.claude/projects/demo/${id}.jsonl`, 'to', 'Claude-3'])
  const saved = JSON.parse(files.get(REQ) ?? '[]') as { state: string }[]
  expect(saved[0]?.state).toBe('sent')
  void target
})

test('Nén: bấm ở cửa sổ nhận thì ghi yêu cầu nhờ tài khoản gốc nén rồi chép về đây', async ($, on) => {
  HISTORY_LAST = Date.parse('2026-12-16T02:58:00Z')
  const files = new Map<string, string>()
  const toasts: string[] = []
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  ACCOUNTS = TWO_ACCOUNTS
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], files, toasts, [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  await ui.press({ key: 'tab-sessions' })
  // Phiên của tài khoản khác có cả hai nút Sao chép / Nén.
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeTruthy()
  await ui.press({ key: `compact-${target}` })
  const saved = JSON.parse(files.get('/home/test/.claude/token-meter/requests.json') ?? '[]') as {
    session: string
    to: string
    from: string
    state: string
  }[]
  expect(saved[0]).toMatchObject({ session: target, to: 'Claude', from: 'Claude-Second', state: 'pending' })
  expect(toasts.some(t => t.includes('phu@example.com'))).toBe(true)
  await ui.unmount()
  HISTORY_LAST = 123
})

test('Nén: phiên lâu không hoạt động thì chỉ có Sao chép, không có Nén', async ($, on) => {
  const files = new Map<string, string>()
  const id = '11111111-1111-4111-8111-111111111111'
  const target = '22222222-2222-4222-8222-222222222222'
  ACCOUNTS = TWO_ACCOUNTS
  on('session.id', () => ({ value: id }))
  on('session.info', () => ({ value: {
    platform: 'macos', transcriptPath: `/home/test/.claude/projects/demo/${id}.jsonl`, state: { status: 'idle' },
  } }))
  setup(on, [], files, [], [])
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (let i = 0; i < 50 && !(await ui.find({ type: 'Button', key: 'tab-sessions' })); i++) {
    await ui.unmount()
    await Promise.resolve()
    ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  }
  await ui.press({ key: 'tab-sessions' })
  expect(await ui.find({ type: 'Button', key: `open-${target}` })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: `compact-${target}` })).toBeFalsy()
  await ui.unmount()
})
