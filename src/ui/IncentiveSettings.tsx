import { useState } from 'react'
import { COMBO_MAX, COMBO_STEP, DEFAULT_MIN_RATE, DEFAULT_PENALTY_MENU, PACK_MILESTONES, PERFECT_DAY_XP, SECRET_UNLOCKS, defaultIncentives, type Player } from '../engine'
import { ensureTriggerToken, saveIncentiveSettings } from '../db/actions'
import { SystemWindow } from './SystemWindow'

/** Settings: tune the Penalty Quest, edit your penalty list, and set up the phone game lock. */
export function IncentiveSettingsPanel({ player }: { player: Player }) {
  const current = player.incentives ?? defaultIncentives('')
  const [minRate, setMinRate] = useState(current.minRate ?? DEFAULT_MIN_RATE)
  const [lockShop, setLockShop] = useState(current.lockShop)
  const [earnWeekend, setEarnWeekend] = useState(current.earnWeekend !== false)
  const [dailyLock, setDailyLock] = useState(current.dailyLock !== false)
  const [nudgeCopied, setNudgeCopied] = useState(false)
  const [menu, setMenu] = useState<string[]>(current.menu)
  const [newItem, setNewItem] = useState('')
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const token = player.settings.triggerToken
  const statusLink = token ? `${location.origin}/api/trigger?t=${token}&status=1` : ''
  const nudgeLink = token ? `${location.origin}/api/trigger?t=${token}&nudge=1` : ''
  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      prompt('Copy this link:', text)
    }
  }

  const save = async () => {
    await saveIncentiveSettings({ minRate, lockShop, menu, earnWeekend, dailyLock })
    setSaved(true)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(statusLink)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      prompt('Copy this link:', statusLink)
    }
  }

  return (
    <SystemWindow title="Incentives & penalties">
      <h3>Rewards</h3>
      <ul className="plain-list">
        <li><b>Combo meter:</b> every perfect day in a row adds ×{COMBO_STEP.toFixed(1)} to quest XP, up to ×{COMBO_MAX}. Missing a day resets it; Recovery Days pause it.</li>
        <li><b>Perfect-day chest:</b> clear every daily for a Rare-or-better card and +{PERFECT_DAY_XP} XP.</li>
        <li><b>Card packs:</b> 3 cards (one Epic or better) when your combo reaches {PACK_MILESTONES.join(', ')} days.</li>
        <li><b>Secret series:</b> {SECRET_UNLOCKS.map(s => `${s.series[0].toUpperCase()}${s.series.slice(1)} at a ${s.combo}-day combo`).join(', ')}.</li>
        <li><b>Shields:</b> one for every perfect week (Monday to Sunday). Spend it to cancel a Penalty Quest.</li>
      </ul>

      <h3>Good days</h3>
      <ul className="plain-list">
        <li><b>Fresh start:</b> misses never pile up. Only today's Penalty Quest (from yesterday) can be open; older ones are forgiven.</li>
        <li><b>Comeback:</b> the day after a miss, every daily pays double XP.</li>
        <li><b>Core 3 and runs:</b> star your core dailies and set morning/evening runs on the Quests board.</li>
        <li><b>Weekly chest:</b> every good day adds a gem; open it on Sunday.</li>
      </ul>
      <label className="toggle-line">
        <input type="checkbox" checked={earnWeekend} onChange={e => { setEarnWeekend(e.target.checked); setSaved(false) }} />
        <span>Earn your weekend: the weekend menu (drinks, food, tickets, dates, purchases) needs 5 good days out of the last 7</span>
      </label>

      <h3>Penalty Quest</h3>
      <label>
        Safe if you clear at least <b>{Math.round(minRate * 100)}%</b> of your dailies in a day
        <input type="range" min={50} max={100} step={5} value={Math.round(minRate * 100)} onChange={e => { setMinRate(Number(e.target.value) / 100); setSaved(false) }} />
        <small className="muted">Below that, a Penalty Quest opens the next day.</small>
      </label>
      <label className="toggle-line">
        <input type="checkbox" checked={lockShop} onChange={e => { setLockShop(e.target.checked); setSaved(false) }} />
        <span>Lock the Shop and plan bookings until the Penalty Quest is done</span>
      </label>
      <p className="muted">Your penalty list: the things you least want to do. One is picked each time. Recovery Days never trigger a penalty.</p>
      <ul className="board-list compact">
        {menu.map((m, i) => (
          <li key={`${i}-${m}`}>
            <span className="quest-title">{m}</span>
            <button className="ghost small icon" aria-label={`Remove ${m}`} onClick={() => { setMenu(list => list.filter((_, j) => j !== i)); setSaved(false) }}>×</button>
          </li>
        ))}
      </ul>
      <div className="inline-form">
        <input value={newItem} maxLength={80} onChange={e => setNewItem(e.target.value)} placeholder="e.g. Clean the oven" />
        <button className="small" disabled={!newItem.trim()} onClick={() => { setMenu(list => [...list, newItem.trim()]); setNewItem(''); setSaved(false) }}>Add</button>
      </div>
      <div className="row">
        <button className="ghost small" onClick={() => { setMenu(DEFAULT_PENALTY_MENU); setSaved(false) }}>Reset to suggestions</button>
        <span className="grow" />
        {saved && <span className="cleared">Saved</span>}
        <button className="small" onClick={save}>Save</button>
      </div>

      <h3>Daily nudges (MacroDroid)</h3>
      {!token ? (
        <button className="small" onClick={() => ensureTriggerToken()}>Set up phone links</button>
      ) : (
        <>
          <p className="muted">Your phone reminds you about a daily about 15 minutes after the time you usually do it, if it's still not done. The app learns your usual times from your last two weeks.</p>
          <div className="row">
            <code className="grow link-code">{nudgeLink}</code>
            <button className="ghost small" onClick={() => void copyText(nudgeLink).then(() => { setNudgeCopied(true); setTimeout(() => setNudgeCopied(false), 2000) })}>{nudgeCopied ? 'Copied' : 'Copy'}</button>
          </div>
          <details className="howto">
            <summary>How to set it up</summary>
            <ol>
              <li>In MacroDroid tap <b>Add Macro</b>.</li>
              <li><b>Trigger:</b> Date/Time → <b>Regular Interval</b> → every 30 minutes (or Day/Time Trigger for set hours).</li>
              <li><b>Action 1:</b> Connectivity → <b>HTTP Request</b> → GET, paste the link above, <b>Save response to variable</b> (e.g. <code>nudge</code>).</li>
              <li><b>Action 2:</b> Conditions/Loops → <b>If</b> → Variable <code>nudge</code> <b>does not contain</b> <code>"nudge":null</code>.</li>
              <li>Inside the If: Notification → <b>Display Notification</b>: "LivingHUD: time for your daily" (tap it to open the app). Add <b>End If</b>, name it "Daily nudge" and save.</li>
            </ol>
            <p className="muted">Each check is one small request, about 30 a day, well inside the free limits.</p>
          </details>
        </>
      )}

      <h3>Phone game lock (MacroDroid)</h3>
      {!token ? (
        <button className="small" onClick={() => ensureTriggerToken()}>Set up phone links</button>
      ) : (
        <>
          <p className="muted">Your phone refuses to open games or social apps (1) every day until you clear at least one daily in LivingHUD, and (2) while a Penalty Quest is open. It unlocks by itself, even with the app closed: the server knows your day.</p>
          <label className="toggle-line">
            <input type="checkbox" checked={dailyLock} onChange={e => { setDailyLock(e.target.checked); setSaved(false) }} />
            <span>Daily lock: games stay locked each day until I clear 1 daily (press Save above)</span>
          </label>
          <div className="row">
            <code className="grow link-code">{statusLink}</code>
            <button className="ghost small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <details className="howto">
            <summary>How to set it up</summary>
            <ol>
              <li>In MacroDroid tap <b>Add Macro</b>.</li>
              <li><b>Trigger:</b> Applications → <b>Application Launched/Closed</b> → Launched → pick your games and social apps.</li>
              <li><b>Action 1:</b> Connectivity → <b>HTTP Request</b> → GET, paste the link above, and turn on <b>Save response to variable</b> (make a new text variable, e.g. <code>hud</code>).</li>
              <li><b>Action 2:</b> Conditions/Loops → <b>If</b> → Variable <code>hud</code> <b>contains</b> <code>"locked":true</code>.</li>
              <li>Inside the If: Applications → <b>Launch Home Screen</b>, then Notification → <b>Display Notification</b>: "Penalty Zone: clear your quest first."</li>
              <li>Add <b>End If</b>, name the macro "Penalty lock" and save. Open a game to test it.</li>
            </ol>
            <p className="muted">It only checks when you open one of those apps, and the app only updates the link when a penalty opens or clears, so it stays well inside the free storage limits.</p>
          </details>
        </>
      )}
    </SystemWindow>
  )
}
