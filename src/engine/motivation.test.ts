import { describe, expect, it } from 'vitest'
import { fellShort, type PlayLog } from './incentives'
import { blockCleared, blockDeadline, chestPoints, cheerLine, comebackDay, openableChest, usualMinute, weekendGate } from './motivation'

const ids = ['a', 'b', 'c', 'd']
/** Four dailies from Nov 1; `done` = day -> how many (in order) were done. */
const log = (done: Record<string, number>, extra: Partial<PlayLog> = {}): PlayLog => ({
  dailies: ids.map(id => ({ id, since: '2026-11-01' })),
  doneOn: new Map(Object.entries(done).map(([d, n]) => [d, new Set(ids.slice(0, n))])),
  restDays: new Set(),
  ...extra,
})

describe('Core 3', () => {
  it('decides the day on its own once picked', () => {
    // Only a and b done: 50%, short by the 75% rule...
    expect(fellShort(log({ '2026-11-02': 2 }), '2026-11-02')).toBe(true)
    // ...but a good day when a and b are your core.
    expect(fellShort(log({ '2026-11-02': 2 }, { core: new Set(['a', 'b']) }), '2026-11-02')).toBe(false)
    expect(fellShort(log({ '2026-11-02': 2 }, { core: new Set(['a', 'c']) }), '2026-11-02')).toBe(true)
  })
})

describe('comeback, weekend gate and chest', () => {
  const l = log({ '2026-11-02': 4, '2026-11-03': 0, '2026-11-04': 4, '2026-11-05': 4, '2026-11-06': 3, '2026-11-07': 4, '2026-11-08': 4 })
  it('a day after a miss is a comeback day', () => {
    expect(comebackDay(l, '2026-11-04', '2026-11-01')).toBe(true)
    expect(comebackDay(l, '2026-11-05', '2026-11-01')).toBe(false)
  })
  it('opens the weekend menu after 5 good days in the last 7', () => {
    expect(weekendGate(l, '2026-11-08', '2026-11-01')).toEqual({ good: 6, needed: 5, open: true })
    expect(weekendGate(log({}), '2026-11-08', '2026-11-01').open).toBe(false)
    // A brand-new player isn't locked out by days before they started.
    expect(weekendGate(log({}), '2026-11-02', '2026-11-02').good).toBe(6)
  })
  it('fills the chest with good days and shrinks it on misses', () => {
    // Week of Mon Nov 2: 6 good, 1 short (-0.5) = 5.5 -> 5
    expect(chestPoints(l, '2026-11-02', '2026-11-08', '2026-11-01')).toBe(5)
    expect(openableChest('2026-11-08', new Set())).toBe('2026-11-02')
    expect(openableChest('2026-11-10', new Set())).toBe('2026-11-02')
    expect(openableChest('2026-11-10', new Set(['2026-11-02']))).toBeNull()
  })
})

describe('runs, nudges and cheers', () => {
  it('clears a run when every daily in it is done before it closes', () => {
    const noon = blockDeadline('morning', '2026-11-02', '07:00', '23:00')
    expect(new Date(noon).getHours()).toBe(12)
    expect(new Date(blockDeadline('evening', '2026-11-02', '07:00', '01:00')).getDate()).toBe(3)
    const input = {
      blocks: { a: 'morning' as const, b: 'morning' as const, c: 'evening' as const },
      dueOn: () => ['a', 'b', 'c', 'd'],
      clearedAt: (_d: string, id: string) => (id === 'a' ? noon - 1000 : id === 'b' ? noon - 5000 : id === 'c' ? noon + 3_600_000 : null),
      wakeTime: '07:00', bedTime: '23:00',
    }
    expect(blockCleared(input, 'morning', '2026-11-02')).toBe(true)
    expect(blockCleared(input, 'evening', '2026-11-02')).toBe(true)
    expect(blockCleared({ ...input, blocks: {} }, 'morning', '2026-11-02')).toBeNull()
  })
  it('finds your usual time and cheers', () => {
    const at = (h: number) => new Date(2026, 10, 2, h, 0).getTime()
    expect(usualMinute([at(9), at(10), at(18)])).toBe(600)
    expect(usualMinute([at(9)])).toBeNull()
    expect(cheerLine('Pip', 0, 5, 60)).toMatch(/All done/)
    expect(cheerLine('Pip', 2, 5, 90)).toMatch(/2 left/)
    expect(cheerLine('Pip', 5, 5, 600)).toBeNull()
  })
})

import { loginReward, loginStreak, nextLoginMilestone } from './motivation'

describe('daily login chest', () => {
  it('counts the streak and grows the chest, with milestones', () => {
    const days = new Set(['2026-12-25', '2026-12-26', '2026-12-27'])
    expect(loginStreak(days, '2026-12-27')).toBe(3)
    expect(loginStreak(days, '2026-12-28')).toBe(3)
    expect(loginStreak(days, '2026-12-29')).toBe(0)
    expect(loginReward(1)).toMatchObject({ xp: 10, pack: null, egg: false })
    expect(loginReward(7)).toMatchObject({ xp: 40, pack: 'rare' })
    expect(loginReward(14)).toMatchObject({ pack: 'epic', egg: true })
    expect(loginReward(30)).toMatchObject({ xp: 160, pack: 'legendary' })
    expect(nextLoginMilestone(3)).toEqual({ day: 7, what: 'a card pack' })
  })
})
