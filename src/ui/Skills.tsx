import { useState } from 'react'
import { AVATAR_LEVELS, HUNTER_RANKS, SKILLS, SKILL_BRANCHES, branchSkills, canLearn, type Player, type Summary } from '../engine'
import { castSkill, claimRestRune, learnSkill, resetSkills } from '../db/actions'
import { avatarLook, avatarLookKey, avatarPhoto, makeLook, useAutoLooks } from '../db/looks'
import { Photo } from './lifelog/Photo'
import { SystemWindow } from './SystemWindow'

/** Your Hunter: rank by level, the evolving avatar, and the skill tree. */
export function SkillsScreen({ player, summary, onClose }: { player: Player; summary: Summary; onClose?: () => void }) {
  const p = summary.progression
  const level = summary.level.level
  const [message, setMessage] = useState('')
  const learn = async (id: string) => setMessage((await learnSkill(id)) ?? '')
  const cast = async (id: string) => setMessage((await castSkill(id)) ?? '')
  const rune = async () => setMessage((await claimRestRune()) ?? 'Lazy-day coupon added to your pouch.')
  const runeClaimed = summary.extras.coupons.some(c => c.record.sourceId === `rune-${summary.today.slice(0, 7)}`)

  return (
    <main className="hud skills-screen">
      <HunterCard summary={summary} big />
      <ActiveSkills summary={summary} onCast={cast} />

      <SystemWindow title={`Skill tree · ${p.pointsLeft} point${p.pointsLeft === 1 ? '' : 's'} to spend`}>
        <p className="muted">You earn a skill point every level. Each branch unlocks in order; higher tiers need a higher level. ⚡ Active skills are buttons you press, then they recharge. 👑 Ultimates crown each branch at level 40. You can reset and choose again any time.</p>
        <div className="skill-tree">
          {SKILL_BRANCHES.map(b => (
            <div key={b.id} className={`skill-branch b-${b.id}`}>
              <h3>{b.name}</h3>
              <p className="muted small-print">{b.text}</p>
              {branchSkills(b.id).map(s => {
                const have = p.skills.has(s.id)
                const check = canLearn(s.id, player.skills, level)
                const readyOn = p.cooldowns[s.id]
                return (
                  <div key={s.id} className={`skill-node ${have ? 'learned' : check.ok ? 'ready' : 'locked'} ${s.active ? 'is-active' : ''} ${s.ultimate ? 'is-ultimate' : ''} ${Number.isInteger(s.tier) ? '' : 'side'}`}>
                    <div className="skill-head">
                      <b>{s.icon ? `${s.icon} ` : ''}{s.name}</b>
                      <small>{s.ultimate ? 'ULTIMATE · ' : s.active ? 'ACTIVE · ' : ''}{s.cost} pt{s.cost === 1 ? '' : 's'} · Lv {s.minLevel}</small>
                    </div>
                    <p className="small-print">{s.text}</p>
                    {have
                      ? s.active
                        ? readyOn ? <span className="lock-reason">Recharging · ready {readyOn}</span> : <button className="small cast" onClick={() => void cast(s.id)}>Use</button>
                        : <span className="cleared">Learned</span>
                      : check.ok ? <button className="small" onClick={() => void learn(s.id)}>Learn</button> : <span className="lock-reason">{check.reason}</span>}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        {p.effects.restRune && (
          <div className="row">
            <span className="grow">Rest Rune: one free Lazy-day coupon a month.</span>
            <button className="small" disabled={runeClaimed} onClick={() => void rune()}>{runeClaimed ? 'Claimed this month' : 'Claim'}</button>
          </div>
        )}
        {message && <p className="system-line">{message}</p>}
        <div className="row end">
          {(player.skills?.length ?? 0) > 0 && <button className="ghost small" onClick={() => { if (confirm('Give back every skill point and choose again?')) void resetSkills() }}>Reset skills</button>}
          {onClose && <button className="ghost small" onClick={onClose}>Back</button>}
        </div>
      </SystemWindow>
    </main>
  )
}

/** Your Hunter rank (by level) with the AI avatar; small on the HUD, big on the Skills screen. */
export function HunterCard({ summary, big = false, onOpen }: { summary: Summary; big?: boolean; onOpen?: () => void }) {
  const p = summary.progression
  const level = summary.level.level
  const stage = p.avatarStage
  const photo = avatarPhoto(summary.extras.portraits, stage)
  const [msg, setMsg] = useState('')
  useAutoLooks(summary, [{ key: avatarLookKey(stage), req: avatarLook(stage) }])
  const next = p.hunter.next
  const nextLook = (stage + 1) * AVATAR_LEVELS
  return (
    <SystemWindow title={p.hunter.title} className={`hunter-card hunter-${p.hunter.rank} ${big ? 'big' : ''}`}>
      <div className="hunter-row">
        <button className="hunter-avatar" onClick={onOpen} disabled={!onOpen} aria-label="Your Hunter">
          {photo ? <Photo id={photo} alt="Your Hunter" /> : <span className="hunter-silhouette" aria-hidden="true">👤</span>}
          <span className="hunter-rank-badge">{p.hunter.rank}</span>
        </button>
        <div className="grow">
          <p className="hunter-title">{p.hunter.rank}-Rank · Level {level}</p>
          <p className="muted small-print">{next ? `${next.rank}-Rank at level ${next.level}.` : 'The highest rank there is.'} {stage < 10 ? `New avatar look at level ${nextLook}.` : 'Final avatar form.'}</p>
          {p.pointsLeft > 0 && <p className="system-line small-print">{p.pointsLeft} skill point{p.pointsLeft === 1 ? '' : 's'} to spend</p>}
          {big && (
            <>
              <div className="hunter-ladder">
                {HUNTER_RANKS.map(r => <span key={r.rank} className={`${r.rank === p.hunter.rank ? 'now' : level >= r.level ? 'past' : ''}`} title={`Level ${r.level}`}>{r.rank}</span>)}
              </div>
              <button className="ghost small" onClick={() => { setMsg('Drawing a new look…'); void makeLook(avatarLookKey(stage), avatarLook(stage), !!summary.extras.portraits[avatarLookKey(stage)]).then(r => setMsg(r.ok ? '' : r.message)) }}>{summary.extras.portraits[avatarLookKey(stage)] ? 'New look' : '✦ Draw my Hunter'}</button>
              {msg && <p className="muted small-print">{msg}</p>}
            </>
          )}
        </div>
      </div>
    </SystemWindow>
  )
}

/** Your learned active skills as quick buttons, with recharge times. */
export function ActiveSkills({ summary, onCast }: { summary: Summary; onCast?: (id: string) => void }) {
  const p = summary.progression
  const [msg, setMsg] = useState('')
  const actives = SKILLS.filter(s => s.active && p.skills.has(s.id))
  if (!actives.length) return null
  const cast = onCast ?? (async (id: string) => setMsg((await castSkill(id)) ?? ''))
  return (
    <SystemWindow title="⚡ Skills" className="active-skills">
      <div className="active-skill-row">
        {actives.map(s => {
          const readyOn = p.cooldowns[s.id]
          return (
            <button key={s.id} className={`skill-cast ${readyOn ? 'cooling' : 'ready'} ${s.ultimate ? 'ult' : ''}`} disabled={!!readyOn} onClick={() => void cast(s.id)} title={s.text}>
              <span className="skill-cast-icon" aria-hidden="true">{s.icon}</span>
              <b>{s.name}</b>
              <small>{readyOn ? `ready ${readyOn.slice(5)}` : 'READY'}</small>
            </button>
          )
        })}
      </div>
      {p.overdriveLeft > 0 && <p className="system-line small-print">⚡ Overdrive: next {p.overdriveLeft} quest{p.overdriveLeft === 1 ? '' : 's'} pay double XP.</p>}
      {msg && <p className="muted small-print">{msg}</p>}
    </SystemWindow>
  )
}
