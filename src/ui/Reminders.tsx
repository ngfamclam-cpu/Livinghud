import { useState } from 'react'
import type { Player, Summary } from '../engine'
import { DEFAULT_TIMES, disableReminders, enableReminders, reminderPrefs, remindersSupported, testReminder } from '../db/reminders'
import { SystemWindow } from './SystemWindow'

/** Settings: reminder notifications when you haven't cleared a daily yet. */
export function RemindersPanel({ player, summary }: { player: Player; summary: Summary }) {
  const [prefs, setPrefs] = useState(reminderPrefs)
  const [times, setTimes] = useState<string[]>(prefs.times.length ? prefs.times : DEFAULT_TIMES)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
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
    </SystemWindow>
  )
}
