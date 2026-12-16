import { expect, test } from 'claude-code/testing'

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
    },
  ],
}

test('bảng hiện cửa sổ 5 giờ và task, cảnh báo khi qua 70%', async ($, on) => {
  const toasts: string[] = []
  const store = new Map<string, { value: unknown; version: number }>()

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
  on('env.get', () => ({ value: '/home/test' }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify(SUMMARY), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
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
    if (surface === 'desktop') expect(await ui.find({ type: 'Text', text: /THEO EFFORT/ })).toBeTruthy()
    if (surface === 'terminal') expect((await ui.find({ type: 'Text' }))?.text).toContain('75%')
    else expect(await ui.find({ type: 'Text', text: /5 GIỜ/ })).toBeTruthy()
    await ui.unmount()
  }
  expect(toasts.some(t => t.includes('75%'))).toBe(true)
})
