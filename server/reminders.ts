// Reminder notifications (owner, Dec 2026: "just give me the reminders"): which
// reminders are due for a player right now. Pure, so it's tested without a server.

export interface ReminderSub {
  /** The browser's push subscription (endpoint + keys), as PushSubscription.toJSON() gives it. */
  subscription: { endpoint: string; keys?: { p256dh?: string; auth?: string } }
  /** Local times to remind at, "HH:MM", if no daily is cleared yet that game day. */
  times: string[]
  /** The phone's Date.getTimezoneOffset() (minutes behind UTC). */
  offsetMin: number
  resetHour: number
  /** The latest game day the app reported a cleared daily (or a Recovery Day) for. */
  clearedDay: string
  /** Login streak, for the message. */
  streak: number
  /** Reminders already sent, "YYYY-MM-DD|HH:MM" (the last 20). */
  sent: string[]
  /** Last successful send and last send error, for the status check in Settings. */
  lastSentAt?: number
  lastError?: string
}

/** Reminders more than this late are skipped (so an outage doesn't fire a backlog). */
export const LATE_LIMIT_MIN = 120

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** The player's game day at a moment (dailies reset at resetHour, local time). */
export function gameDayAt(now: number, offsetMin: number, resetHour: number): string {
  return new Date(now - offsetMin * 60_000 - resetHour * 3_600_000).toISOString().slice(0, 10)
}

/** Minutes since the game day started (resetHour local). */
function minutesIntoGameDay(now: number, offsetMin: number, resetHour: number): number {
  const local = new Date(now - offsetMin * 60_000 - resetHour * 3_600_000)
  return local.getUTCHours() * 60 + local.getUTCMinutes()
}

/** The reminder times due right now (not sent yet, not too late, no daily cleared today). */
export function dueReminders(sub: ReminderSub, now: number): { day: string; time: string; late: boolean }[] {
  const day = gameDayAt(now, sub.offsetMin, sub.resetHour)
  const into = minutesIntoGameDay(now, sub.offsetMin, sub.resetHour)
  const out: { day: string; time: string; late: boolean }[] = []
  for (const time of sub.times) {
    // A time like 01:00 with a 4 a.m. reset belongs to the end of the game day.
    const at = (toMin(time) - sub.resetHour * 60 + 24 * 60) % (24 * 60)
    if (at > into || sub.sent.includes(`${day}|${time}`)) continue
    out.push({ day, time, late: into - at > LATE_LIMIT_MIN })
  }
  if (sub.clearedDay === day) return out.map(r => ({ ...r, late: true }))
  return out
}

/** The notification for the Nth reminder of the day. */
export function reminderMessage(index: number, total: number, streak: number): { title: string; body: string } {
  const streakLine = streak > 1 ? ` Your ${streak}-day login streak is on the line.` : ''
  if (index === total - 1 && total > 1) return { title: '⚔️ Last call, Hunter', body: `No daily cleared today. One quick one keeps the day alive.${streakLine}` }
  if (index === 0) return { title: '📜 The System is waiting', body: `You haven't cleared a daily yet today. Your login chest is ready too.${streakLine}` }
  return { title: '🕐 Still nothing today', body: `Clear one daily now: even the minimum version counts.${streakLine}` }
}
