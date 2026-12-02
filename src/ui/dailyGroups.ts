import { BLOCK_XP, type Quest, type Summary } from '../engine'

const left = (ms: number) => {
  if (ms <= 0) return 'closed'
  const m = Math.round(ms / 60000)
  return m >= 60 ? `closes in ${Math.floor(m / 60)}h ${m % 60}m` : `closes in ${m}m`
}

interface Group {
  key: string
  title: string | null
  quests: Quest[]
  note: (now: Date) => string
}

/** Dailies in order: your Core 3 first, then the morning run, the evening run and the rest. */
export function dailyGroups(dailies: Quest[], summary: Summary): Group[] {
  const m = summary.motivation
  const core = dailies.filter(q => m.core.includes(q.id))
  const rest = dailies.filter(q => !m.core.includes(q.id))
  const inBlock = (b: 'morning' | 'evening') => rest.filter(q => m.blocks[b].ids.includes(q.id))
  const anytime = rest.filter(q => !m.blocks.morning.ids.includes(q.id) && !m.blocks.evening.ids.includes(q.id))
  const runNote = (b: 'morning' | 'evening') => (now: Date) => {
    const s = m.blocks[b]
    if (s.cleared) return `cleared ✓ +${BLOCK_XP} XP`
    return `${s.done}/${s.ids.length} · ${left(s.deadline - now.getTime())} · clear it in time for +${BLOCK_XP} XP`
  }
  const groups: Group[] = []
  const hasPlan = core.length > 0 || m.blocks.morning.ids.length > 0 || m.blocks.evening.ids.length > 0
  if (core.length) groups.push({ key: 'core', title: '★ Core', quests: core, note: () => `${core.filter(q => summary.todayDone.has(q.id)).length}/${core.length} · these decide a good day` })
  if (inBlock('morning').length) groups.push({ key: 'morning', title: '☀ Morning run', quests: inBlock('morning'), note: runNote('morning') })
  if (inBlock('evening').length) groups.push({ key: 'evening', title: '🌙 Evening run', quests: inBlock('evening'), note: runNote('evening') })
  if (anytime.length) groups.push({ key: 'any', title: hasPlan ? 'Anytime (bonus)' : null, quests: anytime, note: () => '' })
  return groups
}

