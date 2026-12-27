// Everything on the HUD is derived from the logs (completions, purchases,
// savings), never stored as running totals. Undo is just deleting a record,
// nothing can drift, and syncing devices later only has to merge logs.

import { levelFromXp, type LevelInfo } from './leveling'
import { loginReward, loginStreak, nextLoginMilestone, type LoginReward, BLOCK_XP, CHEST_XP_PER_POINT, CORE_MAX, blockCleared, blockDeadline, chestPoints, comebackDay, mondayOf, openableChest, weekendGate, type DailyBlock } from './motivation'
import { DEFAULT_MIN_RATE, goodDay } from './incentives'
import { OVERDRIVE_QUESTS, SKILLS, skillReadyOn, beastPower, activeSkills, avatarStage, hunterRank, pointsLeft, skillEffects, type SkillEffects } from './progression'
import { budgetAt, playerRank, round2, savingsStatus, settleEarnings, type EarningEvent, type SavingsStatus } from './economy'
import { addDays, dayKey, daysBetween, monthOf, weekOf } from './time'
import { dayExercises, planDay, playerPlan, progressionDue, raisePlan, routineDone, routineTargets, type RoutineTargets } from './workout'
import { partyBonds, type Bond } from './party'
import { BOSS_XP, bossStatus, type BossStatus } from './focus'
import { planStatus, type PlanStatus } from './plans'
import { CASUAL_PAUSE_DAYS, penalties, type Penalties } from './penalties'
import { TRAVEL_IDS, TRAVEL_XP, earnedBadges, longestStreak, streakBonuses, unlockedThemes, type Badge } from './badges'
import { travelCounts } from './memories'
import { starUpXp } from './loot'
import { financeXp } from './finance'
import { petsState, type NeglectDay, type OwnedPet, type PetsState } from './pets'
import { incentiveState, perfectDays, type IncentiveState, type PenaltyClear } from './incentives'
import {
  GATE_NEEDED, GATE_XP, gateToday, HIDDEN_XP, extraDollarsByDay, JOBS, PLATES, couponById, companionState, earnedHidden, gateCount, goldenQuestId, jobById, luckyRoll, rollReward, shadowLegion, soldierProfiles, legionTitle, wildcardOffers,
  type BonusRecord, type CompanionMood, type SoldierProfile, type Coupon, type Hidden, type Job, type RedGate, type Soldier, type WildcardOffer,
} from './extras'
import type { Transaction, LootDrop, Memory, Place, Boss, Completion, Contact, DayKind, FocusRun, JournalEntry, Person, Plan, PlanFund, SurpriseClear, ExerciseSet, Player, Purchase, Quest, RewardRank, RoutineExercise, SavingsEntry, StatKey, TrainingPlan } from './types'

export const STAT_WINDOW_DAYS = 30

export interface WalletSummary {
  month: string
  budget: number
  /** Earned this month, capped at the budget. */
  earned: number
  /** Spent from the wallet this month. */
  spent: number
  /** Left to spend this month. */
  available: number
  /**
   * Overflow from every month beyond its budget, plus wallet money left unspent
   * when a month ends, minus Vault purchases and money set aside for plans.
   * The only way to pay for A/S rewards.
   */
  vault: number
  /** Vault money set aside in plans (raves, festivals, trips). */
  inPlans: number
  /** Average the Vault grew by in recent full months; null before the first month ends. */
  perMonth: number | null
}

export interface MainQuestProgress {
  /** Stages cleared, in order. */
  cleared: number
  /** The stage to work on next; null once every stage is cleared. */
  current: string | null
  done: boolean
}

export interface Summary {
  today: string
  week: string
  totalXp: number
  level: LevelInfo
  wallet: WalletSummary
  savings: SavingsStatus
  /** 0-100 per stat: how that life area went over the last 30 days. */
  stats: Partial<Record<StatKey, number>>
  /** Share of dailies done over the last 30 days, 0-1. */
  completionRate: number
  rank: RewardRank
  /** Dailies done today. */
  todayDone: Map<string, Completion>
  /** Side quests done this week. */
  weekDone: Map<string, Completion>
  /** Main quest progress by quest id. */
  mainProgress: Map<string, MainQuestProgress>
  mainQuestsCleared: number
  streaks: Map<string, number>
  /** Today is a Recovery Day: streaks are protected and missed dailies don't count. */
  recoveryToday: boolean
  /** Every Recovery Day (big nights, lazy-day coupons, Day Off passes). */
  recoveryDays: Set<string>
  /** Daily login chest: streak of days you opened the app, and whether today's is claimed. */
  login: { streak: number; claimedToday: boolean; next: LoginReward; milestone: { day: number; what: string } }
  /** Daily motivation: Core 3, comeback, bad-day mode, runs, weekend gate, weekly chest. */
  motivation: {
    core: string[]
    comeback: boolean
    badDay: boolean
    goodToday: boolean
    weekend: { good: number; needed: number; open: boolean; on: boolean }
    chest: { week: string; points: number; openable: string | null; openablePoints: number }
    blocks: Record<DailyBlock, { ids: string[]; done: number; cleared: boolean | null; deadline: number }>
  }
  /** Today's training: where the plan's cycle is, today's exercises, targets and logged progress. */
  routine: {
    plan: TrainingPlan
    kind: DayKind
    /** Position of today in plan.cycle. */
    index: number
    upcoming: DayKind[]
    exercises: (RoutineExercise & { part: 'workout' | 'posture' })[]
    targets: RoutineTargets
    done: RoutineTargets
  }
  /** Everyone in the Party list, most overdue first. */
  party: Bond[]
  /** Dreaded-task bosses with the damage they've taken. */
  bosses: BossStatus[]
  /** Minutes in focus sessions today. */
  focusToday: number
  /** Earned badges (titles). */
  badges: Badge[]
  /** Stats whose quests earn +10% XP while a 30-day streak holds. */
  streakBonus: Set<StatKey>
  /** Unlocked HUD themes (loot). */
  themes: string[]
  /** Penalty mode results; null when penalties are off or haven't started. */
  penalty: Penalties | null
  /** Recovery Days (from big-night rewards). */
  restDays: Set<string>
  /** Active plans (raves, festivals, trips), soonest first. */
  plans: PlanStatus[]
  /** Combo meter, perfect days, shields and any open Penalty Quest; null before the rules start. */
  incentives: IncentiveState | null
  extras: ExtrasState
  /** Skill tree, Hunter rank by level and the avatar's look stage (src/engine/progression.ts). */
  progression: {
    skills: Set<string>
    effects: SkillEffects
    pointsLeft: number
    hunter: ReturnType<typeof hunterRank>
    avatarStage: number
    /** Today's pet ability already used. */
    abilityUsedToday: boolean
    /** Learned active skills: the day each is ready again (null = ready now). */
    cooldowns: Record<string, string | null>
    /** Overdrive: quests left today at double XP. */
    overdriveLeft: number
  }
  /** Distinct places, cities and countries in the Life log. */
  travel: { places: number; cities: number; countries: number }
  /** The plan with raised targets the System offers after 3 clean weeks; null when not due. */
  routineOffer: TrainingPlan | null
}

export interface ExtrasState {
  on: boolean
  /** Today's Golden Quest id. */
  golden: string | null
  gate: (RedGate & { count: number; needed: number; cleared: boolean }) | null
  /** A perfect day (today or yesterday) still waiting for its Lucky Roll, and what it will roll. */
  rollDay: string | null
  roll: number | null
  rolledToday: number | null
  cursedToday: boolean
  coupons: { record: BonusRecord; coupon: Coupon }[]
  couponsUsed: number
  wildcards: number
  wildcardOffers: WildcardOffer[]
  plates: string[]
  hidden: Hidden[]
  job: Job | null
  nextJob: { job: Job; checks: { label: string; done: boolean }[]; ready: boolean } | null
  legion: SoldierProfile[]
  legionPower: number
  legionTitle: string
  legionNextIn: number
  /** Your active pet (Pip by default) and its mood today. */
  companion: { pet: OwnedPet; mood: CompanionMood; name: string } | null
  /** Every pet: owned, hatching eggs, still to find. */
  pets: PetsState | null
  /** Beasts on guard: pet id -> quest id. */
  beastGuards: Record<string, string>
  /** Human companion portraits: "companionId:outfitId" -> photo id. */
  portraits: Record<string, string>
  /** The outfit each human companion is wearing. */
  outfits: Record<string, string>
}

export interface Logs {
  purchases?: Purchase[]
  savings?: SavingsEntry[]
  sets?: ExerciseSet[]
  people?: Person[]
  contacts?: Contact[]
  focusRuns?: FocusRun[]
  bosses?: Boss[]
  journal?: JournalEntry[]
  surprises?: SurpriseClear[]
  plans?: Plan[]
  planFunds?: PlanFund[]
  memories?: Memory[]
  places?: Place[]
  loot?: LootDrop[]
  transactions?: Transaction[]
  penaltyClears?: PenaltyClear[]
  bonuses?: BonusRecord[]
}

const weight = (c: Completion) => (c.version === 'full' ? 1 : 0.5)

export function summarize(
  player: Player,
  quests: Quest[],
  completions: Completion[],
  now: Date,
  { purchases = [], savings = [], sets = [], people = [], contacts = [], focusRuns = [], bosses = [], journal = [], surprises = [], plans = [], planFunds = [], memories = [], places = [], loot = [], transactions = [], penaltyClears = [], bonuses = [] }: Logs = {},
): Summary {
  const today = dayKey(now, player.settings.resetHour)
  const week = weekOf(today)
  const startDay = dayKey(new Date(player.createdAt), player.settings.resetHour)
  const budget = player.settings.monthlyBudget
  const month = monthOf(today)
  // A big night out grants a Recovery Day token for the next day.
  const recoveryDays = new Set(purchases.filter(p => p.special === 'bigNight').map(p => addDays(p.forDay ?? p.day, 1)))
  // A bought Day Off pass makes its own day a Recovery Day (owner, Nov 2026: "a way to buy a day break from dailies").
  for (const p of purchases) if (p.special === 'dayOff') recoveryDays.add(p.forDay ?? p.day)
  // A redeemed lazy-day coupon makes that day a Recovery Day too.
  const extrasOn = player.features?.extras !== false
  const couponRecords = new Map(bonuses.filter(b => b.kind === 'coupon').map(b => [b.id, b]))
  if (extrasOn) {
    for (const use of bonuses.filter(b => b.kind === 'coupon-use')) if (couponById(couponRecords.get(use.value)?.value ?? '')?.recovery) recoveryDays.add(use.day)
  }

  // Travel titles pay XP once each; they don't depend on level, so they're counted first.
  const travel = player.features?.memories !== false ? travelCounts(memories, places) : { places: 0, cities: 0, countries: 0 }
  const travelXp = earnedBadges({ level: 0, bestStreak: {}, currentStreak: {}, bossesDefeated: 0, focusMinutes: 0, journalEntries: 0, hangouts: 0, ...travel }).filter(b => TRAVEL_IDS.has(b.id)).length * TRAVEL_XP
  const rawXp =
    completions.reduce((sum, c) => sum + c.xp, 0) + purchases.reduce((sum, p) => sum + p.xp, 0) + contacts.reduce((sum, c) => sum + c.xp, 0) +
    focusRuns.reduce((sum, r) => sum + r.xp, 0) +
    bosses.filter(b => b.defeatedAt).length * BOSS_XP +
    surprises.reduce((sum, s) => sum + s.xp, 0) +
    travelXp +
    (player.features?.cards !== false ? starUpXp(loot) : 0) +
    (player.features?.finance !== false ? financeXp(transactions, player.finance, dayKey(now, player.settings.resetHour)) : 0)
  // Surprise rewards that pay XP (src/engine/extras.ts): rolls, Red Gates, job changes, hidden achievements.
  const seed = `${player.id}:${player.createdAt}`
  const rolls = bonuses.filter(b => b.kind === 'roll')
  const gateClears = bonuses.filter(b => b.kind === 'gate')
  const jobsTaken = bonuses.filter(b => b.kind === 'job').sort((a, b) => a.createdAt - b.createdAt)
  const jobAt = (id: string) => jobsTaken.find(j => j.value === id)?.createdAt ?? null
  const legionOn = player.features?.legion !== false
  const mainsClearedAt = quests.filter(q => q.kind === 'main' && (q.stages?.length ?? 0) > 0).flatMap(q => {
    const done = completions.filter(c => c.questId === q.id)
    return done.length >= (q.stages?.length ?? 0) ? [Math.max(...done.map(c => c.createdAt))] : []
  })
  const legion = legionOn ? shadowLegion(seed, jobAt('shadowcaller'), jobAt('legion-captain'), completions, bosses, mainsClearedAt) : { soldiers: [] as Soldier[], nextIn: 0 }
  const allDailyIds = new Set(quests.filter(q => q.kind === 'daily').map(q => q.id))
  const extrasDoneOn = new Map<string, Set<string>>()
  for (const c of completions) if (allDailyIds.has(c.questId)) (extrasDoneOn.get(c.day) ?? extrasDoneOn.set(c.day, new Set()).get(c.day)!).add(c.questId)
  const perfectList = perfectDays(
    { dailies: quests.filter(q => q.kind === 'daily' && q.active).map(q => ({ id: q.id, since: dayKey(new Date(q.createdAt), player.settings.resetHour) })), doneOn: extrasDoneOn, restDays: recoveryDays },
    startDay,
    today,
  )
  const couponsUsed = bonuses.filter(b => b.kind === 'coupon-use').length
  const hidden = extrasOn
    ? earnedHidden({
        completions, dailyIds: allDailyIds, perfectDays: perfectList, activeDays: new Set(extrasDoneOn.keys()), startDay,
        gatesCleared: gateClears.length, goldenCleared: completions.filter(c => c.golden).length,
        rolls: rolls.map(r => Number(r.value)), loot, soldiers: legion.soldiers.length, couponsUsed,
      })
    : []
  // Daily motivation (src/engine/motivation.ts): Core 3, runs, comeback, weekend gate, weekly chest.
  const activeDailies = quests.filter(q => q.kind === 'daily' && q.active)
  const coreIds = (player.dailyPlan?.core ?? []).filter(id => activeDailies.some(q => q.id === id)).slice(0, CORE_MAX)
  const blocks = player.dailyPlan?.blocks ?? {}
  const minRate = player.incentives?.minRate ?? DEFAULT_MIN_RATE
  const playLog = {
    dailies: activeDailies.map(q => ({ id: q.id, since: dayKey(new Date(q.createdAt), player.settings.resetHour) })),
    doneOn: extrasDoneOn,
    restDays: recoveryDays,
    core: new Set(coreIds),
  }
  const clearedAtMap = new Map<string, number>()
  for (const c of completions) if (allDailyIds.has(c.questId)) clearedAtMap.set(`${c.day}|${c.questId}`, Math.min(clearedAtMap.get(`${c.day}|${c.questId}`) ?? Infinity, c.createdAt))
  const blockInput = {
    blocks,
    dueOn: (d: string) => playLog.dailies.filter(q => q.since <= d).map(q => q.id),
    clearedAt: (d: string, id: string) => clearedAtMap.get(`${d}|${id}`) ?? null,
    wakeTime: player.settings.wakeTime,
    bedTime: player.settings.bedTime,
  }
  let blockXp = 0
  if (Object.keys(blocks).length) {
    for (let d = startDay; d <= today; d = addDays(d, 1)) {
      if (blockCleared(blockInput, 'morning', d)) blockXp += BLOCK_XP
      if (blockCleared(blockInput, 'evening', d)) blockXp += BLOCK_XP
    }
  }
  const loginXp = bonuses.filter(b => b.kind === 'login').reduce((sum, b) => sum + (Number(b.value) || 0), 0)
  const chestXp = loginXp + bonuses.filter(b => b.kind === 'chest').reduce((sum, b) => sum + (Number(b.value) || 0) * CHEST_XP_PER_POINT, 0)
  const extrasXp = blockXp + chestXp + (extrasOn
    ? rolls.reduce((sum, r) => sum + rollReward(Number(r.value)).xp, 0) + gateClears.length * GATE_XP + hidden.length * HIDDEN_XP
    : 0) + bonuses.filter(b => b.kind === 'ability').reduce((sum, b) => sum + (Number(b.value.split(':')[1]) || 0), 0)
  const jobXp = legionOn ? jobsTaken.reduce((sum, j) => sum + (jobById(j.value)?.xp ?? 0), 0) : 0

  // Wallet: each month caps at the budget and the overflow goes to the Vault.
  // When a month ends, whatever the wallet didn't spend rolls into the Vault too.
  // "Start my money from $0" drops everything earned or spent before that moment.
  const since = player.moneySince ?? 0
  const noon = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd, 12).getTime() }
  const budgetOn = (d: string) => budgetAt(player.budgetChanges, budget, noon(d))
  const earnedBy = new Map<string, number>()
  const events: EarningEvent[] = []
  for (const c of completions) {
    if (c.createdAt < since) continue
    earnedBy.set(monthOf(c.day), (earnedBy.get(monthOf(c.day)) ?? 0) + c.dollars)
    events.push({ month: monthOf(c.day), at: c.createdAt, dollars: c.dollars })
  }
  // Surprise rewards pay dollars too, more for better ones (owner's call; see EXTRA_PAY), scaled by that day's budget.
  const extraPay = extrasOn ? extraDollarsByDay(bonuses, perfectList, budgetOn, legionOn) : new Map<string, number>()
  for (const [d, amount] of extraPay) {
    if (noon(d) < since) continue
    earnedBy.set(monthOf(d), (earnedBy.get(monthOf(d)) ?? 0) + amount)
    events.push({ month: monthOf(d), at: noon(d), dollars: amount })
  }
  // Penalties (if on) come off XP and that month's earnings.
  const resetHour = player.settings.resetHour
  const doneOn = new Map<string, Set<string>>()
  for (const c of completions) {
    if (!doneOn.has(c.day)) doneOn.set(c.day, new Set())
    doneOn.get(c.day)!.add(c.questId)
  }
  const penalty =
    player.features?.penalties !== false && player.penaltiesSince
      ? penalties({
          difficulty: player.settings.difficulty,
          since: player.penaltiesSince,
          today,
          dailies: quests.filter(q => q.kind === 'daily' && q.active).map(q => ({ id: q.id, since: dayKey(new Date(q.createdAt), resetHour) })),
          doneOn,
          restDays: recoveryDays,
          earnedBy,
        })
      : null
  for (const [m, lost] of penalty?.dollarsLost ?? []) earnedBy.set(m, (earnedBy.get(m) ?? 0) - lost)
  // Wallet vs Vault, each earning against the budget in effect when it was earned.
  const settled = settleEarnings(events, player.budgetChanges, budget)
  for (const [m, lost] of penalty?.dollarsLost ?? []) {
    const mm = settled.get(m)
    if (!mm) continue
    const fromOverflow = Math.min(mm.overflow, lost)
    mm.overflow -= fromOverflow
    mm.wallet = Math.max(0, mm.wallet - (lost - fromOverflow))
  }
  // Combo, perfect days, shields and Penalty Quests (src/engine/incentives.ts).
  const incentivesOn = player.features?.incentives !== false
  const penaltyQuestOn = player.features?.penaltyQuest !== false
  const incentives =
    player.incentives && (incentivesOn || penaltyQuestOn)
      ? incentiveState(
          {
            dailies: quests.filter(q => q.kind === 'daily' && q.active).map(q => ({ id: q.id, since: dayKey(new Date(q.createdAt), resetHour) })),
            doneOn,
            restDays: recoveryDays,
            core: new Set(coreIds),
          },
          player.incentives,
          penaltyClears,
          today,
          `${player.id}:${player.createdAt}`,
          penaltyQuestOn,
        )
      : null
  const totalXp = Math.max(0, rawXp + extrasXp + jobXp + (incentivesOn ? (incentives?.perfectXp ?? 0) : 0) - (penalty?.xpLost ?? 0))

  const spentBy = new Map<string, number>()
  let vaultSpent = 0
  for (const p of purchases) {
    if (p.createdAt < since) continue
    spentBy.set(monthOf(p.day), (spentBy.get(monthOf(p.day)) ?? 0) + p.fromWallet)
    vaultSpent += p.fromVault
  }
  let vault = -vaultSpent
  const inflow: number[] = []
  for (const [m, mm] of [...settled].sort(([a], [b]) => a.localeCompare(b))) {
    const rollover = m < month ? Math.max(0, mm.wallet - (spentBy.get(m) ?? 0)) : 0
    vault += mm.overflow + rollover
    if (m < month && m >= monthOf(startDay)) inflow.push(mm.overflow + rollover)
  }
  const recent = inflow.slice(-3)
  const inPlans = Math.max(0, planFunds.filter(f => f.createdAt >= since).reduce((sum, f) => sum + f.amount, 0))
  const earned = round2(settled.get(month)?.wallet ?? 0)
  const spent = round2(spentBy.get(month) ?? 0)
  const wallet: WalletSummary = {
    month,
    budget,
    earned,
    spent,
    available: round2(Math.max(0, earned - spent)),
    vault: round2(Math.max(0, vault - inPlans)),
    inPlans: round2(inPlans),
    perMonth: recent.length ? round2(recent.reduce((a, b) => a + b, 0) / recent.length) : null,
  }


  const byId = new Map(quests.map(q => [q.id, q]))
  const todayDone = new Map<string, Completion>()
  const weekDone = new Map<string, Completion>()
  const stagesDone = new Map<string, Set<string>>()
  for (const c of completions) {
    const kind = byId.get(c.questId)?.kind
    if (kind === 'daily' && c.day === today) todayDone.set(c.questId, c)
    if (kind === 'side' && weekOf(c.day) === week) weekDone.set(c.questId, c)
    if (kind === 'main' && c.stageId) {
      if (!stagesDone.has(c.questId)) stagesDone.set(c.questId, new Set())
      stagesDone.get(c.questId)!.add(c.stageId)
    }
  }

  const mainProgress = new Map<string, MainQuestProgress>()
  let mainQuestsCleared = 0
  for (const q of quests) {
    if (q.kind !== 'main') continue
    const stages = q.stages ?? []
    const doneIds = stagesDone.get(q.id) ?? new Set()
    const cleared = stages.filter(s => doneIds.has(s.id)).length
    const current = stages.find(s => !doneIds.has(s.id))?.id ?? null
    const done = stages.length > 0 && current === null
    if (done) mainQuestsCleared++
    mainProgress.set(q.id, { cleared, current, done })
  }

  const dailies = quests.filter(q => q.kind === 'daily' && q.active)
  const { stats, completionRate } = statScores(player, dailies, completions, recoveryDays, today, startDay)

  // Streaks count back from today (or yesterday if today isn't done yet).
  // A Recovery Day neither breaks a streak nor adds to it.
  const streaks = new Map<string, number>()
  const saved = new Set(bonuses.filter(b => b.kind === 'wildcard-use' && b.questId).map(b => `${b.questId}:${b.day}`))
  const casualPause = !!penalty && player.settings.difficulty === 'casual'
  for (const q of dailies) {
    const days = new Set(completions.filter(c => c.questId === q.id).map(c => c.day))
    let day = days.has(today) ? today : addDays(today, -1)
    let streak = 0
    let gap = 0
    for (let guard = 0; guard < 3650; guard++) {
      if (days.has(day)) {
        streak++
        gap = 0
      } else if (!recoveryDays.has(day) && !saved.has(`${q.id}:${day}`)) {
        // Casual mode pauses a streak over a couple of missed days instead of breaking it.
        if (!casualPause || day < (player.penaltiesSince ?? today) || ++gap > CASUAL_PAUSE_DAYS) break
      }
      day = addDays(day, -1)
    }
    streaks.set(q.id, streak)
  }

  // Badges: best-ever and current streak per stat, from every daily of that stat.
  const bestStreak: Partial<Record<StatKey, number>> = {}
  const currentStreak: Partial<Record<StatKey, number>> = {}
  for (const q of dailies) {
    const days = new Set(completions.filter(c => c.questId === q.id).map(c => c.day))
    bestStreak[q.stat] = Math.max(bestStreak[q.stat] ?? 0, longestStreak(days, recoveryDays, addDays))
    currentStreak[q.stat] = Math.max(currentStreak[q.stat] ?? 0, streaks.get(q.id) ?? 0)
  }
  const level = levelFromXp(totalXp)
  const badgeInput = {
    level: level.level,
    bestStreak,
    currentStreak,
    bossesDefeated: bosses.filter(b => b.defeatedAt).length,
    focusMinutes: focusRuns.reduce((sum, r) => sum + r.minutes, 0),
    journalEntries: journal.length,
    hangouts: contacts.filter(c => c.kind === 'hangout').length,
    ...travel,
  }

  // Surprise rewards state for the screens.
  const todayDailies = dailies.filter(q => dayKey(new Date(q.createdAt), player.settings.resetHour) <= today)
  const skills = activeSkills(player.skills, level.level)
  const effects = skillEffects(skills)
  const skillUses = bonuses.filter(b => b.kind === 'skilluse').map(b => ({ skillId: b.value, day: b.day, at: b.createdAt }))
  const usedToday = (id: string) => skillUses.filter(u => u.skillId === id && u.day === today)
  const summonedAt = usedToday('summon-gate')[0]?.at ?? null
  const gate = extrasOn ? gateToday(seed, today, player.settings.wakeTime, player.settings.bedTime, effects.gateMinutes, summonedAt) : null
  const overdriveAt = usedToday('overdrive')[0]?.at ?? null
  const overdriveLeft = overdriveAt === null ? 0 : Math.max(0, OVERDRIVE_QUESTS - completions.filter(c => c.day === today && c.createdAt > overdriveAt).length)
  const rerolls = usedToday('reroll').length
  const rollFor = (day: string) => (perfectList.includes(day) && !rolls.some(r => r.day === day) ? day : null)
  const rollDay = extrasOn ? (rollFor(today) ?? rollFor(addDays(today, -1))) : null
  const usedCoupons = new Set(bonuses.filter(b => b.kind === 'coupon-use').map(b => b.value))
  const jobInput = {
    level: level.level,
    perfectDays: perfectList.length,
    sideClears: completions.filter(c => quests.find(q => q.id === c.questId)?.kind === 'side').length,
    bestCombo: incentives?.bestCombo ?? 0,
    soldiers: legion.soldiers.length,
    bossesDefeated: bosses.filter(b => b.defeatedAt).length,
    mainsCleared: mainsClearedAt.length,
  }
  const taken = new Set(jobsTaken.map(j => j.value))
  const nextJob = JOBS.find(j => !taken.has(j.id)) ?? null
  const missedYesterday = todayDailies.filter(q => dayKey(new Date(q.createdAt), player.settings.resetHour) <= addDays(today, -1) && !completions.some(c => c.questId === q.id && c.day === addDays(today, -1))).length
  const pets = player.features?.companion !== false
    ? petsState({
        beastGuards: Object.fromEntries(Object.entries(player.legion?.guards ?? {}).filter(([k]) => k.startsWith('beast:')).map(([k, v]) => [k.slice(6), v])),
        damageScale: effects.petDamage,
        reviveClears: effects.reviveClears,
        completions,
        perfectDays: perfectList,
        bonuses,
        milestones: { bestCombo: incentives?.bestCombo ?? 0, level: level.level, bossesDefeated: bosses.filter(b => b.defeatedAt).length, gatesCleared: gateClears.length, hiddenIds: new Set(hidden.map(h => h.id)) },
        names: player.petNames,
        pipName: player.companionName,
        // Pip keeps the growth it had from your best combo before pets could be swapped.
        pipHeadStart: (incentives?.bestCombo ?? 0) * 3,
        days: (() => {
          // Finished game days since you started: dailies missed, perfect or not, Recovery Days.
          const out: NeglectDay[] = []
          for (let d = startDay; d < today; d = addDays(d, 1)) {
            const due = quests.filter(q => q.kind === 'daily' && q.active && dayKey(new Date(q.createdAt), player.settings.resetHour) <= d)
            const done = extrasDoneOn.get(d) ?? new Set<string>()
            const missed = due.filter(q => !done.has(q.id)).length
            const [y, m, dd] = d.split('-').map(Number)
            out.push({ day: d, end: new Date(y, m - 1, dd + 1, player.settings.resetHour).getTime(), missed, perfect: due.length > 0 && missed === 0, rest: recoveryDays.has(d) })
          }
          return out
        })(),
        dateClears: (() => {
          const byQuest = new Map(quests.filter(q => q.templateId?.startsWith('date:')).map(q => [q.id, q.templateId!.split(':')[1]]))
          const out = new Map<string, number>()
          for (const c of completions) {
            const who = byQuest.get(c.questId)
            if (who) out.set(who, (out.get(who) ?? 0) + 1)
          }
          return out
        })(),
      })
    : null
  const profiles = soldierProfiles(seed, legion.soldiers, player.legion, completions)
  const extras: ExtrasState = {
    on: extrasOn,
    golden: extrasOn ? goldenQuestId(rerolls ? `${seed}:reroll${rerolls}` : seed, today, todayDailies) : null,
    gate: gate && { ...gate, count: gateCount(gate, completions, allDailyIds), needed: GATE_NEEDED, cleared: gateClears.some(g => g.day === today) },
    rollDay,
    roll: rollDay ? Math.min(20, luckyRoll(seed, rollDay) + effects.rollBonus) : null,
    rolledToday: rolls.find(r => r.day === today) ? Number(rolls.find(r => r.day === today)!.value) : null,
    cursedToday: rolls.some(r => r.day === today && r.value === '1'),
    coupons: extrasOn ? [...couponRecords.values()].filter(c => !usedCoupons.has(c.id)).flatMap(c => {
      const coupon = couponById(c.value)
      return coupon ? [{ record: c, coupon }] : []
    }) : [],
    couponsUsed,
    wildcards: extrasOn ? Math.max(0, bonuses.filter(b => b.kind === 'wildcard').length - bonuses.filter(b => b.kind === 'wildcard-use').length) : 0,
    wildcardOffers: extrasOn ? wildcardOffers(todayDailies, completions, today, recoveryDays, saved, startDay) : [],
    plates: PLATES.filter(p => p.earned({ level: level.level, bestCombo: incentives?.bestCombo ?? 0, gatesCleared: gateClears.length, jobs: taken })).map(p => p.id),
    hidden,
    job: legionOn ? (jobById(jobsTaken[jobsTaken.length - 1]?.value ?? '') ?? null) : null,
    nextJob: legionOn && nextJob ? { job: nextJob, checks: nextJob.trial.map(t => ({ label: t.label, done: t.done(jobInput) })), ready: nextJob.trial.every(t => t.done(jobInput)) } : null,
    legion: profiles,
    legionPower: (effects.pact ? 2 : 1) * (profiles.reduce((n, p) => n + p.power, 0) + (pets?.owned ?? []).filter(p => !p.def.human && p.condition !== 'dead').reduce((n, p) => n + beastPower({ id: p.def.id, rarity: p.def.rarity, level: p.level, evolved: p.evolved }), 0)),
    legionTitle: legionTitle(legion.soldiers.length),
    legionNextIn: legion.nextIn,
    companion: pets ? { pet: pets.active, mood: companionState(incentives?.bestCombo ?? 0, todayDailies.filter(q => todayDone.has(q.id)).length, todayDailies.length, missedYesterday).mood, name: pets.active.name } : null,
    pets,
    outfits: player.companionOutfits ?? {},
    beastGuards: Object.fromEntries(Object.entries(player.legion?.guards ?? {}).filter(([k]) => k.startsWith('beast:')).map(([k, v]) => [k.slice(6), v.questId])),
    portraits: Object.fromEntries(bonuses.filter(b => b.kind === 'portrait' && b.photoId).sort((a, b) => a.createdAt - b.createdAt).map(b => [b.value, b.photoId!])),
  }

  const plan = playerPlan(player, startDay)
  const routineQuestIds = new Set(quests.filter(q => q.templateId === 'str-routine').map(q => q.id))
  const routineDone_ = completions.filter(c => routineQuestIds.has(c.questId))
  const trainedDays = new Set(routineDone_.map(c => c.day))
  const routineFullDays = new Set(routineDone_.filter(c => c.version === 'full').map(c => c.day))
  const { kind, index, upcoming } = planDay(plan, trainedDays, today)
  const exercises = dayExercises(plan, kind)

  return {
    login: (() => {
      const days = new Set(bonuses.filter(b => b.kind === 'login').map(b => b.day))
      const claimed = days.has(today)
      const streak = loginStreak(days, today)
      const upcoming = claimed ? streak : streak + 1
      return { streak, claimedToday: claimed, next: loginReward(upcoming), milestone: nextLoginMilestone(upcoming) }
    })(),
    motivation: (() => {
      const opened = new Set(bonuses.filter(b => b.kind === 'chest').map(b => b.sourceId.replace(/^chest-/, '')))
      const openable = openableChest(today, opened)
      const blockState = (b: DailyBlock) => {
        const ids = playLog.dailies.filter(q => q.since <= today && blocks[q.id] === b).map(q => q.id)
        return { ids, done: ids.filter(id => extrasDoneOn.get(today)?.has(id)).length, cleared: blockCleared(blockInput, b, today), deadline: blockDeadline(b, today, player.settings.wakeTime, player.settings.bedTime) }
      }
      return {
        core: coreIds,
        comeback: comebackDay(playLog, today, startDay, minRate),
        badDay: bonuses.some(b => b.kind === 'badday' && b.day === today),
        goodToday: goodDay(playLog, today, minRate),
        weekend: { ...weekendGate(playLog, today, startDay, minRate), on: player.incentives?.earnWeekend !== false },
        chest: { week: mondayOf(today), points: chestPoints(playLog, mondayOf(today), today, startDay, minRate), openable, openablePoints: openable ? chestPoints(playLog, openable, today, startDay, minRate) : 0 },
        blocks: { morning: blockState('morning'), evening: blockState('evening') },
      }
    })(),
    recoveryDays,
    progression: {
      skills,
      effects,
      pointsLeft: pointsLeft(player.skills, level.level),
      hunter: hunterRank(level.level),
      avatarStage: avatarStage(level.level),
      abilityUsedToday: bonuses.some(b => b.kind === 'ability' && b.day === today),
      cooldowns: Object.fromEntries(SKILLS.filter(s => s.active && skills.has(s.id)).map(s => [s.id, skillReadyOn(s.id, skillUses, today)])),
      overdriveLeft,
    },
    today,
    week,
    totalXp,
    level,
    badges: earnedBadges(badgeInput),
    streakBonus: streakBonuses(badgeInput),
    themes: unlockedThemes(badgeInput),
    penalty,
    restDays: recoveryDays,
    plans: plans
      .filter(p => p.status === 'active')
      .map(p => planStatus(p, planFunds, purchases, today, wallet.perMonth))
      .sort((a, b) => (a.plan.date || '9999').localeCompare(b.plan.date || '9999')),
    wallet,
    savings: savingsStatus(player.settings.savingsGoal, savings, month),
    stats,
    completionRate,
    rank: playerRank(completionRate),
    todayDone,
    weekDone,
    mainProgress,
    mainQuestsCleared,
    streaks,
    recoveryToday: recoveryDays.has(today),
    routine: { plan, kind, index, upcoming, exercises, targets: routineTargets(exercises), done: routineDone(sets, today) },
    bosses: bossStatus(bosses, focusRuns),
    focusToday: focusRuns.filter(r => r.day === today).reduce((sum, r) => sum + r.minutes, 0),
    party: partyBonds(people, contacts, today, at => dayKey(new Date(at), player.settings.resetHour)),
    travel,
    incentives,
    extras,
    routineOffer: progressionDue(routineFullDays, recoveryDays, today, player.routineReviewedOn) ? raisePlan(plan) : null,
  }
}

/**
 * 0-100 per stat over the rolling 30-day window ending on `today`. Past days
 * count fully; `today` only counts what is already done, so stats don't dip
 * every morning before you start. Recovery Days are skipped, so a planned rest
 * never lowers a stat. Also used to draw stat history (each past day as "today").
 */
export function statScores(
  player: Pick<Player, 'stats'>,
  dailies: Quest[],
  completions: Completion[],
  recoveryDays: Set<string>,
  today: string,
  startDay: string,
): { stats: Partial<Record<StatKey, number>>; completionRate: number } {
  const pastDays = Math.min(STAT_WINDOW_DAYS - 1, Math.max(0, daysBetween(startDay, today)))
  const windowStart = addDays(today, -pastDays)
  let restDays = 0
  for (const d of recoveryDays) if (d >= windowStart && d < today) restDays++
  const countedDays = pastDays - restDays
  const inWindow = completions.filter(c => c.day >= windowStart && c.day <= today)
  const doneToday = new Set(inWindow.filter(c => c.day === today).map(c => c.questId))

  const stats: Partial<Record<StatKey, number>> = {}
  let allDone = 0
  let allPossible = 0
  for (const stat of player.stats) {
    const statDailies = dailies.filter(q => q.stat === stat)
    const ids = new Set(statDailies.map(q => q.id))
    const done = inWindow.filter(c => ids.has(c.questId)).reduce((s, c) => s + weight(c), 0)
    const possible = statDailies.length * countedDays + statDailies.filter(q => doneToday.has(q.id)).length
    const counted = Math.min(done, possible)
    stats[stat] = possible > 0 ? Math.round((100 * counted) / possible) : 0
    allDone += counted
    allPossible += possible
  }
  return { stats, completionRate: allPossible > 0 ? Math.min(1, allDone / allPossible) : 0 }
}
