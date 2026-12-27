import { describe, expect, it } from 'vitest'
import { dueReminders, gameDayAt, reminderMessage, type ReminderSub } from './reminders'

const sub = (p: Partial<ReminderSub> = {}): ReminderSub => ({
  subscription: { endpoint: 'https://push.example/x' }, times: ['12:00', '20:00'], offsetMin: 300, resetHour: 4, clearedDay: '', streak: 3, sent: [], ...p,
})
// New York (UTC-5): 12:30 local on Dec 27 = 17:30 UTC
const at = (h: number, m = 0, d = 27) => Date.UTC(2026, 11, d, h + 5, m)

describe('reminders', () => {
  it('are due after their time on a day with no daily cleared', () => {
    expect(dueReminders(sub(), at(11, 59))).toEqual([])
    expect(dueReminders(sub(), at(12, 30))).toEqual([{ day: '2026-12-27', time: '12:00', late: false }])
    expect(dueReminders(sub({ sent: ['2026-12-27|12:00'] }), at(12, 30))).toEqual([])
    // Hours late (e.g. the server was down): recorded but not sent.
    expect(dueReminders(sub(), at(15))).toEqual([{ day: '2026-12-27', time: '12:00', late: true }])
  })
  it('stay quiet once a daily is cleared, and respect the 4 a.m. reset', () => {
    expect(dueReminders(sub({ clearedDay: '2026-12-27' }), at(20, 10)).every(r => r.late)).toBe(true)
    // 2 a.m. on the 28th still belongs to game day the 27th; a 01:00 reminder fires then.
    expect(gameDayAt(at(2, 0, 28), 300, 4)).toBe('2026-12-27')
    expect(dueReminders(sub({ times: ['01:00'], sent: [] }), at(1, 30, 28))).toEqual([{ day: '2026-12-27', time: '01:00', late: false }])
  })
  it('have a message per slot', () => {
    expect(reminderMessage(0, 2, 3).body).toMatch(/3-day login streak/)
    expect(reminderMessage(1, 2, 0).title).toMatch(/Last call/)
  })
})
