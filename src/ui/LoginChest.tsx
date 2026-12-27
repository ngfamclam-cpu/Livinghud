import { useState } from 'react'
import type { Summary } from '../engine'
import { claimLoginChest } from '../db/actions'

/** The first time you open the app each day: a chest that grows with your login streak. */
export function LoginChest({ summary }: { summary: Summary }) {
  const [opened, setOpened] = useState<{ xp: number; title: string; pack: boolean; egg: boolean } | null>(null)
  const [gone, setGone] = useState(false)
  const l = summary.login
  if (gone || (l.claimedToday && !opened)) return null
  const open = async () => {
    setOpened({ xp: l.next.xp, title: l.next.title, pack: !!l.next.pack, egg: l.next.egg })
    await claimLoginChest()
  }
  const day = l.claimedToday ? l.streak : l.streak + 1
  return (
    <div className="overlay login-chest" role="dialog" aria-label="Daily login chest">
      <p className="drop-title r-epic">DAILY LOGIN · DAY {day}</p>
      {!opened ? (
        <>
          <button className={`login-chest-box ${l.next.pack ? 'big' : ''}`} onClick={() => void open()} aria-label="Open today's chest">
            <span aria-hidden="true">{l.next.pack === 'legendary' ? '👑' : l.next.pack ? '🎁' : '📦'}</span>
          </button>
          <p className="muted">Tap to open. {day > 1 ? `${day - 1}-day streak: keep it going.` : 'Come back tomorrow for a bigger one.'}</p>
          <div className="login-track" aria-label="Login streak this week">
            {Array.from({ length: 7 }, (_, i) => {
              const n = Math.floor((day - 1) / 7) * 7 + i + 1
              return <span key={n} className={`${n < day ? 'done' : n === day ? 'today' : ''} ${n % 7 === 0 ? 'milestone' : ''}`}>{n % 7 === 0 ? '🎁' : n}</span>
            })}
          </div>
        </>
      ) : (
        <>
          <p className="login-chest-open">{opened.title}</p>
          <p className="system-line">+{opened.xp} XP{opened.pack ? ' · a card pack!' : ''}{opened.egg ? ' · a pet egg!' : ''}</p>
          <p className="muted">Next big one: day {l.milestone.day} ({l.milestone.what}). Miss a day and the streak starts over.</p>
          <button className="arise" onClick={() => setGone(true)}>Let’s go</button>
        </>
      )}
    </div>
  )
}
