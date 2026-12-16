export type Usage = { in: number; out: number; cr: number; cw: number; n: number; c: number }

export type ModelRow = { model: string; h5: Usage; today: Usage; d7: Usage; wk: Usage }

export type EffortRow = { effort: string; h5: Usage; today: Usage; d7: Usage; wk: Usage }

export type ComboRow = { model: string; effort: string; h5: Usage; today: Usage; d7: Usage; wk: Usage }

export type TaskRow = {
  id: string
  title: string
  project: string
  first: number
  last: number
  d7: Usage
  h5: Usage
  wk: Usage
  models: (Usage & { model: string })[]
  efforts?: (Usage & { effort: string })[]
  combos?: (Usage & { model: string; effort: string })[]
}

export type Summary = {
  generatedAt: number
  days: number
  scanMs: number
  h5From: number
  wkFrom: number
  taskCount: number
  models: ModelRow[]
  efforts?: EffortRow[]
  combos?: ComboRow[]
  tasks: TaskRow[]
}

export type FiveHour = { percentUsed: number; resetsAt?: string; readAt: number }

export type Sort = 'recent' | 'tokens'

declare module 'claude-code' {
  interface PluginState {
    'token-meter': {
      summary: Shaped<Summary | null>
      fiveHour: Shaped<FiveHour | null>
      sevenDay: Shaped<FiveHour | null>
      error: string | null
      sort: Sort
    }
  }
}
