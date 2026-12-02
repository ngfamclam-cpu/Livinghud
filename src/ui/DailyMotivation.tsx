import { COMEBACK_MULT, type Summary } from '../engine'
import { toggleBadDay } from '../db/actions'

/** The top of the dailies panel: comeback bonus, good-day status and the bad-day switch. */
export function DailyMotivation({ summary }: { summary: Summary }) {
  const m = summary.motivation
  return (
    <div className="daily-motivation">
      {m.comeback && !summary.recoveryToday && <p className="comeback-line">🔥 Comeback day: every daily pays ×{COMEBACK_MULT} XP today. Yesterday doesn’t matter anymore.</p>}
      {m.badDay && <p className="badday-line">😮‍💨 Bad-day mode: minimum versions are the plan today. They still count and your streaks are safe.</p>}
      <div className="row">
        <span className={`good-day ${m.goodToday ? 'yes' : ''}`}>{m.goodToday ? '✓ Good day locked in' : m.core.length ? 'Finish your ★ core for a good day' : 'Clear 75% for a good day'}</span>
        <span className="grow" />
        <button className="ghost small" onClick={() => void toggleBadDay()}>{m.badDay ? 'Normal day' : 'Bad day?'}</button>
      </div>
    </div>
  )
}
