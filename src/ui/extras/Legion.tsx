import { useEffect, useRef, useState } from 'react'
import { BATTLE_CRIES, CLEARS_PER_LEVEL, MAX_SOLDIER_LEVEL, QUESTS_PER_SOLDIER, type Quest, type SoldierProfile, type Summary } from '../../engine'
import { renameSoldier, setGuard } from '../../db/extras'
import { SystemWindow } from '../SystemWindow'
import { ShadowFigure } from './ShadowFigure'
import { Photo } from '../lifelog/Photo'
import { makeLook, petPhoto, soldierLook, soldierLookKey, useAutoLooks } from '../../db/looks'
import { setActivePet } from '../../db/extras'
import { PetPortrait } from './PetPortrait'
import { BEAST_SHARE, beastPower, perkText, statName, type OwnedPet } from '../../engine'
import type { SoldierKind } from '../../engine'

/** A soldier's AI look when it has one (dark frame, violet glow, idle sway), else its shadow silhouette. */
function SoldierLook({ photoId, kind, veteran, size = 64 }: { photoId?: string; kind: SoldierKind; veteran: boolean; size?: number }) {
  if (!photoId) return <ShadowFigure kind={kind} veteran={veteran} size={size} />
  return (
    <span className={`soldier-photo ${veteran ? 'veteran' : ''}`} style={{ width: size, height: Math.round(size * 1.4) }}>
      <Photo id={photoId} alt={kind} />
      <span className="soldier-smoke" aria-hidden="true" />
    </span>
  )
}

const DAY = 86_400_000

/** The Shadow Legion: your army on parade. Tap a soldier to inspect, rename or post them on guard. */
export function LegionView({ summary, quests }: { summary: Summary; quests: Quest[] }) {
  const x = summary.extras
  const [picked, setPicked] = useState<string | null>(null)
  const [cry, setCry] = useState<string | null>(null)
  const [mustering, setMustering] = useState(false)
  const timers = useRef<number[]>([])
  useEffect(() => () => timers.current.forEach(t => window.clearTimeout(t)), [])
  const soldier = x.legion.find(s => s.id === picked) ?? null
  const now = Date.now()
  const looks = x.portraits
  const [summoning, setSummoning] = useState<string | null>(null)
  // The picked soldier and the newest few get their AI look in the background.
  const autoFor = [...(soldier ? [soldier] : []), ...[...x.legion].sort((a, b) => b.at - a.at).slice(0, 4)]
  useAutoLooks(summary, autoFor.map(s => ({ key: soldierLookKey(s.id), req: soldierLook(s.id, s.kind, s.veteran || s.level >= 6) })))
  const missingLooks = x.legion.filter(s => !looks[soldierLookKey(s.id)])
  const summon = async () => {
    for (let i = 0; i < missingLooks.length; i++) {
      const s = missingLooks[i]
      setSummoning(`Summoning ${i + 1} of ${missingLooks.length}…`)
      const r = await makeLook(soldierLookKey(s.id), soldierLook(s.id, s.kind, s.veteran || s.level >= 6))
      if (!r.ok && r.message !== 'Already being made.') {
        setSummoning(r.message)
        return
      }
    }
    setSummoning(null)
  }

  const guardableAll = quests.filter(q => q.active && (q.kind === 'daily' || q.kind === 'side'))
  if (!x.job) {
    return (
      <>
      <ShadowBeasts summary={summary} quests={guardableAll} />
      <SystemWindow title="Shadow Legion · sealed" className="legion-panel locked">
        <div className="legion-field">
          {(['Footman', 'Archer', 'Mage'] as const).map((k, i) => (
            <div key={k} className="legion-slot dormant" style={{ animationDelay: `${i * 0.4}s` }}><ShadowFigure kind={k} /></div>
          ))}
        </div>
        <p className="muted">The shadows are waiting. Complete the Shadowcaller Job Change (above) and every quest you clear starts raising your army: a soldier every {QUESTS_PER_SOLDIER} quests, an Elite for each boss, a Knight for each main quest.</p>
      </SystemWindow>
      </>
    )
  }

  const muster = () => {
    setMustering(true)
    setCry(BATTLE_CRIES[Math.floor(Math.random() * BATTLE_CRIES.length)])
    timers.current.push(window.setTimeout(() => setMustering(false), 1600))
    timers.current.push(window.setTimeout(() => setCry(null), 2600))
  }
  const guardable = quests.filter(q => q.active && (q.kind === 'daily' || q.kind === 'side'))
  const posted = x.legion.filter(s => s.guardQuestId).length

  return (
    <>
    <ShadowBeasts summary={summary} quests={guardable} />
    <SystemWindow title={`Shadow ${x.legionTitle} · ${x.legion.length}`} className="legion-panel">
      <div className="legion-stats">
        <span><b>{x.legionPower}</b><small>power</small></span>
        <span><b>{x.legion.length}</b><small>soldiers</small></span>
        <span><b>{posted}</b><small>on guard</small></span>
        <span><b>{x.legionNextIn}</b><small>quests to next</small></span>
      </div>
      <div className="legion-next" aria-label={`${QUESTS_PER_SOLDIER - x.legionNextIn} of ${QUESTS_PER_SOLDIER} quests toward the next soldier`}>
        <span style={{ width: `${((QUESTS_PER_SOLDIER - x.legionNextIn) / QUESTS_PER_SOLDIER) * 100}%` }} />
      </div>

      {x.legion.length === 0 ? (
        <p className="muted">No shadows yet. Clear {x.legionNextIn} more quest{x.legionNextIn === 1 ? '' : 's'} to raise your first.</p>
      ) : (
        <div className={`legion-field ${mustering ? 'mustering' : ''}`}>
          {cry && <div className="battle-cry" aria-live="polite">{cry}</div>}
          {[...x.legion].reverse().map((s, i) => (
            <button
              key={s.id}
              className={`legion-slot ${now - s.at < DAY ? 'arising' : ''} ${picked === s.id ? 'picked' : ''}`}
              style={{ animationDelay: `${(i % 7) * 0.35}s` }}
              onClick={() => setPicked(picked === s.id ? null : s.id)}
              aria-pressed={picked === s.id}
              title={`${s.displayName}, level ${s.level}`}
            >
              <SoldierLook photoId={looks[soldierLookKey(s.id)]} kind={s.kind} veteran={s.veteran || s.level >= 6} />
              <small className="slot-name">{s.displayName.split(' ')[0]}</small>
              <small className="slot-level">Lv {s.level}{s.guardQuestId ? ' 🛡' : ''}</small>
            </button>
          ))}
        </div>
      )}

      {soldier && <SoldierCard key={soldier.id} soldier={soldier} photoId={looks[soldierLookKey(soldier.id)]} quests={guardable} allQuests={quests} onClose={() => setPicked(null)} />}

      {x.legion.length > 0 && (
        <div className="row end">
          {missingLooks.length > 0 && <button className="ghost small" disabled={summoning?.startsWith('Summoning') ?? false} onClick={() => void summon()}>✦ Summon looks ({missingLooks.length})</button>}
          <button onClick={muster} disabled={mustering}>⚔ Muster the Legion</button>
        </div>
      )}
      {summoning && <p className="muted">{summoning}</p>}
      <p className="muted">Post soldiers to guard your quests: every {CLEARS_PER_LEVEL} clears of a guarded quest levels its guard up (max level {MAX_SOLDIER_LEVEL}). New soldiers glow for their first day.</p>
    </SystemWindow>
    </>
  )
}

function SoldierCard({ soldier: s, photoId, quests, allQuests, onClose }: { soldier: SoldierProfile; photoId?: string; quests: Quest[]; allQuests: Quest[]; onClose: () => void }) {
  const [name, setName] = useState(s.displayName)
  const [remaking, setRemaking] = useState('')
  const guardTitle = s.guardQuestId ? allQuests.find(q => q.id === s.guardQuestId)?.title ?? 'a retired quest' : null
  return (
    <div className="soldier-card">
      <div className="soldier-card-head">
        <SoldierLook photoId={photoId} kind={s.kind} veteran={s.veteran || s.level >= 6} size={110} />
        <div className="grow">
          <form className="inline-form" onSubmit={e => { e.preventDefault(); void renameSoldier(s.id, name) }}>
            <input value={name} maxLength={30} onChange={e => setName(e.target.value)} aria-label="Soldier name" />
            <button className="small" disabled={name.trim() === s.displayName}>Rename</button>
          </form>
          <p className="soldier-rank">{s.rank} · Level {s.level} · Power {s.power}</p>
          <p className="muted">{s.kind}{s.veteran ? ' · veteran' : ''} · joined {new Date(s.at).toLocaleDateString()}</p>
        </div>
      </div>
      <p><b>Ability:</b> {s.ability}</p>
      <p className="muted"><i>“{s.lore}”</i></p>
      {s.level < MAX_SOLDIER_LEVEL && (
        <div className="legion-next small" aria-label={`${s.progress} of ${CLEARS_PER_LEVEL} guarded clears to the next level`}>
          <span style={{ width: `${(s.progress / CLEARS_PER_LEVEL) * 100}%` }} />
        </div>
      )}
      <label>
        Guard post {guardTitle ? <span className="muted">(guarding {guardTitle} · {s.guardClears} clears)</span> : <span className="muted">(off duty)</span>}
        <select value={s.guardQuestId ?? ''} onChange={e => void setGuard(s.id, e.target.value || null)}>
          <option value="">Off duty</option>
          {quests.map(q => <option key={q.id} value={q.id}>{q.kind === 'side' ? 'Side: ' : ''}{q.title}</option>)}
        </select>
      </label>
      {remaking && <p className="muted">{remaking}</p>}
      <div className="row end">
        <button className="ghost small" onClick={() => { setRemaking('Summoning a new look…'); void makeLook(soldierLookKey(s.id), soldierLook(s.id, s.kind, s.veteran || s.level >= 6), true).then(r => setRemaking(r.ok ? '' : r.message)) }}>{photoId ? 'New look' : 'Summon look'}</button>
        <button className="ghost small" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}

/**
 * Your pets fight as shadow beasts (owner, Dec 2026). Every beast adds power and
 * its perk to the army: the one leading (your active pet) at full strength, the
 * rest at half. Post a beast on guard and it grows from that quest even while
 * another leads. Pet care (health, feeding) still applies.
 */
function ShadowBeasts({ summary, quests }: { summary: Summary; quests: Quest[] }) {
  const pets = summary.extras.pets
  const beasts = (pets?.owned ?? []).filter(p => !p.def.human)
  const [open, setOpen] = useState<string | null>(null)
  if (!pets || beasts.length === 0) return null
  const guards = summary.extras.beastGuards
  return (
    <SystemWindow title={`Shadow Beasts · ${beasts.length}`} className="legion-panel beasts-panel">
      <p className="muted">Your pets fight with the Legion. The beast leading the pack gives its full bonus; every other beast gives {Math.round(BEAST_SHARE * 100)}%. Keep them fed and healthy: a ghost can't fight.</p>
      <div className="beast-grid">
        {beasts.map(b => {
          const leading = b.def.id === pets.active.def.id
          const photo = b.condition === 'dead' ? undefined : petPhoto(summary.extras.portraits, b.def.id, b.evolved && b.def.id !== 'pip' ? 6 : b.level)
          return (
            <button key={b.def.id} className={`beast-slot ${leading ? 'leading' : ''} ${open === b.def.id ? 'picked' : ''}`} onClick={() => setOpen(open === b.def.id ? null : b.def.id)}>
              <span className="beast-art"><PetPortrait pet={b} mood="calm" size={64} photoId={photo} /></span>
              <small className="slot-name">{b.name}</small>
              <small className="slot-level">Lv {b.level}{leading ? ' ♛' : ''}{guards[b.def.id] ? ' 🛡' : ''}</small>
            </button>
          )
        })}
      </div>
      {open && <BeastCard beast={beasts.find(b => b.def.id === open)!} leading={open === pets.active.def.id} guard={guards[open] ?? null} quests={quests} onClose={() => setOpen(null)} />}
    </SystemWindow>
  )
}

function BeastCard({ beast: b, leading, guard, quests, onClose }: { beast: OwnedPet; leading: boolean; guard: string | null; quests: Quest[]; onClose: () => void }) {
  const like = { id: b.def.id, rarity: b.def.rarity, level: b.level, evolved: b.evolved }
  return (
    <div className="soldier-card beast-card">
      <p className="soldier-rank">{b.evolved ? b.form : b.def.name} · {b.def.element} · power {b.condition === 'dead' ? 0 : beastPower(like)}</p>
      {b.health !== null && <p className="muted">{b.condition === 'dead' ? `💀 Ghost: back after ${b.reviveLeft} quest clears` : `❤ ${b.health}/100 · ${b.condition}`}</p>}
      <p><b>Army bonus:</b> {perkText(like, statName) || 'none'} {leading ? '(leading: full)' : `(${Math.round(BEAST_SHARE * 100)}% while not leading)`}</p>
      <label>
        Guard post <span className="muted">(each clear of the guarded quest gives this beast +1 XP)</span>
        <select value={guard ?? ''} onChange={e => void setGuard(`beast:${b.def.id}`, e.target.value || null)}>
          <option value="">Off duty</option>
          {quests.map(q => <option key={q.id} value={q.id}>{q.kind === 'side' ? 'Side: ' : ''}{q.title}</option>)}
        </select>
      </label>
      <div className="row end">
        {!leading && <button className="small" onClick={() => void setActivePet(b.def.id)}>Lead the pack</button>}
        <button className="ghost small" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
