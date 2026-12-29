import { useState } from 'react'
import type { Player, Summary } from '../engine'
import { DEFAULT_TIMES, disableReminders, enableReminders, localReminderState, reminderInfo, reminderPrefs, remindersSupported, testReminder } from '../db/reminders'
import { SystemWindow } from './SystemWindow'

/** Settings: reminder notifications when you haven't cleared a daily yet. */
export function RemindersPanel({ player, summary }: { player: Player; summary: Summary }) {
  const [prefs, setPrefs] = useState(reminderPrefs)
  const [times, setTimes] = useState<string[]>(prefs.times.length ? prefs.times : DEFAULT_TIMES)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<{ ok: boolean; text: string }[] | null>(null)

  const check = async () => {
    setReport([{ ok: true, text: 'Checking…' }])
    const lines: { ok: boolean; text: string }[] = []
    const local = await localReminderState()
    lines.push(local.permission === 'granted' ? { ok: true, text: 'Notifications are allowed on this phone.' } : { ok: false, text: `Notifications are ${local.permission === 'denied' ? 'blocked' : 'not allowed yet'} on this phone. Allow them for LivingHUD in your phone’s settings (Apps → Chrome or LivingHUD → Notifications).` })
    lines.push(local.pushSub ? { ok: true, text: 'This phone is signed up for push.' } : { ok: false, text: 'This phone isn’t signed up for push. Tap Turn on reminders.' })
    if (!local.installed) lines.push({ ok: false, text: 'Tip: open LivingHUD from its home-screen icon (Chrome menu → Add to Home screen). Android delivers notifications more reliably to installed apps.' })
    const info = await reminderInfo()
    if ('error' in info) lines.push({ ok: false, text: info.error })
    else {
      lines.push(info.subscribed ? { ok: true, text: `The server has your reminders at ${(info.times ?? []).join(', ')}.` } : { ok: false, text: 'The server has no reminders saved for you. Tap Turn on reminders.' })
      const ago = info.cronAt ? Math.round((Date.now() - info.cronAt) / 60000) : null
      lines.push(ago !== null && ago < 120 ? { ok: true, text: `The server last checked for due reminders ${ago} min ago.` } : { ok: false, text: ago === null ? 'The server’s hourly check has never run yet. Tell Claude: the Vercel cron isn’t running.' : `The server’s hourly check last ran ${Math.round(ago / 60)} h ago. Tell Claude: the Vercel cron looks stuck.` })
      if (info.subscribed) {
        if (info.clearedDay === info.today) lines.push({ ok: true, text: 'You’ve cleared a daily today, so today’s reminders are switched off (that’s on purpose).' })
        if (info.sentToday?.length) lines.push({ ok: true, text: `Reminder times the server has already handled today (sent, or skipped because you cleared a daily): ${info.sentToday.join(', ')}.` })
        if (info.lastSentAt) lines.push({ ok: true, text: `Last reminder delivered to Google’s push service: ${new Date(info.lastSentAt).toLocaleString()}.` })
        if (info.lastError) lines.push({ ok: false, text: `Last send failed: ${info.lastError}` })
      }
    }
    setReport(lines)
  }
  const status = { clearedDay: summary.todayDone.size > 0 || summary.recoveryToday ? summary.today : 'none', streak: summary.login.streak, resetHour: player.settings.resetHour }

  const turnOn = async () => {
    setBusy(true)
    const r = await enableReminders(times.filter(Boolean), status)
    setBusy(false)
    if (r.ok) {
      setPrefs(reminderPrefs())
      setMsg('Reminders are on. You’ll only get them on days you haven’t cleared a daily yet.')
    } else setMsg(r.message)
  }

  return (
    <SystemWindow title="🔔 Reminders">
      <p className="muted">LivingHUD pings your phone if you haven’t cleared a daily yet that day, so you don’t forget. No extra app needed. They stop for the day as soon as you clear one, and skip Recovery Days.</p>
      {!remindersSupported() && <p className="muted error">This browser can’t show notifications. On Android, open LivingHUD in Chrome and add it to your home screen first.</p>}
      <div className="reminder-times">
        {times.map((t, i) => (
          <label key={i}>
            Reminder {i + 1}
            <input type="time" value={t} onChange={e => setTimes(list => list.map((x, j) => (j === i ? e.target.value : x)))} />
          </label>
        ))}
      </div>
      <div className="row">
        {times.length < 4 && <button className="ghost small" onClick={() => setTimes(list => [...list, '21:00'])}>+ Add time</button>}
        {times.length > 1 && <button className="ghost small" onClick={() => setTimes(list => list.slice(0, -1))}>− Remove last</button>}
        <span className="grow" />
        {prefs.on && <button className="ghost small" onClick={() => void testReminder().then(r => setMsg(r.ok ? 'Test sent: check your notifications.' : r.message))}>Send a test</button>}
        {prefs.on && <button className="ghost small" onClick={() => void disableReminders().then(() => { setPrefs(reminderPrefs()); setMsg('Reminders are off.') })}>Turn off</button>}
        <button className="small" disabled={busy} onClick={() => void turnOn()}>{prefs.on ? 'Save times' : 'Turn on reminders'}</button>
      </div>
      {msg && <p className="system-line small-print">{msg}</p>}
      <button className="ghost small" onClick={() => void check()}>Check reminder status</button>
      {report && (
        <ul className="reminder-report">
          {report.map((line, i) => <li key={i} className={line.ok ? 'good' : 'bad'}>{line.ok ? '✅' : '⚠️'} {line.text}</li>)}
        </ul>
      )}
    </SystemWindow>
  )
}
