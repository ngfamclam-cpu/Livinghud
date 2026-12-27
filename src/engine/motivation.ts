// Reasons to do your dailies that pull instead of push (owner, Dec 2026: "missing
// the dailies building up, and the penalty zone is kind of annoying... think of
// something else that would incentive me more"; owner picked all of): a fresh
// start each day, a comeback bonus, bad-day mode, Core 3, morning/evening runs,
// nudges at your usual times, "earn your weekend", a weekly chest and cheering
// pets. Pure rules only.

import { DEFAULT_MIN_RATE, fellShort, goodDay, type PlayLog } from './incentives'
import { addDays } from './time'

// ---- Comeback: the first good day after a miss pays double daily XP ----

export const COMEBACK_MULT = 2

/** Yesterday fell short (not a Recovery Day), so today is a comeback day. */
export function comebackDay(log: PlayLog, today: string, start: string, minRate = DEFAULT_MIN_RATE): boolean {
  const y = addDays(today, -1)
  return y >= start && fellShort(log, y, minRate)
}

// ---- Core 3 ----

export const CORE_MAX = 3

// ---- Earn your weekend: the weekend menu opens after 5 good days out of the last 7 ----

export const WEEKEND_GOOD_DAYS = 5

export function weekendGate(log: PlayLog, today: string, start: string, minRate = DEFAULT_MIN_RATE): { good: number; needed: number; open: boolean } {
  let good = 0
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, -i)
    // Days before you started count in your favour, so a new player isn't locked out.
    if (d < start || goodDay(log, d, minRate)) good++
  }
  return { good, needed: WEEKEND_GOOD_DAYS, open: good >= WEEKEND_GOOD_DAYS }
}

// ---- The weekly chest: good days fill it, misses shrink it, opens on Sunday ----

export const CHEST_XP_PER_POINT = 15
/** Dollars per point at a $150 budget (scaled like the other surprise pay). */
export const CHEST_PAY_PER_POINT = 1
/** Points needed for the chest to hold a card pack. */
export const CHEST_PACK_POINTS = 5

export function mondayOf(day: string): string {
  const dow = new Date(`${day}T12:00:00`).getDay()
  return addDays(day, -((dow + 6) % 7))
}

/**
 * The chest for the week starting `monday`: +1 per good day, -0.5 per finished
 * day that fell short (today only adds, it can't shrink yet). Never below 0.
 */
export function chestPoints(log: PlayLog, monday: string, today: string, start: string, minRate = DEFAULT_MIN_RATE): number {
  let pts = 0
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i)
    if (d > today) break
    if (d < start) continue
    if (goodDay(log, d, minRate)) pts += 1
    else if (d < today && log.dailies.some(q => q.since <= d)) pts -= 0.5
  }
  return Math.max(0, Math.floor(pts))
}

/** Which chest can be opened today: this week's on Sunday, or last week's (until opened). */
export function openableChest(today: string, opened: Set<string>): string | null {
  const thisWeek = mondayOf(today)
  const isSunday = new Date(`${today}T12:00:00`).getDay() === 0
  if (isSunday && !opened.has(thisWeek)) return thisWeek
  const last = addDays(thisWeek, -7)
  return opened.has(last) ? null : last
}

// ---- Morning and evening runs ----

export type DailyBlock = 'morning' | 'evening'
export const BLOCK_XP = 15
export const MORNING_ENDS = 12 * 60

const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** When a run closes on a game day (ms): morning at noon, evening at bedtime. */
export function blockDeadline(block: DailyBlock, day: string, wakeTime: string, bedTime: string): number {
  const [y, m, d] = day.split('-').map(Number)
  if (block === 'morning') return new Date(y, m - 1, d, 12).getTime()
  let bed = minutesOf(bedTime)
  if (bed <= minutesOf(wakeTime)) bed += 24 * 60
  return new Date(y, m - 1, d, 0, bed).getTime()
}

export interface BlockInput {
  blocks: Record<string, DailyBlock>
  /** Dailies due per day. */
  dueOn: (day: string) => string[]
  /** When each daily was cleared on a day. */
  clearedAt: (day: string, questId: string) => number | null
  wakeTime: string
  bedTime: string
}

/** A run is cleared when every daily in it was done before it closed. */
export function blockCleared(i: BlockInput, block: DailyBlock, day: string): boolean | null {
  const ids = i.dueOn(day).filter(id => i.blocks[id] === block)
  if (!ids.length) return null
  const deadline = blockDeadline(block, day, i.wakeTime, i.bedTime)
  return ids.every(id => {
    const at = i.clearedAt(day, id)
    return at !== null && at <= deadline
  })
}

// ---- Nudges at your usual time ----

/** Minute of the day you usually clear a daily (median of the last 14 clears), or null with fewer than 3. */
export function usualMinute(times: number[]): number | null {
  const mins = times.slice(-14).map(t => {
    const d = new Date(t)
    return d.getHours() * 60 + d.getMinutes()
  }).sort((a, b) => a - b)
  if (mins.length < 3) return null
  return mins[Math.floor(mins.length / 2)]
}

// ---- Pets cheer you on ----

export function cheerLine(name: string, left: number, total: number, minutesToBed: number | null): string | null {
  if (total === 0) return null
  if (left === 0) return `*does a victory lap* All done! ${name} is so proud of you.`
  if (minutesToBed !== null && minutesToBed <= 180 && minutesToBed > 0) return `${left} left and the night's still young. ${name} believes in you!`
  if (left === 1) return `Just one more! ${name} is bouncing with excitement.`
  if (left <= Math.ceil(total / 2)) return `Over halfway there. ${name} is cheering you on.`
  return null
}

// ---- Daily login chest (owner, Dec 2026: "i haven't touched this app in forever, help motivate or punish me") ----

/** Days in a row you've opened the app, ending today (or yesterday if today isn't claimed yet). */
export function loginStreak(days: Set<string>, today: string): number {
  let d = days.has(today) ? today : addDays(today, -1)
  let n = 0
  while (days.has(d)) {
    n++
    d = addDays(d, -1)
  }
  return n
}

export interface LoginReward {
  xp: number
  /** A card pack of at least this rarity. */
  pack: 'rare' | 'epic' | 'legendary' | null
  egg: boolean
  title: string
}

/** What day N of your login streak gives: more XP each day, a pack every 7th day, an egg on the 14th, a legendary pack on the 30th. */
export function loginReward(streak: number): LoginReward {
  const xp = Math.min(60, 10 + 5 * (streak - 1))
  if (streak > 0 && streak % 30 === 0) return { xp: xp + 100, pack: 'legendary', egg: false, title: `Day ${streak}: Legendary chest` }
  if (streak > 0 && streak % 14 === 0) return { xp, pack: 'epic', egg: true, title: `Day ${streak}: Egg chest` }
  if (streak > 0 && streak % 7 === 0) return { xp, pack: 'rare', egg: false, title: `Day ${streak}: Card pack chest` }
  return { xp, pack: null, egg: false, title: `Day ${streak} chest` }
}

/** The next milestone chest after this streak. */
export function nextLoginMilestone(streak: number): { day: number; what: string } {
  for (let d = streak + 1; d < streak + 31; d++) {
    if (d % 30 === 0) return { day: d, what: 'a Legendary pack' }
    if (d % 14 === 0) return { day: d, what: 'a pet egg and a pack' }
    if (d % 7 === 0) return { day: d, what: 'a card pack' }
  }
  return { day: streak + 7, what: 'a card pack' }
}
