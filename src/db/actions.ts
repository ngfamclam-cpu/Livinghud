// The only place that writes game data. Each action updates the database,
// then announces what happened on the event bus.

import {
  WEEKEND_ITEMS,
  dayOffCheck,
  dayOffPrice,
  weekendPrice,
  type WeekendPlan,
  DAILY_TEMPLATES,
  DATE_XP,
  MAIN_TEMPLATES,
  REWARD_TEMPLATES,
  REWARD_IDEAS,
  SIDE_TEMPLATES,
  SIDE_OFFERS,
  MAIN_OFFERS,
  addDays,
  dayKey,
  weekOf,
  checkPurchase,
  emit,
  questReward,
  dailyWeight,
  GOALS_PER_DAY,
  rollRarity,
  MIDAS_EVERY,
  skillById as findSkill,
  COMEBACK_MULT,
  CORE_MAX,
  CHEST_PACK_POINTS,
  CHEST_XP_PER_POINT,
  CHEST_PAY_PER_POINT,
  type DailyBlock,
  armyXpBoost,
  armyPackLuck,
  type BeastLike,
  canLearn,
  skillById,
  ABILITY_INFO,
  abilityXp,
  packGirls,
  packRarities,
  foilFor,
  GOLDEN_XP_MULT,
  HIDDEN_XP,
  PLATES,
  EXTRA_PAY,
  scalePay,
  shopLock,
  PACK_MILESTONES,
  PACK_SIZE,
  packMilestone,
  defaultIncentives,
  type Rarity,
  type IncentiveSettings,
  setCustomCards,
  customCard,
  stars,
  type DropSource,
  planVersion,
  CONTACT_XP,
  BOSS_XP,
  MINUTES_PER_HIT,
  focusQuestVersion,
  focusXp,
  journalVersion,
  featureOn,
  STREAK_BONUS,
  THEMES,
  SURPRISE_XP,
  PLAN_TEMPLATES,
  bookingBlock,
  expeditionStages,
  savedStageReached,
  dailySurprise,
  surpriseState,
  DEFAULT_BOND_DAYS,
  planDescription,
  missingPostureMoves,
  routineLevel,
  rewardRank,
  defaultPlan,
  summarize,
  type Completion,
  type CompletionVersion,
  type Circle,
  type ContactKind,
  type FeatureKey,
  type JournalEntry,
  type CustomCard,
  type Person,
  type ExerciseKey,
  type ExerciseSet,
  type FitnessBaseline,
  type PlayerSettings,
  type Player,
  type Plan,
  type Purchase,
  type Quest,
  type QuestStage,
  type TrainingPlan,
  type PostureScan,
  type Reward,
  type RewardSpecial,
  type StatKey,
  type Summary,
} from '../engine'
import { db, LOCAL_USER, newId } from './db'

export interface AwakeningAnswers {
  name: string
  stats: StatKey[]
  fitness: FitnessBaseline | null
  dailyTemplateIds: string[]
  mainTemplateIds: string[]
  rewardTemplateIds: string[]
  settings: PlayerSettings
}

export async function awaken(answers: AwakeningAnswers): Promise<void> {
  const now = Date.now()
  const quests: Quest[] = answers.dailyTemplateIds.map((id, i) => {
    const t = DAILY_TEMPLATES.find(t => t.id === id)!
    return {
      id: newId(),
      userId: LOCAL_USER,
      kind: 'daily',
      stat: t.stat,
      title: t.title,
      description: t.id === 'str-routine' ? planDescription(defaultPlan(answers.fitness, '')) : t.description,
      minVersion: t.minVersion,
      active: true,
      templateId: t.id,
      // Offset so quests keep the order the player picked them in.
      createdAt: now + i,
      updatedAt: now + i,
    }
  })
  answers.mainTemplateIds.forEach((id, i) => quests.push(mainFromTemplate(id, now + 100 + i)))
  const rewards = answers.rewardTemplateIds.map((id, i) => rewardFromTemplate(id, now + i))

  await db.transaction('rw', db.players, db.quests, db.rewards, async () => {
    await db.players.put({
      id: LOCAL_USER,
      userId: LOCAL_USER,
      penaltiesSince: dayKey(new Date(now), answers.settings.resetHour),
      name: answers.name,
      stats: answers.stats,
      fitness: answers.fitness,
      settings: answers.settings,
      createdAt: now,
      updatedAt: now,
    })
    await db.quests.bulkPut(quests)
    await db.rewards.bulkPut(rewards)
  })
  emit({ type: 'player.awakened', name: answers.name, stats: answers.stats })
  await (await import('./memories')).ensureMemoryQuest()
  await ensureIncentives()
}

export async function updateSettings(patch: Partial<PlayerSettings>): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return
  const settings = { ...player.settings, ...patch }
  // A new budget changes what quests pay from now on and where new money goes;
  // money already in the wallet or the Vault never moves (see settleEarnings).
  const oldBudget = player.settings.monthlyBudget
  const budgetChanges = patch.monthlyBudget !== undefined && patch.monthlyBudget !== oldBudget
    ? [...(player.budgetChanges ?? []), { at: Date.now(), from: oldBudget, to: patch.monthlyBudget }]
    : player.budgetChanges
  // A new difficulty applies from today, never to days already past.
  const restart = patch.difficulty && patch.difficulty !== player.settings.difficulty
  await db.players.update(LOCAL_USER, {
    settings,
    ...(budgetChanges ? { budgetChanges } : {}),
    ...(restart ? { penaltiesSince: dayKey(new Date(), settings.resetHour) } : {}),
    updatedAt: Date.now(),
  })
}

/** Starts counting penalties from today for a player who doesn't have a start day yet. */
export async function ensurePenaltyStart(): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player || player.penaltiesSince || !featureOn(player, 'penalties')) return
  await db.players.update(LOCAL_USER, { penaltiesSince: dayKey(new Date(), player.settings.resetHour) })
}

export async function snapshot() {
  const player = await db.players.get(LOCAL_USER)
  if (!player) throw new Error('No player yet')
  const [quests, completions, purchases, savings, sets] = await Promise.all([
    db.quests.where('userId').equals(LOCAL_USER).toArray(),
    db.completions.where('userId').equals(LOCAL_USER).toArray(),
    db.purchases.where('userId').equals(LOCAL_USER).toArray(),
    db.savings.where('userId').equals(LOCAL_USER).toArray(),
    db.sets.where('userId').equals(LOCAL_USER).toArray(),
  ])
  const [people, contacts, focusRuns, bosses, journal, surprises, plans, planFunds, memories, places, loot, transactions, penaltyClears, bonuses] = await Promise.all([
    db.people.where('userId').equals(LOCAL_USER).toArray(),
    db.contacts.where('userId').equals(LOCAL_USER).toArray(),
    db.focusRuns.where('userId').equals(LOCAL_USER).toArray(),
    db.bosses.where('userId').equals(LOCAL_USER).toArray(),
    db.journal.where('userId').equals(LOCAL_USER).toArray(),
    db.surprises.where('userId').equals(LOCAL_USER).toArray(),
    db.plans.where('userId').equals(LOCAL_USER).toArray(),
    db.planFunds.where('userId').equals(LOCAL_USER).toArray(),
    db.memories.where('userId').equals(LOCAL_USER).toArray(),
    db.places.where('userId').equals(LOCAL_USER).toArray(),
    db.loot.where('userId').equals(LOCAL_USER).toArray(),
    db.transactions.where('userId').equals(LOCAL_USER).toArray(),
    db.penaltyClears.where('userId').equals(LOCAL_USER).toArray(),
    db.bonuses.where('userId').equals(LOCAL_USER).toArray(),
  ])
  const summary = summarize(player, quests, completions, new Date(), {
    purchases, savings, sets, people, contacts, focusRuns, bosses, journal, surprises, plans, planFunds, memories, places, loot, transactions, penaltyClears, bonuses,
  })
  return { player, quests, completions, purchases, savings, sets, people, contacts, focusRuns, bosses, summary }
}

/** Announces level-ups, a full wallet and a met savings goal after any change. */
export async function announceProgress(before: Summary): Promise<void> {
  const { summary: after } = await snapshot()
  if (after.level.level > before.level.level) emit({ type: 'level.up', level: after.level.level })
  if (after.progression.hunter.rank !== before.progression.hunter.rank && after.level.level > before.level.level) {
    emit({ type: 'hunter.rankup', rank: after.progression.hunter.rank, title: after.progression.hunter.title, level: after.level.level })
  }
  if (after.progression.pointsLeft > before.progression.pointsLeft) {
    emit({ type: 'extra', title: 'Skill point earned', text: `You have ${after.progression.pointsLeft} to spend in the skill tree (More → Skills).` })
  }
  if (after.progression.avatarStage > before.progression.avatarStage) {
    emit({ type: 'extra', title: 'Your Hunter evolves', text: 'A new look is being drawn for your avatar.' })
  }
  for (const p of after.extras.pets?.owned ?? []) {
    const was = before.extras.pets?.owned.find(o => o.def.id === p.def.id)
    if (was && p.evolved && !was.evolved) emit({ type: 'extra', title: `${p.name} evolved!`, text: `It became ${p.form}. Its perk and ability are 50% stronger.` })
    if (was && p.ability && !was.ability) emit({ type: 'extra', title: `${p.name} learned a skill`, text: 'It has a daily ability now: tap it on the companion panel.' })
  }
  const { budget } = after.wallet
  if (budget > 0 && before.wallet.earned < budget && after.wallet.earned >= budget) {
    emit({ type: 'wallet.full', month: after.wallet.month, budget })
  }
  if (after.savings.target > 0 && !before.savings.met && after.savings.met) {
    emit({ type: 'savings.goalMet', month: after.wallet.month, target: after.savings.target })
  }
  const player = await db.players.get(LOCAL_USER)
  if (player && featureOn(player, 'badges')) {
    const had = new Set(before.badges.map(b => b.id))
    for (const b of after.badges) if (!had.has(b.id)) emit({ type: 'badge.earned', title: b.title, description: b.description })
  }
  if (player && featureOn(player, 'loot')) {
    for (const id of after.themes) {
      if (!before.themes.includes(id)) emit({ type: 'loot.dropped', name: THEMES.find(t => t.id === id)?.name ?? id })
    }
  }
  // Surprise rewards (src/engine/extras.ts).
  const a = after.extras
  const b = before.extras
  const hadHidden = new Set(b.hidden.map(h => h.id))
  for (const h of a.hidden) if (!hadHidden.has(h.id)) emit({ type: 'extra', title: `Hidden achievement: ${h.title}`, text: `${h.description}. +${HIDDEN_XP} XP · +$${scalePay(EXTRA_PAY.hidden, after.wallet.budget).toFixed(2)}.` })
  // Each hidden achievement pays its dollars once, on the day it's first seen.
  if (a.hidden.length) {
    const recorded = new Set((await db.bonuses.where('kind').equals('hidden').toArray()).filter(r => r.userId === LOCAL_USER).map(r => r.value))
    for (const h of a.hidden) {
      if (!recorded.has(h.id)) await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'hidden', day: after.today, sourceId: `hidden-${h.id}`, value: h.id, createdAt: Date.now() })
    }
  }
  for (const id of a.plates) if (!b.plates.includes(id)) emit({ type: 'extra', title: 'New name plate', text: `${PLATES.find(p => p.id === id)?.name ?? id} unlocked. Equip it in Settings.` })
  if (a.companion && b.companion && a.companion.pet.def.id === b.companion.pet.def.id && a.companion.pet.level > b.companion.pet.level) {
    emit({ type: 'extra', title: `${a.companion.name} grew!`, text: `Now level ${a.companion.pet.level}: ${a.companion.pet.def.id === 'pip' ? a.companion.pet.stage : a.companion.pet.stage}.` })
  }
  if (a.pets && b.pets) {
    for (const p of a.pets.owned) {
      const was = b.pets.owned.find(o => o.def.id === p.def.id)
      if (!was || !p.condition || p.condition === was.condition) continue
      if (was.condition === 'dead') emit({ type: 'extra', title: `${p.name} is back!`, text: 'Revived from the spirit realm at half health. Keep your dailies up this time.' })
      else if (p.condition === 'dead') emit({ type: 'extra', title: `${p.name} died`, text: `Too many missed dailies. Their growth is lost; clear ${p.reviveLeft} quests to revive them.` })
      else if (p.condition === 'critical') emit({ type: 'extra', title: `${p.name} is critical`, text: 'One more bad day could kill them. Clear your dailies.' })
      else if (p.condition === 'sick' && was.condition !== 'critical') emit({ type: 'extra', title: `${p.name} is sick`, text: 'Missed dailies are hurting them. A perfect day heals.' })
    }
    for (const p of a.pets.owned) {
      if (b.pets.owned.some(o => o.def.id === p.def.id)) continue
      const hatched = b.pets.eggs.some(e => e.pet.id === p.def.id)
      emit({ type: 'extra', title: hatched ? `${p.def.name} hatched!` : `New pet: ${p.def.name}`, text: `${p.def.blurb} Make it your companion in Rewards & Legion → Pets.` })
    }
  }
  if (a.legion.length > b.legion.length) {
    const joined = a.legion.filter(s => !b.legion.some(o => o.id === s.id))
    emit({ type: 'extra', title: 'Arise', text: `${joined.map(s => s.name).join(', ')} joined your Shadow Legion (${a.legion.length}).` })
  }
  for (const s of a.legion) {
    const was = b.legion.find(o => o.id === s.id)
    if (was && s.level > was.level) emit({ type: 'extra', title: `${s.displayName} levelled up`, text: `Now level ${s.level} (${s.rank}), power ${s.power}.` })
  }
  if (a.nextJob?.ready && !b.nextJob?.ready) emit({ type: 'extra', title: 'Job Change available', text: `The ${a.nextJob.job.title} trial is complete. Open the Legion to take it.` })
}

// ---- Quests ----

/** Completes a daily (today), a side quest (this week) or the current stage of a main quest. */
export async function completeQuest(
  quest: Quest,
  version: CompletionVersion = 'full',
  { at, via }: { at?: number; via?: 'automation' } = {},
): Promise<boolean> {
  const before = await snapshot()
  const { summary, player } = before
  if (!quest.active) return false

  // An automation can report something that happened before the app was opened:
  // it counts for the game day it happened on.
  const day = at ? dayKey(new Date(Math.min(at, Date.now())), player.settings.resetHour) : summary.today
  const mine = before.completions.filter(c => c.questId === quest.id)
  let stage: QuestStage | undefined
  if (quest.kind === 'daily' && mine.some(c => c.day === day)) return false
  if (quest.kind === 'side' && mine.some(c => weekOf(c.day) === weekOf(day))) return false
  if (quest.kind === 'main') {
    const current = summary.mainProgress.get(quest.id)?.current
    stage = quest.stages?.find(s => s.id === current)
    if (!stage) return false
    version = 'full'
  }

  const dailyShares = before.quests.filter(q => q.kind === 'daily' && q.active).reduce((sum, q) => sum + dailyWeight(q), 0)
  const base = questReward(quest, version, player.settings.monthlyBudget, dailyShares, stage)
  // A 30-day streak on this stat's dailies adds 10% XP (never dollars) while it holds.
  const bonus = featureOn(player, 'badges') && summary.streakBonus.has(quest.stat) ? 1 + STREAK_BONUS : 1
  // Perfect days in a row multiply quest XP (never dollars).
  const comboBoost = featureOn(player, 'incentives') ? (summary.incentives?.multiplier ?? 1) : 1
  // Today's Golden Quest pays triple XP (src/engine/extras.ts).
  const extras = await import('./extras')
  const golden = extras.goldenFor(summary, quest, day)
  // Skill tree XP and the active pet's perk (src/engine/progression.ts); Golden Touch makes Golden Quests ×4.
  const prog = summary.progression.effects
  // Every shadow beast you own helps: the one leading gives its full perk, the rest half.
  const petBoost = armyXpBoost(beastsOf(summary), quest.stat)
  const goldenMult = prog.goldenMult ?? GOLDEN_XP_MULT
  // Comeback (src/engine/motivation.ts): the day after a miss, dailies pay double XP.
  const comeback = quest.kind === 'daily' && summary.motivation.comeback ? COMEBACK_MULT : 1
  // Overdrive (active skill): the next 3 quests today pay double XP.
  const overdrive = day === summary.today && summary.progression.overdriveLeft > 0 ? 2 : 1
  // Midas Touch (ultimate): every 10th quest cleared pays double money.
  const midas = prog.midas && (before.completions.length + 1) % MIDAS_EVERY === 0
  const reward = { ...base, dollars: midas ? base.dollars * 2 : base.dollars, xp: Math.round(base.xp * bonus * comboBoost * prog.xp * petBoost * comeback * overdrive * (golden ? goldenMult : 1)) }
  if (midas) emit({ type: 'extra', title: 'Midas Touch', text: `Your ${before.completions.length + 1}th quest pays double: +$${(base.dollars * 2).toFixed(2)}.` })
  const completion: Completion = {
    id: newId(),
    userId: LOCAL_USER,
    questId: quest.id,
    stat: quest.stat,
    day,
    version,
    ...(stage ? { stageId: stage.id } : {}),
    xp: reward.xp,
    // The Golden Quest also pays a bonus in dollars (EXTRA_PAY).
    dollars: golden ? Math.round((reward.dollars + scalePay(EXTRA_PAY.golden, player.settings.monthlyBudget)) * 100) / 100 : reward.dollars,
    ...(golden ? { golden: true } : {}),
    createdAt: Date.now(),
  }
  await db.completions.add(completion)
  emit({ type: 'quest.completed', completion, questTitle: stage ? `${quest.title}: ${stage.title}` : quest.title, via })
  await dropLoot(quest.kind === 'main' ? 'main' : quest.templateId === 'str-routine' && version === 'full' ? 'strength' : 'quest', completion.id)
  if (quest.kind === 'daily') {
    await rewardPerfectDay(summary, day)
    await extras.afterDailyCleared(completion)
  }
  if (stage && quest.stages?.[quest.stages.length - 1].id === stage.id) {
    emit({ type: 'mainQuest.cleared', questId: quest.id, questTitle: quest.title })
    await extras.maybeEgg('main', completion.id)
  }
  await announceProgress(summary)
  // Clearing an Expedition stage by hand can make the next saving milestones due.
  if (stage) {
    const plan = await db.plans.where('userId').equals(LOCAL_USER).filter(p => p.questId === quest.id).first()
    if (plan) await advancePlanQuest(plan.id)
  }
  return true
}

/** Undoes today's daily, this week's side quest, or the last cleared main quest stage. */
export async function undoQuest(quest: Quest): Promise<void> {
  const { summary, completions } = await snapshot()
  let done: Completion | undefined
  if (quest.kind === 'daily') done = summary.todayDone.get(quest.id)
  if (quest.kind === 'side') done = summary.weekDone.get(quest.id)
  if (quest.kind === 'main') {
    done = completions.filter(c => c.questId === quest.id && c.stageId).sort((a, b) => b.createdAt - a.createdAt)[0]
  }
  if (!done) return
  await db.completions.delete(done.id)
  await removeLootFrom(done.id)
  if (quest.kind === 'daily') {
    const chestIds = [`perfect-${done.day}`, ...PACK_MILESTONES.flatMap(m => Array.from({ length: PACK_SIZE }, (_, i) => `pack-${done.day}-${m}-${i}`))]
    const forge = await import('./forge')
    forge.cancelDrops(chestIds)
    await db.loot.where('sourceId').anyOf(chestIds).delete()
    await forge.pruneOrphanForged()
    await (await import('./extras')).afterDailyUndone(done)
  }
  emit({ type: 'quest.undone', questId: quest.id, questTitle: quest.title })
}

/** A new daily quest. Daily pay re-splits automatically (see dailyWeight). */
export async function addDailyQuest(input: { stat: StatKey; title: string; description?: string; minVersion: string; templateId?: string }): Promise<void> {
  const now = Date.now()
  await db.quests.add({
    id: newId(),
    userId: LOCAL_USER,
    kind: 'daily',
    stat: input.stat,
    title: input.title.trim(),
    description: (input.description ?? '').trim(),
    minVersion: input.minVersion.trim() || 'Half of it',
    active: true,
    templateId: input.templateId ?? null,
    createdAt: now,
    updatedAt: now,
  })
}

export async function addSideQuest(input: { stat: StatKey; title: string; description: string; minVersion: string; templateId?: string }): Promise<void> {
  const now = Date.now()
  await db.quests.add({
    id: newId(),
    userId: LOCAL_USER,
    kind: 'side',
    stat: input.stat,
    title: input.title.trim(),
    description: input.description.trim(),
    minVersion: input.minVersion.trim() || 'Half of it',
    active: true,
    templateId: input.templateId ?? null,
    createdAt: now,
    updatedAt: now,
  })
}

export async function addSideFromTemplate(templateId: string): Promise<void> {
  const t = SIDE_TEMPLATES.find(t => t.id === templateId) ?? SIDE_OFFERS.find(t => t.id === templateId)
  if (t) await addSideQuest({ stat: t.stat, title: t.title, description: t.description, minVersion: t.minVersion, templateId: t.id })
}

export async function addMainFromTemplate(templateId: string): Promise<void> {
  await db.quests.add(mainFromTemplate(templateId, Date.now()))
}

/** A custom main quest: one stage per line, each paying a mid-size stage reward. */
export async function addCustomMain(input: { stat: StatKey; title: string; description: string; stageTitles: string[] }): Promise<void> {
  const now = Date.now()
  await db.quests.add({
    id: newId(),
    userId: LOCAL_USER,
    kind: 'main',
    stat: input.stat,
    title: input.title.trim(),
    description: input.description.trim(),
    minVersion: '',
    active: true,
    templateId: null,
    stages: input.stageTitles.map((title, i) => ({ id: `s${i + 1}`, title, description: '', xp: 150, basePay: 30 })),
    createdAt: now,
    updatedAt: now,
  })
}

/** Removes a quest from the board. Its history stays, so XP and money already earned are kept. */
export async function archiveQuest(quest: Quest): Promise<void> {
  await db.quests.update(quest.id, { active: false, updatedAt: Date.now() })
}

function mainFromTemplate(templateId: string, at: number): Quest {
  const t = MAIN_TEMPLATES.find(t => t.id === templateId) ?? MAIN_OFFERS.find(t => t.id === templateId)!
  return {
    id: newId(),
    userId: LOCAL_USER,
    kind: 'main',
    stat: t.stat,
    title: t.title,
    description: t.description,
    minVersion: '',
    active: true,
    templateId: t.id,
    stages: t.stages.map(s => ({ ...s })),
    createdAt: at,
    updatedAt: at,
  }
}

// ---- Rewards ----

export interface RewardInput {
  title: string
  price: number
  category: string
  special: RewardSpecial
  statGate?: { stat: StatKey; min: number } | null
  templateId?: string
}

function newReward(input: RewardInput, at: number): Reward {
  return {
    id: newId(),
    userId: LOCAL_USER,
    title: input.title.trim(),
    price: Math.max(0, Math.round(input.price * 100) / 100),
    category: input.category.trim() || 'Other',
    special: input.special,
    statGate: input.statGate ?? null,
    active: true,
    templateId: input.templateId ?? null,
    createdAt: at,
    updatedAt: at,
  }
}

function rewardFromTemplate(templateId: string, at: number): Reward {
  const t = [...REWARD_TEMPLATES, ...REWARD_IDEAS].find(t => t.id === templateId)!
  return newReward({ ...t, templateId: t.id }, at)
}

export async function addReward(input: RewardInput): Promise<void> {
  await db.rewards.add(newReward(input, Date.now()))
}

/** Adds suggested rewards the player doesn't already have. */
export async function addSuggestedRewards(templateIds: string[]): Promise<void> {
  const existing = new Set((await db.rewards.where('userId').equals(LOCAL_USER).toArray()).filter(r => r.active).map(r => r.templateId))
  const now = Date.now()
  await db.rewards.bulkAdd(templateIds.filter(id => !existing.has(id)).map((id, i) => rewardFromTemplate(id, now + i)))
}

/** Changes a reward's name, price, category or type. Its rank follows the new price. */
export async function updateReward(id: string, patch: Pick<RewardInput, 'title' | 'price' | 'category' | 'special'>): Promise<void> {
  await db.rewards.update(id, {
    title: patch.title.trim(),
    price: Math.max(0, Math.round(patch.price * 100) / 100),
    category: patch.category.trim() || 'Other',
    special: patch.special,
    updatedAt: Date.now(),
  })
}

/**
 * Buys something that isn't on the list, as needed. Same gates as any reward
 * (savings goal, level for its rank, wallet or Vault). Kept in the shop only if
 * asked; otherwise it's just in the purchase history. Returns why not if it can't.
 */
export async function buyOneOff(input: RewardInput, keep: boolean): Promise<string | null> {
  const reward = newReward(input, Date.now())
  const { summary, player } = await snapshot()
  const check = checkPurchase(reward, {
    level: summary.level.level,
    stats: summary.stats,
    wallet: summary.wallet.available,
    vault: summary.wallet.vault,
    savingsMet: summary.savings.met,
    mainQuestsCleared: summary.mainQuestsCleared,
    locked: shopLock(summary.incentives, player.incentives, featureOn(player, 'penaltyQuest')),
  })
  if (!check.ok) return check.reason
  await db.rewards.add({ ...reward, active: keep })
  return buyReward(reward)
}

export async function removeReward(reward: Reward): Promise<void> {
  await db.rewards.update(reward.id, { active: false, updatedAt: Date.now() })
}

/** Buys a reward if every gate passes. Returns why not when it can't. */
export async function buyReward(reward: Reward): Promise<string | null> {
  const { summary, player } = await snapshot()
  const check = checkPurchase(reward, {
    level: summary.level.level,
    stats: summary.stats,
    wallet: summary.wallet.available,
    vault: summary.wallet.vault,
    savingsMet: summary.savings.met,
    mainQuestsCleared: summary.mainQuestsCleared,
    locked: shopLock(summary.incentives, player.incentives, featureOn(player, 'penaltyQuest')),
  })
  if (!check.ok) return check.reason

  const purchase: Purchase = {
    id: newId(),
    userId: LOCAL_USER,
    rewardId: reward.id,
    title: reward.title,
    price: reward.price,
    rank: rewardRank(reward.price),
    special: reward.special,
    day: summary.today,
    fromWallet: check.fromWallet,
    fromVault: check.fromVault,
    xp: reward.special === 'date' ? DATE_XP : 0,
    stat: reward.special === 'date' ? 'CHA' : null,
    createdAt: Date.now(),
  }
  await db.purchases.add(purchase)
  emit({ type: 'reward.purchased', purchase })
  if (purchase.special === 'bigNight') emit({ type: 'recovery.granted', day: addDays(purchase.day, 1) })
  await announceProgress(summary)
  return null
}

/**
 * Buys from the weekend menu (drinks, food, tickets, date night, purchases) at
 * your real prices. Money is the only gate: wallet first, then the Vault, no
 * level needed. `count` is for rounds of drinks.
 */
export async function buyWeekend(itemId: string, count = 1, customPrice?: number, label?: string): Promise<string | null> {
  const { summary, player } = await snapshot()
  const item = itemId === 'purchase' ? null : WEEKEND_ITEMS.find(i => i.id === itemId)
  if (itemId !== 'purchase' && !item) return 'Unknown item'
  const n = Math.max(1, Math.min(20, Math.floor(count)))
  const unit = item ? weekendPrice(item, player.weekendPrices) : Math.max(0, customPrice ?? 0)
  if (!(unit > 0)) return 'Pick a price'
  const price = Math.round(unit * n * 100) / 100
  const check = checkPurchase({ price, statGate: null }, {
    level: summary.level.level,
    stats: summary.stats,
    wallet: summary.wallet.available,
    vault: summary.wallet.vault,
    savingsMet: summary.savings.met,
    mainQuestsCleared: summary.mainQuestsCleared,
    locked: shopLock(summary.incentives, player.incentives, featureOn(player, 'penaltyQuest')),
  }, { realLife: true })
  if (!check.ok) return check.reason
  // Earn your weekend: the menu opens after 5 good days out of the last 7.
  const gate = summary.motivation.weekend
  if (gate.on && !gate.open) return `Earn your weekend first: ${gate.good}/${gate.needed} good days this week`
  const special = item?.special ?? 'none'
  const name = item ? (n > 1 ? `${item.title} ×${n}` : item.title) : label?.trim() ? `${label.trim()}` : `Purchase $${unit}`
  const purchase: Purchase = {
    id: newId(),
    userId: LOCAL_USER,
    rewardId: `weekend:${itemId}`,
    title: name,
    price,
    rank: rewardRank(price),
    special,
    day: summary.today,
    fromWallet: check.fromWallet,
    fromVault: check.fromVault,
    xp: special === 'date' ? DATE_XP : 0,
    stat: special === 'date' ? 'CHA' : null,
    createdAt: Date.now(),
  }
  await db.purchases.add(purchase)
  emit({ type: 'reward.purchased', purchase })
  await announceProgress(summary)
  return null
}

/** "Start my money from $0": the wallet and Vault count only what's earned and spent from now on. Nothing is deleted. */
export async function resetMoney(): Promise<void> {
  await db.players.update(LOCAL_USER, { moneySince: Date.now(), updatedAt: Date.now() })
}

/**
 * Buys a Day Off pass for today or tomorrow: that day becomes a Recovery Day
 * (no penalties, streaks and combo pause, pets don't get hurt). Paid like the
 * weekend menu: wallet first, then the Vault, no level needed.
 */
export async function buyDayOff(forDay: string): Promise<string | null> {
  const { summary, player, purchases } = await snapshot()
  const why = dayOffCheck(purchases, forDay, summary.today, d => summary.recoveryDays.has(d))
  if (why) return why
  // Monarch's Pact (ultimate): the first Day Off pass each month is free.
  const freeThisMonth = summary.progression.effects.pact && !purchases.some(p => p.special === 'dayOff' && p.day.slice(0, 7) === summary.today.slice(0, 7))
  const price = freeThisMonth ? 0 : dayOffPrice(player.settings.monthlyBudget)
  const check = checkPurchase({ price, statGate: null }, {
    level: summary.level.level,
    stats: summary.stats,
    wallet: summary.wallet.available,
    vault: summary.wallet.vault,
    savingsMet: summary.savings.met,
    mainQuestsCleared: summary.mainQuestsCleared,
    locked: shopLock(summary.incentives, player.incentives, featureOn(player, 'penaltyQuest')),
  }, { realLife: true })
  if (!check.ok) return check.reason
  const purchase: Purchase = {
    id: newId(),
    userId: LOCAL_USER,
    rewardId: 'day-off',
    title: forDay === summary.today ? 'Day off (today)' : 'Day off (tomorrow)',
    price,
    rank: rewardRank(price),
    special: 'dayOff',
    day: summary.today,
    forDay,
    fromWallet: check.fromWallet,
    fromVault: check.fromVault,
    xp: 0,
    stat: null,
    createdAt: Date.now(),
  }
  await db.purchases.add(purchase)
  emit({ type: 'reward.purchased', purchase })
  emit({ type: 'recovery.granted', day: forDay })
  await announceProgress(summary)
  return null
}

/** Your own prices for the weekend menu, and your typical weekend for the budget helper. */
export async function saveWeekendPrefs(patch: { weekendPrices?: Record<string, number>; weekendPlan?: WeekendPlan }): Promise<void> {
  await db.players.update(LOCAL_USER, { ...patch, updatedAt: Date.now() })
}

/** Refunds a purchase made today, putting the money back where it came from. */
export async function refundPurchase(purchase: Purchase): Promise<void> {
  const { summary } = await snapshot()
  if (purchase.day !== summary.today) return
  await db.purchases.delete(purchase.id)
  // A refunded companion leaves again.
  await db.bonuses.where('sourceId').equals(`buy-${purchase.id}`).delete()
  emit({ type: 'reward.refunded', purchase })
}

// ---- Savings gate ----

export async function logSavings(kind: 'saved' | 'income', amount: number): Promise<void> {
  if (!(amount > 0)) return
  const { summary } = await snapshot()
  await db.savings.add({
    id: newId(),
    userId: LOCAL_USER,
    kind,
    amount: Math.round(amount * 100) / 100,
    day: summary.today,
    createdAt: Date.now(),
  })
  emit({ type: 'savings.logged', kind, amount })
  await announceProgress(summary)
}

export async function deleteSavings(id: string): Promise<void> {
  await db.savings.delete(id)
}

// ---- Auto-complete links ----

/** The secret in this player's auto-complete links. Saved on the player, so every synced device shares it. */
export async function ensureTriggerToken(): Promise<string | null> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return null
  if (player.settings.triggerToken) return player.settings.triggerToken
  return resetTriggerToken()
}

/** Makes a new secret; every old auto-complete link stops working. */
export async function resetTriggerToken(): Promise<string> {
  const token = randomCode()
  await updateSettings({ triggerToken: token })
  return token
}

/** Logs exercise an automation sent (e.g. a posture check-in reminder tap). */
export async function logFromTrigger(exercise: ExerciseKey, amount: number, at: number): Promise<void> {
  await logSet(exercise, amount, 'link', at)
}

/** Applies a completion an automation sent while the app was closed. */
export async function completeFromTrigger(questId: string, version: CompletionVersion, at: number): Promise<void> {
  const quest = await db.quests.get(questId)
  if (quest?.userId !== LOCAL_USER) return
  await completeQuest(quest, version, { at, via: 'automation' })
}

// No 0/O or 1/I, so a code copied by hand can't be misread. 25 characters is about 125 bits.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function randomCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(25)), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

// ---- Strength routine ----

/** Logs a set of the strength routine, then keeps the quest in step with the targets. */
export async function logSet(exercise: ExerciseKey, amount: number, source: ExerciseSet['source'], at?: number): Promise<void> {
  amount = Math.round(amount)
  if (amount === 0 || (source !== 'correction' && amount < 0)) return
  const { summary, player } = await snapshot()
  // A reminder tap can arrive later: it counts for the game day it happened on.
  const day = at ? dayKey(new Date(Math.min(at, Date.now())), player.settings.resetHour) : summary.today
  await db.sets.add({ id: newId(), userId: LOCAL_USER, exercise, amount, day, source, createdAt: Date.now() })
  const routine = (await snapshot()).summary.routine
  if (routine && source !== 'correction') {
    const name = routine.exercises.find(e => e.key === exercise)?.name ?? exercise
    emit({ type: 'workout.set', exercise, name, amount, total: routine.done[exercise] ?? 0, target: routine.targets[exercise] ?? 0 })
  }
  await syncRoutineQuest()
}

/** Sets today's total for an exercise by hand, e.g. when the camera miscounted. Honour system. */
export async function correctTotal(exercise: ExerciseKey, total: number): Promise<void> {
  const { summary } = await snapshot()
  const current = summary.routine?.done[exercise] ?? 0
  await logSet(exercise, Math.max(0, Math.round(total)) - current, 'correction')
}

export async function deleteSet(id: string): Promise<void> {
  await db.sets.delete(id)
  await syncRoutineQuest()
}

/**
 * Clears the strength quest once every target is hit, and un-clears an automatic
 * clear if a correction, deleted set or raised target means it no longer is.
 */
async function syncRoutineQuest(): Promise<void> {
  const { summary, quests } = await snapshot()
  const routine = summary.routine
  const quest = quests.find(q => q.kind === 'daily' && q.active && q.templateId === 'str-routine')
  if (!routine || !quest) return
  const full = routineLevel(routine.targets, routine.done) === 'full'
  const done = summary.todayDone.get(quest.id)
  if (full && !done) await completeQuest(quest, 'full')
  if (!full && done?.version === 'full') {
    await db.completions.delete(done.id)
    emit({ type: 'quest.undone', questId: quest.id, questTitle: quest.title })
  }
}

/** Saves the player's training plan (cycle, workouts, posture) and updates the quest text to match. */
export async function savePlan(plan: TrainingPlan): Promise<void> {
  const clean = (list: TrainingPlan['posture']) =>
    list.map(e => ({ ...e, name: e.name.trim(), target: Math.max(1, Math.round(e.target)) })).filter(e => e.name)
  const workouts: TrainingPlan['workouts'] = {}
  for (const [kind, list] of Object.entries(plan.workouts)) workouts[kind as keyof TrainingPlan['workouts']] = clean(list ?? [])
  const saved: TrainingPlan = { ...plan, workouts, posture: clean(plan.posture) }
  if (saved.cycle.length === 0) return
  const now = Date.now()
  await db.players.update(LOCAL_USER, { plan: saved, updatedAt: now })
  const quests = await db.quests.where('userId').equals(LOCAL_USER).toArray()
  for (const q of quests.filter(q => q.templateId === 'str-routine')) {
    await db.quests.update(q.id, { description: planDescription(saved), updatedAt: now })
  }
  await syncRoutineQuest()
}

/** Takes the System's offer of harder targets after 3 clean weeks. */
export async function acceptRoutineOffer(): Promise<void> {
  const { summary } = await snapshot()
  if (!summary.routineOffer) return
  await db.players.update(LOCAL_USER, { routineReviewedOn: summary.today })
  await savePlan(summary.routineOffer)
  emit({ type: 'routine.raised' })
}

/** "Not now": the System asks again after another 3 clean weeks. */
export async function declineRoutineOffer(): Promise<void> {
  const { summary } = await snapshot()
  await db.players.update(LOCAL_USER, { routineReviewedOn: summary.today, updatedAt: Date.now() })
}

export const POSTURE_UPDATE = 'posture-research-2026-10'

/**
 * Adds the research-based posture additions to a player's own plan: pelvic control
 * drills and posture check-ins, plus the incline walking and weekly scan side quests.
 */
export async function applyPostureUpdate(): Promise<void> {
  const { summary, quests } = await snapshot()
  const plan = summary.routine.plan
  const missing = missingPostureMoves(plan)
  if (missing.length > 0) await savePlan({ ...plan, posture: [...plan.posture, ...missing] })
  const active = new Set(quests.filter(q => q.active).map(q => q.templateId))
  for (const id of ['side-str-incline-walk', 'side-str-posture-scan']) if (!active.has(id)) await addSideFromTemplate(id)
  await dismissNotice(POSTURE_UPDATE)
}

export async function dismissNotice(id: string): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player || player.dismissedNotices?.includes(id)) return
  await db.players.update(LOCAL_USER, { dismissedNotices: [...(player.dismissedNotices ?? []), id], updatedAt: Date.now() })
}

/** Saves a posture scan, and clears the weekly scan side quest once both kinds are done this week. */
export async function saveScan(kind: PostureScan['kind'], value: number): Promise<void> {
  const { summary, quests } = await snapshot()
  await db.scans.add({ id: newId(), userId: LOCAL_USER, kind, value: Math.round(value * 10) / 10, day: summary.today, createdAt: Date.now() })
  const quest = quests.find(q => q.active && q.templateId === 'side-str-posture-scan')
  if (!quest) return
  const week = await db.scans.where('userId').equals(LOCAL_USER).filter(s => weekOf(s.day) === summary.week).toArray()
  const kinds = new Set(week.map(s => s.kind))
  const done = summary.weekDone.get(quest.id)
  if (kinds.has('head') && kinds.has('walk')) {
    // Upgrade a minimum clear (head scan only) once the walking scan is in too.
    if (done?.version === 'min') await db.completions.delete(done.id)
    if (done?.version !== 'full') await completeQuest(quest, 'full')
  } else if (kinds.has('head') && !done) await completeQuest(quest, 'min')
}

export async function deleteScan(id: string): Promise<void> {
  await db.scans.delete(id)
}

/** A unique id for a player-made exercise. */
export const customExerciseKey = () => `custom-${newId().slice(0, 8)}`

// ---- Party list ----

export async function addPerson(input: { name: string; circle: Circle; bondDays?: number; note?: string }): Promise<void> {
  const now = Date.now()
  await db.people.add({
    id: newId(),
    userId: LOCAL_USER,
    name: input.name.trim(),
    circle: input.circle,
    bondDays: Math.max(1, Math.round(input.bondDays ?? DEFAULT_BOND_DAYS)),
    note: input.note?.trim() ?? '',
    active: true,
    createdAt: now,
    updatedAt: now,
  })
}

export async function updatePerson(id: string, patch: Partial<Pick<Person, 'name' | 'circle' | 'bondDays' | 'note'>>): Promise<void> {
  await db.people.update(id, { ...patch, updatedAt: Date.now() })
}

/** Takes someone off the list. Their contact history (and the XP it earned) stays. */
export async function removePerson(id: string): Promise<void> {
  await db.people.update(id, { active: false, updatedAt: Date.now() })
}

/**
 * Logs contact with someone: earns CHA XP and clears the matching CHA quests
 * (any contact clears "Reach out to 1 person"; a hangout clears the weekly
 * hangout quest; a call with family clears "Call family").
 */
export async function logContact(personId: string, kind: ContactKind, note = ''): Promise<void> {
  const { summary, quests } = await snapshot()
  const person = await db.people.get(personId)
  if (!person) return
  const xp = CONTACT_XP[kind]
  await db.contacts.add({ id: newId(), userId: LOCAL_USER, personId, kind, note: note.trim(), day: summary.today, xp, createdAt: Date.now() })
  emit({ type: 'contact.logged', name: person.name, kind, xp })
  await announceProgress(summary)

  const clears = (templateId: string) => quests.find(q => q.active && q.templateId === templateId)
  const reach = clears('cha-reach')
  if (reach) await completeQuest(reach, 'full')
  const hangout = clears('side-cha-hangout')
  if (hangout && kind === 'hangout') await completeQuest(hangout, 'full')
  const family = clears('side-cha-family')
  if (family && kind === 'call' && person.circle === 'family') await completeQuest(family, 'full')
}

export async function deleteContact(id: string): Promise<void> {
  await db.contacts.delete(id)
}

// ---- Focus dungeons and bosses ----

export interface FocusResult {
  label: string
  stat: StatKey
  questId: string | null
  bossId: string | null
  plannedMin: number
  minutes: number
  cleared: boolean
  startedAt: number
  manual?: boolean
}

/**
 * Saves a finished focus session: XP per minute (plus a bonus for a full clear),
 * the linked quest (30+ min full, 10+ min minimum, only if not broken), and damage
 * to a linked boss.
 */
export async function saveFocusRun(r: FocusResult): Promise<void> {
  const { summary, player, quests } = await snapshot()
  const minutes = Math.max(0, Math.floor(r.minutes))
  if (minutes === 0 && !r.manual) return
  const xp = focusXp(minutes, r.cleared)
  const day = dayKey(new Date(r.startedAt), player.settings.resetHour)
  const runId = newId()
  await db.focusRuns.add({
    id: runId,
    userId: LOCAL_USER,
    label: r.label.trim() || 'Focus',
    stat: r.stat,
    questId: r.questId,
    bossId: r.bossId,
    plannedMin: r.plannedMin,
    minutes,
    cleared: r.cleared,
    manual: !!r.manual,
    day,
    xp,
    startedAt: r.startedAt,
    createdAt: Date.now(),
  })
  if (!r.manual) emit({ type: 'focus.ended', label: r.label, minutes, cleared: r.cleared, xp })
  if (r.cleared && !r.manual) await dropLoot('focus', runId)
  await announceProgress(summary)

  // A broken session still counts its minutes, but doesn't clear a quest.
  const quest = r.questId ? quests.find(q => q.id === r.questId) : undefined
  const version = r.cleared || r.manual ? focusQuestVersion(minutes) : null
  if (quest && version) await completeQuest(quest, version, { at: r.startedAt })
  if (r.bossId) await damageBoss(r.bossId)
}

/** Logs a 15-minute hit on a boss done without the timer (honour system). */
export async function hitBoss(bossId: string): Promise<void> {
  const boss = await db.bosses.get(bossId)
  if (!boss) return
  await saveFocusRun({ label: boss.name, stat: boss.stat, questId: null, bossId, plannedMin: MINUTES_PER_HIT, minutes: MINUTES_PER_HIT, cleared: true, startedAt: Date.now(), manual: true })
}

/** After damage: announce it, clear the dreaded-task side quest, and mark the boss defeated at 0 HP. */
async function damageBoss(bossId: string): Promise<void> {
  const { summary, quests } = await snapshot()
  const status = summary.bosses.find(b => b.boss.id === bossId)
  if (!status || status.boss.defeatedAt) return
  emit({ type: 'boss.hit', name: status.boss.name, damage: status.damage, hpLeft: status.hpLeft })
  const dread = quests.find(q => q.active && q.templateId === 'side-agi-dread')
  if (status.hpLeft === 0) {
    await db.bosses.update(bossId, { defeatedAt: Date.now(), updatedAt: Date.now() })
    emit({ type: 'boss.defeated', name: status.boss.name, xp: BOSS_XP })
    await dropLoot('boss', bossId)
    await (await import('./extras')).maybeEgg('boss', `egg-boss-${bossId}`)
    const done = dread && summary.weekDone.get(dread.id)
    if (dread && done?.version === 'min') await db.completions.delete(done.id)
    if (dread && done?.version !== 'full') await completeQuest(dread, 'full')
    await announceProgress(summary)
  } else if (dread && !summary.weekDone.has(dread.id)) {
    // "First 15 minutes of it" is the dreaded task's minimum version.
    await completeQuest(dread, 'min')
  }
}

export async function addBoss(input: { name: string; stat: StatKey; hours: number }): Promise<void> {
  const now = Date.now()
  await db.bosses.add({
    id: newId(),
    userId: LOCAL_USER,
    name: input.name.trim(),
    stat: input.stat,
    hp: Math.max(1, Math.round((input.hours * 60) / MINUTES_PER_HIT)),
    active: true,
    defeatedAt: null,
    createdAt: now,
    updatedAt: now,
  })
}

/** Removes a boss from the board. Its sessions and XP stay. */
export async function removeBoss(id: string): Promise<void> {
  await db.bosses.update(id, { active: false, updatedAt: Date.now() })
}

// ---- Reflection journal ----

/**
 * Saves today's journal entry (one per day; saving again updates it) and clears
 * the journal daily: all three prompts is the full quest, one line the minimum.
 */
export async function saveJournal(
  input: Pick<JournalEntry, 'wentWell' | 'drained' | 'adjust' | 'mood' | 'energy'> & Partial<Pick<JournalEntry, 'prompt' | 'promptAnswer' | 'tracked' | 'answers' | 'skipped'>>,
): Promise<void> {
  const { summary, quests } = await snapshot()
  const now = Date.now()
  const existing = await db.journal.where('userId').equals(LOCAL_USER).filter(e => e.day === summary.today).first()
  // Keep everything tracked from today's reflection, from earlier saves too.
  const tracked = [...(existing?.tracked ?? []), ...(input.tracked ?? []).filter(t => !existing?.tracked?.some(x => x.kind === t.kind && x.title === t.title))]
  const entry = {
    ...input,
    wentWell: input.wentWell.trim(),
    drained: input.drained.trim(),
    adjust: input.adjust.trim(),
    promptAnswer: input.promptAnswer?.trim() ?? existing?.promptAnswer ?? '',
    tracked,
    answers: (input.answers ?? existing?.answers ?? []).map(a => ({ ...a, answer: a.answer.trim() })),
    skipped: [...new Set([...(existing?.skipped ?? []), ...(input.skipped ?? [])])],
    updatedAt: now,
  }
  if (existing) await db.journal.update(existing.id, entry)
  else await db.journal.add({ id: newId(), userId: LOCAL_USER, day: summary.today, createdAt: now, ...entry })
  await syncReflectionGoal(addDays(summary.today, 1), entry.adjust, summary.today)

  const quest = quests.find(q => q.active && q.kind === 'daily' && q.templateId === 'int-journal')
  const version = journalVersion(entry)
  if (!quest || !version) return
  const done = summary.todayDone.get(quest.id)
  if (done?.version === 'min' && version === 'full') await db.completions.delete(done.id)
  if (!done || (done.version === 'min' && version === 'full')) await completeQuest(quest, version)
}

// ---- Surprise challenges ----

/** The seed that makes each day's surprise the same on every device. */
export const surpriseSeed = (player: Player) => `${player.id}:${player.createdAt}`

/** Marks today's surprise as done (honour system) while it's open: +30 XP. */
export async function clearSurprise(): Promise<void> {
  const { summary, player } = await snapshot()
  const s = dailySurprise(summary.today, surpriseSeed(player), player.stats, player.settings.wakeTime, player.settings.bedTime)
  if (!s) return
  const already = await db.surprises.where('userId').equals(LOCAL_USER).filter(x => x.day === summary.today).count()
  if (already > 0 || surpriseState(s, false, Date.now()) !== 'open') return
  await db.surprises.add({ id: newId(), userId: LOCAL_USER, day: summary.today, challengeId: s.challenge.id, xp: SURPRISE_XP, createdAt: Date.now() })
  emit({ type: 'surprise.cleared', text: s.challenge.text, xp: SURPRISE_XP })
  await dropLoot('surprise', `${summary.today}`)
  await announceProgress(summary)
}

// ---- Plans: raves, festivals, trips ----

/** Starts a plan from a template (or blank), optionally with an Expedition main quest. */
export async function createPlan(input: { templateId: string | null; name: string; date: string; withQuest: boolean }): Promise<string> {
  const now = Date.now()
  const t = PLAN_TEMPLATES.find(t => t.id === input.templateId)
  const kind = t?.kind ?? 'trip'
  const id = newId()
  let questId: string | null = null
  if (input.withQuest) {
    questId = newId()
    await db.quests.add({
      id: questId,
      userId: LOCAL_USER,
      kind: 'main',
      stat: 'WLT',
      title: `Expedition: ${input.name.trim()}`,
      description: `Save for and book ${input.name.trim()}. The saving stages clear themselves as the plan fills up.`,
      minVersion: '',
      active: true,
      templateId: null,
      stages: expeditionStages(kind),
      createdAt: now,
      updatedAt: now,
    })
  }
  await db.plans.add({
    id,
    userId: LOCAL_USER,
    name: input.name.trim(),
    kind,
    date: input.date,
    items: (t?.items ?? []).map(i => ({ ...i, id: newId(), purchaseId: null })),
    questId,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  })
  return id
}

export async function updatePlan(id: string, patch: Partial<Pick<Plan, 'name' | 'date' | 'items' | 'status'>>): Promise<void> {
  await db.plans.update(id, { ...patch, updatedAt: Date.now() })
  await advancePlanQuest(id)
}

/** Moves money from the free Vault into a plan (negative returns it to the Vault). */
export async function fundPlan(planId: string, amount: number): Promise<string | null> {
  const { summary } = await snapshot()
  const plan = await db.plans.get(planId)
  const status = summary.plans.find(p => p.plan.id === planId)
  if (!plan || !status) return 'Plan not found'
  amount = Math.round(amount * 100) / 100
  if (amount > 0 && amount > summary.wallet.vault) return `The Vault only has $${summary.wallet.vault.toFixed(2)} free`
  if (amount < 0 && -amount > status.fund) return `The plan only has $${status.fund.toFixed(2)} unspent`
  if (amount === 0) return null
  await db.planFunds.add({ id: newId(), userId: LOCAL_USER, planId, amount, day: summary.today, createdAt: Date.now() })
  if (amount > 0) emit({ type: 'plan.funded', name: plan.name, amount })
  await advancePlanQuest(planId)
  return null
}

/** Books one part of a plan, paid from the plan's fund. The money is the gate: no level needed. */
export async function bookPlanItem(planId: string, itemId: string): Promise<string | null> {
  const { summary, player } = await snapshot()
  const locked = shopLock(summary.incentives, player.incentives, featureOn(player, 'penaltyQuest'))
  if (locked) return locked
  const plan = await db.plans.get(planId)
  const status = summary.plans.find(p => p.plan.id === planId)
  const item = plan?.items.find(i => i.id === itemId)
  if (!plan || !status || !item || item.purchaseId) return 'Already booked'
  const block = bookingBlock(item.cost, status.fund, summary.savings.met)
  if (block) return block
  const purchaseId = newId()
  const bigNight = plan.kind !== 'trip' && item.kind === 'ticket'
  await db.transaction('rw', db.purchases, db.planFunds, db.plans, async () => {
    await db.purchases.add({
      id: purchaseId,
      userId: LOCAL_USER,
      rewardId: `plan:${planId}`,
      title: `${plan.name}: ${item.label}`,
      price: item.cost,
      rank: rewardRank(item.cost),
      special: bigNight ? 'bigNight' : 'none',
      day: summary.today,
      ...(bigNight && plan.date ? { forDay: plan.date } : {}),
      fromWallet: 0,
      fromVault: item.cost,
      xp: 0,
      stat: null,
      planId,
      createdAt: Date.now(),
    })
    await db.planFunds.add({ id: newId(), userId: LOCAL_USER, planId, amount: -item.cost, day: summary.today, createdAt: Date.now() })
    await db.plans.update(planId, { items: plan.items.map(i => (i.id === itemId ? { ...i, purchaseId } : i)), updatedAt: Date.now() })
  })
  emit({ type: 'plan.booked', name: plan.name, label: item.label, cost: item.cost })
  await advancePlanQuest(planId)
  return null
}

/** Un-books a part (e.g. a cancelled booking): the money goes back into the plan's fund. */
export async function unbookPlanItem(planId: string, itemId: string): Promise<void> {
  const { summary } = await snapshot()
  const plan = await db.plans.get(planId)
  const item = plan?.items.find(i => i.id === itemId)
  if (!plan || !item?.purchaseId) return
  await db.transaction('rw', db.purchases, db.planFunds, db.plans, async () => {
    await db.purchases.delete(item.purchaseId!)
    await db.planFunds.add({ id: newId(), userId: LOCAL_USER, planId, amount: item.cost, day: summary.today, createdAt: Date.now() })
    await db.plans.update(planId, { items: plan.items.map(i => (i.id === itemId ? { ...i, purchaseId: null } : i)), updatedAt: Date.now() })
  })
}

/** Ends a plan. Cancelling returns its unspent fund to the Vault; bookings stay as purchases. */
export async function closePlan(planId: string, status: 'done' | 'cancelled'): Promise<void> {
  const { summary } = await snapshot()
  const fund = summary.plans.find(p => p.plan.id === planId)?.fund ?? 0
  if (fund > 0) await db.planFunds.add({ id: newId(), userId: LOCAL_USER, planId, amount: -fund, day: summary.today, createdAt: Date.now() })
  await db.plans.update(planId, { status, updatedAt: Date.now() })
}

/** Clears the plan's Expedition "save" stages the fund has reached, in order. */
async function advancePlanQuest(planId: string): Promise<void> {
  for (let guard = 0; guard < 6; guard++) {
    const { summary, quests } = await snapshot()
    const plan = summary.plans.find(p => p.plan.id === planId)
    const quest = plan?.plan.questId ? quests.find(q => q.id === plan.plan.questId && q.active) : undefined
    const current = quest ? summary.mainProgress.get(quest.id)?.current : null
    if (!plan || !quest || !current || !savedStageReached(current, plan.progress)) return
    await completeQuest(quest)
  }
}

// ---- Titles and themes ----

export async function setTitle(title: string | null): Promise<void> {
  await db.players.update(LOCAL_USER, { title, updatedAt: Date.now() })
}

export async function setTheme(theme: string): Promise<void> {
  await db.players.update(LOCAL_USER, { theme, updatedAt: Date.now() })
}

// ---- Feature switches ----

export async function setFeature(key: FeatureKey, on: boolean): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return
  // Switching penalties back on starts a fresh count from today.
  const restart = key === 'penalties' && on ? { penaltiesSince: dayKey(new Date(), player.settings.resetHour) } : {}
  await db.players.update(LOCAL_USER, { features: { ...player.features, [key]: on }, ...restart, updatedAt: Date.now() })
  if (key === 'memories') await (await import('./memories')).ensureMemoryQuest()
}

// ---- Save file: a full copy of the game, used for backups and cloud sync ----

const SAVE_FORMAT = 'livinghud-save'
const tables = () => [db.players, db.quests, db.completions, db.rewards, db.purchases, db.savings, db.sets, db.scans, db.people, db.contacts, db.focusRuns, db.bosses, db.journal, db.surprises, db.plans, db.planFunds, db.memories, db.places, db.goals, db.loot, db.customCards, db.transactions, db.bills, db.penaltyClears, db.bonuses]
/** The record lists a save file holds, in order. */
export const SAVE_TABLES = ['players', 'quests', 'completions', 'rewards', 'purchases', 'savings', 'sets', 'scans', 'people', 'contacts', 'focusRuns', 'bosses', 'journal', 'surprises', 'plans', 'planFunds', 'memories', 'places', 'goals', 'loot', 'customCards', 'transactions', 'bills', 'penaltyClears', 'bonuses'] as const

/** Every record, in a stable order, so two copies of the same game serialize identically. */
export async function saveData() {
  const [players, quests, completions, rewards, purchases, savings, sets, scans, people, contacts, focusRuns, bosses, journal, surprises, plans, planFunds, memories, places, goals, loot, customCards, transactions, bills, penaltyClears, bonuses] = await Promise.all(
    tables().map(t => t.toArray()),
  )
  return {
    format: SAVE_FORMAT,
    version: 16,
    players, quests, completions, rewards, purchases, savings, sets, scans, people, contacts, focusRuns, bosses, journal, surprises, plans, planFunds, memories, places, goals, loot, customCards, transactions, bills, penaltyClears, bonuses,
  }
}

export async function exportSave(): Promise<string> {
  return JSON.stringify({ ...(await saveData()), exportedAt: Date.now() }, null, 2)
}

/** Loads a save file. Phase 1 (version 1) saves load too; they just have no rewards yet. */
export async function importSave(json: string): Promise<void> {
  const data = JSON.parse(json)
  if (data?.format !== SAVE_FORMAT || !Array.isArray(data.players)) {
    throw new Error('This is not a LivingHUD save file.')
  }
  await db.transaction('rw', tables(), async () => {
    await Promise.all(tables().map(t => t.clear()))
    await db.players.bulkPut(data.players)
    await db.quests.bulkPut(data.quests ?? [])
    await db.completions.bulkPut(data.completions ?? [])
    await db.rewards.bulkPut(data.rewards ?? [])
    await db.purchases.bulkPut(data.purchases ?? [])
    await db.savings.bulkPut(data.savings ?? [])
    await db.sets.bulkPut(data.sets ?? [])
    await db.scans.bulkPut(data.scans ?? [])
    await db.people.bulkPut(data.people ?? [])
    await db.contacts.bulkPut(data.contacts ?? [])
    await db.focusRuns.bulkPut(data.focusRuns ?? [])
    await db.bosses.bulkPut(data.bosses ?? [])
    await db.journal.bulkPut(data.journal ?? [])
    await db.surprises.bulkPut(data.surprises ?? [])
    await db.plans.bulkPut(data.plans ?? [])
    await db.planFunds.bulkPut(data.planFunds ?? [])
    await db.memories.bulkPut(data.memories ?? [])
    await db.places.bulkPut(data.places ?? [])
    await db.goals.bulkPut(data.goals ?? [])
    await db.loot.bulkPut(data.loot ?? [])
    await db.customCards.bulkPut(data.customCards ?? [])
    await db.transactions.bulkPut(data.transactions ?? [])
    await db.bills.bulkPut(data.bills ?? [])
    await db.penaltyClears.bulkPut(data.penaltyClears ?? [])
    await db.bonuses.bulkPut(data.bonuses ?? [])
  })
  // An older save (or another device not yet updated) may still have the combined daily.
  await splitVitTrio()
}

export async function resetEverything(): Promise<void> {
  await db.transaction('rw', [...tables(), db.photoCache], async () => {
    await Promise.all([...tables(), db.photoCache].map(t => t.clear()))
  })
}

/** Stars or un-stars a Shop reward idea to work toward. */
export async function toggleFavoriteReward(id: string): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return
  const list = player.favoriteRewards ?? []
  const next = list.includes(id) ? list.filter(x => x !== id) : [...list, id]
  await db.players.update(LOCAL_USER, { favoriteRewards: next, updatedAt: Date.now() })
}

// ---- Tomorrow's top 3 ----

/**
 * Saves the goals for a day (usually tomorrow). Goals that keep their wording
 * keep their ticks. Writing them clears today's "Plan tomorrow's top 3":
 * three goals is the full quest, one or two the minimum.
 */
export async function saveGoals(day: string, texts: string[]): Promise<void> {
  const { summary, quests } = await snapshot()
  const clean = texts.map(t => t.trim().slice(0, 140)).filter(Boolean).slice(0, GOALS_PER_DAY)
  const now = Date.now()
  const existing = await db.goals.where('day').equals(day).filter(g => g.userId === LOCAL_USER).first()
  const planned = clean.map(text => {
    const before = existing?.items.find(i => i.text === text && !i.source)
    return { text, done: before?.done ?? false, doneAt: before?.doneAt ?? null }
  })
  // The reflection's "adjust tomorrow" goal rides along on top of the top 3.
  const items = [...planned, ...(existing?.items.filter(i => i.source === 'reflection') ?? [])]
  if (existing) await db.goals.update(existing.id, { items, updatedAt: now })
  else await db.goals.add({ id: newId(), userId: LOCAL_USER, day, plannedOn: summary.today, items, createdAt: now, updatedAt: now })

  const quest = quests.find(q => q.active && q.kind === 'daily' && q.templateId === 'agi-plan')
  const version = planVersion(clean)
  if (!quest || !version) return
  const done = summary.todayDone.get(quest.id)
  if (done?.version === 'min' && version === 'full') await db.completions.delete(done.id)
  if (!done || (done.version === 'min' && version === 'full')) await completeQuest(quest, version)
}

/** Ticks a goal done (or not done). */
export async function toggleGoal(id: string, index: number): Promise<void> {
  const g = await db.goals.get(id)
  if (!g || !g.items[index]) return
  const items = g.items.map((item, i) => (i === index ? { ...item, done: !item.done, doneAt: item.done ? null : Date.now() } : item))
  await db.goals.update(id, { items, updatedAt: Date.now() })
  const ticked = items[index]
  if (ticked.done) emit({ type: 'goal.done', text: ticked.text, allDone: items.every(i => i.done) })
  if (ticked.done && items.length >= GOALS_PER_DAY && items.every(i => i.done)) await dropLoot('goals', g.id)
}

/** Adds one goal to a day's top 3 (if there's room), without touching the planning quest. */
export async function addGoal(day: string, text: string): Promise<boolean> {
  const clean = text.trim().slice(0, 140)
  if (!clean) return false
  const now = Date.now()
  const existing = await db.goals.where('day').equals(day).filter(g => g.userId === LOCAL_USER).first()
  if (existing) {
    if (existing.items.length >= GOALS_PER_DAY) return false
    await db.goals.update(existing.id, { items: [...existing.items, { text: clean, done: false, doneAt: null }], updatedAt: now })
    return true
  }
  const { summary } = await snapshot()
  await db.goals.add({ id: newId(), userId: LOCAL_USER, day, plannedOn: summary.today, items: [{ text: clean, done: false, doneAt: null }], createdAt: now, updatedAt: now })
  return true
}

/**
 * "Track something new" from a reflection: a daily, a weekly side quest or one
 * of tomorrow's top 3. Returns a reason if it couldn't be added.
 */
export async function trackFromReflection(item: { kind: 'daily' | 'side' | 'goal'; title: string; stat: StatKey; minVersion: string }): Promise<string | null> {
  const title = item.title.trim()
  if (!title) return 'Write what you want to track.'
  const { summary } = await snapshot()
  if (item.kind === 'daily') await addDailyQuest({ stat: item.stat, title, minVersion: item.minVersion, description: 'Added from a reflection.' })
  if (item.kind === 'side') await addSideQuest({ stat: item.stat, title, minVersion: item.minVersion, description: 'Added from a reflection.' })
  if (item.kind === 'goal' && !(await addGoal(addDays(summary.today, 1), title))) return "Tomorrow's top 3 is already full."
  const entry = await db.journal.where('userId').equals(LOCAL_USER).filter(e => e.day === summary.today).first()
  const record = { kind: item.kind, title, stat: item.kind === 'goal' ? null : item.stat }
  if (entry) await db.journal.update(entry.id, { tracked: [...(entry.tracked ?? []), record], updatedAt: Date.now() })
  emit({ type: 'tracking.added', kind: item.kind, title })
  return null
}

// ---- Loot drops ----

/**
 * Rolls a loot drop for something just done (see src/engine/loot.ts). The roll
 * is stable per source record, and each record drops at most once.
 */
/** Puts a card you already own straight into your binder (a Pack Forge card) and reveals it. */
export async function grantCard(cardId: string, source: string, sourceId: string, opts: { quiet?: boolean; foilKey?: string } = {}): Promise<{ copies: number; starUp: boolean; foil: boolean } | null> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return null
  setCustomCards((await db.customCards.where('userId').equals(LOCAL_USER).toArray()).map(customCard))
  const mine = await db.loot.where('userId').equals(LOCAL_USER).filter(d => d.cardId === cardId).toArray()
  const before = mine.reduce((n, d) => n + (d.foil ? 2 : 1), 0)
  // About 1 in 15 drops comes out holographic and counts as two copies.
  const foil = featureOn(player, 'extras') && foilFor(surpriseSeed(player), opts.foilKey ?? sourceId)
  await db.loot.add({ id: newId(), userId: LOCAL_USER, cardId, source, sourceId, day: dayKey(new Date(), player.settings.resetHour), ...(foil ? { foil: true } : {}), createdAt: Date.now() })
  const after = before + (foil ? 2 : 1)
  const starUp = stars(after) > stars(before) && before > 0
  if (!opts.quiet) emit({ type: 'loot.card', cardId, copies: after, starUp, foil })
  return { copies: after, starUp, foil }
}

export async function dropLoot(source: DropSource, sourceId: string, opts: { minRarity?: Rarity; secrets?: Set<string>; girls?: number } = {}): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player || !featureOn(player, 'cards')) return
  if (await db.loot.where('sourceId').equals(sourceId).count()) return
  const rarity = rollRarity(source, sourceId, surpriseSeed(player), { minRarity: opts.minRarity })
  if (!rarity) return
  const secrets = opts.secrets ?? (await snapshot()).summary.incentives?.secrets ?? new Set<string>()
  // A card pack is put together in the background and opens when it's ready:
  // 5 funny cards plus 1 girl card (2 for big quests or a lucky roll).
  const snap = (await snapshot()).summary
  const packPerk = armyPackLuck(beastsOf(snap))
  const girls = opts.girls ?? packGirls(source, sourceId, surpriseSeed(player), snap.progression.effects.doubleGirl + packPerk)
  const { forgePackDrop } = await import('./forge')
  void forgePackDrop(packRarities(rarity, girls), source, sourceId, secrets)
}

/** Undoing a quest takes back the card it dropped. */
async function removeLootFrom(sourceId: string): Promise<void> {
  const forge = await import('./forge')
  forge.cancelDrops([sourceId])
  await db.loot.where('sourceId').equals(sourceId).delete()
  await db.bonuses.where('sourceId').equals(sourceId).delete()
  await forge.pruneOrphanForged()
}

/** Makes a loot card from your own image. It joins the drop pool straight away. */
export async function addCustomCard(input: { name: string; rarity: CustomCard['rarity']; text: string; photoId: string; forge?: string }): Promise<string> {
  const now = Date.now()
  const id = newId()
  await db.customCards.add({ id, userId: LOCAL_USER, name: input.name.trim().slice(0, 40) || 'My card', rarity: input.rarity, text: input.text.trim().slice(0, 140), photoId: input.photoId, ...(input.forge ? { forge: input.forge } : {}), createdAt: now, updatedAt: now })
  return id
}

/** Deletes one of your cards, its image and any copies you'd collected. */
export async function deleteCustomCard(id: string): Promise<void> {
  const c = await db.customCards.get(id)
  if (!c) return
  await db.customCards.delete(id)
  await db.loot.where('userId').equals(LOCAL_USER).filter(d => d.cardId === `custom-${id}`).delete()
  const { deletePhotos } = await import('./photos')
  await deletePhotos([c.photoId])
}

/**
 * Puts the reflection's "adjust tomorrow" answer into tomorrow's goals as an
 * extra item to cross off (on top of the top 3). Editing the answer updates it;
 * clearing it removes it, unless it's already been ticked off.
 */
async function syncReflectionGoal(day: string, adjust: string, plannedOn: string): Promise<void> {
  const text = adjust.trim().slice(0, 140)
  const now = Date.now()
  const existing = await db.goals.where('day').equals(day).filter(g => g.userId === LOCAL_USER).first()
  const current = existing?.items.find(i => i.source === 'reflection')
  if (current?.done) return
  if (!text) {
    if (existing && current) await db.goals.update(existing.id, { items: existing.items.filter(i => i !== current), updatedAt: now })
    return
  }
  const item = { text, done: false, doneAt: null, source: 'reflection' as const }
  if (!existing) {
    await db.goals.add({ id: newId(), userId: LOCAL_USER, day, plannedOn, items: [item], createdAt: now, updatedAt: now })
    return
  }
  const items = current ? existing.items.map(i => (i === current ? item : i)) : [...existing.items, item]
  await db.goals.update(existing.id, { items, updatedAt: now })
}

// ---- Incentives: combo, perfect-day chest, card packs, shields, Penalty Quests ----

/** Starts the incentive rules from today for a player who doesn't have them yet. */
export async function ensureIncentives(): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player || player.incentives) return
  await db.players.update(LOCAL_USER, { incentives: defaultIncentives(dayKey(new Date(), player.settings.resetHour)) })
}

/** The old "Sleep, water, vitamins" daily, split into two since Nov 2026. */
export const OLD_VIT_TRIO = 'vit-trio'
const SLEEP_QUEST_ID = 'quest-vit-sleep'

/**
 * Splits an older "Sleep, water, vitamins" daily into "Water + vitamins" (the
 * same quest, so its history and streak stay) plus a new "Sleep 7.5 hours"
 * daily. Runs once on startup; the fixed id keeps two devices from adding two.
 */
export async function splitVitTrio(): Promise<void> {
  const quests = await db.quests.where('userId').equals(LOCAL_USER).toArray()
  const old = quests.find(q => q.kind === 'daily' && q.templateId === OLD_VIT_TRIO)
  if (!old) return
  const water = DAILY_TEMPLATES.find(t => t.id === 'vit-water')!
  const sleep = DAILY_TEMPLATES.find(t => t.id === 'vit-sleep')!
  const now = Date.now()
  await db.transaction('rw', db.quests, async () => {
    await db.quests.update(old.id, { templateId: water.id, title: water.title, description: water.description, minVersion: water.minVersion, updatedAt: now })
    const hasSleep = quests.some(q => q.kind === 'daily' && q.templateId === sleep.id) || (await db.quests.get(SLEEP_QUEST_ID))
    if (!hasSleep) {
      await db.quests.put({
        id: SLEEP_QUEST_ID,
        userId: LOCAL_USER,
        kind: 'daily',
        stat: old.stat,
        title: sleep.title,
        description: sleep.description,
        minVersion: sleep.minVersion,
        active: old.active,
        templateId: sleep.id,
        createdAt: now,
        updatedAt: now,
      })
    }
  })
}

export async function saveIncentiveSettings(patch: Partial<Omit<IncentiveSettings, 'since'>>): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return
  const current = player.incentives ?? defaultIncentives(dayKey(new Date(), player.settings.resetHour))
  const next = { ...current, ...patch }
  next.threshold = Math.max(1, Math.min(5, Math.round(next.threshold)))
  next.minRate = Math.max(0.5, Math.min(1, Math.round((next.minRate ?? 0.75) * 20) / 20))
  next.menu = next.menu.map(m => m.trim().slice(0, 80)).filter(Boolean).slice(0, 20)
  await db.players.update(LOCAL_USER, { incentives: next, updatedAt: Date.now() })
}

/** After a daily clears: the perfect-day chest, and a card pack when the combo reaches a milestone. */
async function rewardPerfectDay(before: Summary, day: string): Promise<void> {
  const { summary, player } = await snapshot()
  if (!featureOn(player, 'incentives') || !summary.incentives || day !== summary.today) return
  if (before.incentives?.perfectToday || !summary.incentives.perfectToday) return
  const secrets = summary.incentives.secrets
  emit({ type: 'perfect.day', combo: summary.incentives.combo, multiplier: summary.incentives.multiplier })
  await dropLoot('perfect', `perfect-${day}`, { minRarity: 'rare', secrets })
  await (await import('./extras')).perfectDayExtras(day)
  const milestone = packMilestone(before.incentives?.combo ?? 0, summary.incentives.combo)
  if (milestone) {
    emit({ type: 'combo.pack', combo: milestone })
    await dropLoot('pack', `pack-${day}-${milestone}`, { minRarity: 'epic', secrets, girls: PACK_SIZE })
  }
}

/** Marks today's (or an older) open Penalty Quest as done (honour system). */
export async function clearPenaltyQuest(day: string, task: string): Promise<void> {
  if (await db.penaltyClears.where('day').equals(day).filter(c => c.userId === LOCAL_USER).count()) return
  await db.penaltyClears.add({ id: newId(), userId: LOCAL_USER, day, kind: 'done', task, createdAt: Date.now() })
  emit({ type: 'penalty.cleared', task, shield: false })
}

/** Spends a Shield to cancel an open Penalty Quest. */
export async function spendShield(day: string, task: string): Promise<boolean> {
  const { summary } = await snapshot()
  if (!summary.incentives || summary.incentives.shields < 1) return false
  if (await db.penaltyClears.where('day').equals(day).filter(c => c.userId === LOCAL_USER).count()) return false
  await db.penaltyClears.add({ id: newId(), userId: LOCAL_USER, day, kind: 'shield', task, createdAt: Date.now() })
  emit({ type: 'penalty.cleared', task, shield: true })
  return true
}

// ---- Skill tree, Rest Rune and pet abilities (src/engine/progression.ts) ----

/** Learns a skill if you have the level, the points and the one before it. Returns why not. */
export async function learnSkill(id: string): Promise<string | null> {
  const { summary, player } = await snapshot()
  const check = canLearn(id, player.skills, summary.level.level)
  if (!check.ok) return check.reason
  await db.players.update(LOCAL_USER, { skills: [...(player.skills ?? []), id], updatedAt: Date.now() })
  emit({ type: 'extra', title: `Skill learned: ${skillById(id)?.name}`, text: skillById(id)?.text ?? '' })
  return null
}

/** Gives back every skill point so you can choose again. */
export async function resetSkills(): Promise<void> {
  await db.players.update(LOCAL_USER, { skills: [], updatedAt: Date.now() })
}

/** Rest Rune: one free Lazy-day coupon per calendar month. */
export async function claimRestRune(): Promise<string | null> {
  const { summary } = await snapshot()
  if (!summary.progression.effects.restRune) return 'Learn Rest Rune first'
  const sourceId = `rune-${summary.today.slice(0, 7)}`
  if (await db.bonuses.where('sourceId').equals(sourceId).count()) return 'Already claimed this month'
  await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'coupon', day: summary.today, sourceId, value: 'lazy-day', createdAt: Date.now() })
  emit({ type: 'extra', title: 'Rest Rune', text: 'A Lazy-day coupon is in your pouch. Use it on a day you need off.' })
  return null
}

/** The active pet's once-a-day ability. Returns why not, or null. */
export async function triggerPetAbility(): Promise<string | null> {
  const { summary } = await snapshot()
  const pet = summary.extras.pets?.active
  if (!pet || !pet.ability) return 'Your pet learns an ability at level 3'
  if (pet.condition === 'dead') return 'Ghosts can’t use abilities'
  if (summary.progression.abilityUsedToday) return 'Already used today'
  const like = { id: pet.def.id, rarity: pet.def.rarity, level: pet.level, evolved: pet.evolved }
  const xp = abilityXp(pet.ability, like)
  const sourceId = `ability-${summary.today}`
  await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'ability', day: summary.today, sourceId, value: `${pet.ability}:${xp}`, createdAt: Date.now() })
  const info = ABILITY_INFO[pet.ability]
  if (pet.ability === 'fetch') {
    emit({ type: 'extra', title: `${pet.name} used ${info.name}`, text: 'It ran off and came back with something in its mouth…' })
    const { forgePackDrop } = await import('./forge')
    void forgePackDrop([], 'fetch', sourceId, new Set(), pet.evolved ? 2 : 1)
  } else if (pet.ability === 'foresight') {
    const gate = summary.extras.gate
    const when = gate ? new Date(gate.opensAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null
    emit({ type: 'extra', title: `${pet.name} used ${info.name}`, text: `${when ? `Today’s Red Gate opens at ${when}.` : 'No Red Gate opens today.'} +${xp} XP.` })
  } else {
    emit({ type: 'extra', title: `${pet.name} used ${info.name}`, text: `+${xp} XP!` })
  }
  await announceProgress(summary)
  return null
}

// ---- Daily motivation (src/engine/motivation.ts) ----

/** Stars or unstars a daily as one of your Core 3. Returns why not. */
export async function setCoreDaily(questId: string, on: boolean): Promise<string | null> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return null
  const core = (player.dailyPlan?.core ?? []).filter(id => id !== questId)
  if (on) {
    if (core.length >= CORE_MAX) return `You already have ${CORE_MAX} core dailies. Unstar one first.`
    core.push(questId)
  }
  await db.players.update(LOCAL_USER, { dailyPlan: { ...(player.dailyPlan ?? {}), core }, updatedAt: Date.now() })
  return null
}

/** Puts a daily in the morning run, the evening run, or neither. */
export async function setDailyBlock(questId: string, block: DailyBlock | null): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player) return
  const blocks = { ...(player.dailyPlan?.blocks ?? {}) }
  if (block) blocks[questId] = block
  else delete blocks[questId]
  await db.players.update(LOCAL_USER, { dailyPlan: { ...(player.dailyPlan ?? {}), blocks }, updatedAt: Date.now() })
}

/** Bad-day mode for today: minimum versions are the plan, and that's fine. Tap again to turn it off. */
export async function toggleBadDay(): Promise<void> {
  const { summary } = await snapshot()
  const existing = await db.bonuses.where('sourceId').equals(`badday-${summary.today}`).toArray()
  if (existing.length) await db.bonuses.bulkDelete(existing.map(b => b.id))
  else {
    await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'badday', day: summary.today, sourceId: `badday-${summary.today}`, value: '', createdAt: Date.now() })
    emit({ type: 'extra', title: 'Bad-day mode', text: 'Minimum versions today. They still count, your streaks are safe. Be kind to yourself.' })
  }
}

/** Opens the weekly chest: XP and dollars per point, plus a card pack when it's full enough. */
export async function openChest(): Promise<string | null> {
  const { summary, player } = await snapshot()
  const week = summary.motivation.chest.openable
  if (!week) return 'No chest to open yet: it opens on Sunday'
  const points = summary.motivation.chest.openablePoints
  const sourceId = `chest-${week}`
  if (await db.bonuses.where('sourceId').equals(sourceId).count()) return 'Already opened'
  await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'chest', day: summary.today, sourceId, value: String(points), createdAt: Date.now() })
  const pay = scalePay(points * CHEST_PAY_PER_POINT, player.settings.monthlyBudget)
  emit({ type: 'extra', title: points ? `Weekly chest: ${points} good day${points === 1 ? '' : 's'}` : 'Weekly chest: empty', text: points ? `+${points * CHEST_XP_PER_POINT} XP and +$${pay.toFixed(2)}${points >= CHEST_PACK_POINTS ? ', plus a card pack!' : '.'}` : 'Fill it next week: every good day adds to it.' })
  if (points >= CHEST_PACK_POINTS) await dropLoot('chest', sourceId, { minRarity: points >= 7 ? 'epic' : 'rare' })
  await announceProgress(summary)
  return null
}

/** Your shadow beasts (every pet you own, not human companions), for army-wide perks. */
export function beastsOf(summary: Summary): BeastLike[] {
  const pets = summary.extras.pets
  if (!pets) return []
  return pets.owned.filter(p => !p.def.human).map(p => ({ id: p.def.id, rarity: p.def.rarity, level: p.level, evolved: p.evolved, active: p.def.id === pets.active.def.id, dead: p.condition === 'dead' }))
}

/** One-time declutter (owner, Dec 2026: "the app is getting clunky"): hides what they said they don't use. Nothing is deleted. */
const DECLUTTER = 'declutter-2026-12'
export async function applyDeclutter(): Promise<void> {
  const player = await db.players.get(LOCAL_USER)
  if (!player || player.dismissedNotices?.includes(DECLUTTER)) return
  if (player.createdAt > new Date(2026, 11, 3).getTime()) return
  const off: FeatureKey[] = ['focus', 'bosses', 'party', 'plans', 'penalties']
  await db.players.update(LOCAL_USER, {
    features: { ...(player.features ?? {}), ...Object.fromEntries(off.map(k => [k, false])) },
    dismissedNotices: [...(player.dismissedNotices ?? []), DECLUTTER],
    updatedAt: Date.now(),
  })
}

/** Presses an active skill from the skill tree. Returns why not, or null. */
export async function castSkill(id: string): Promise<string | null> {
  const { summary, quests } = await snapshot()
  const skill = findSkill(id)
  if (!skill?.active) return 'Not an active skill'
  if (!summary.progression.skills.has(id)) return 'Learn it first'
  const readyOn = summary.progression.cooldowns[id]
  if (readyOn) return `Ready again on ${readyOn}`
  const today = summary.today
  if (id === 'reroll') {
    const golden = summary.extras.golden
    if (golden && summary.todayDone.has(golden)) return 'Today’s Golden Quest is already cleared'
  }
  if (id === 'summon-gate' && summary.extras.gate) return summary.extras.gate.cleared ? 'You already closed a gate today' : 'A Red Gate already opens today'
  await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'skilluse', day: today, sourceId: `skill-${id}-${today}`, value: id, createdAt: Date.now() })
  const after = (await snapshot()).summary
  if (id === 'overdrive') emit({ type: 'extra', title: '⚡ Overdrive', text: 'Your next 3 quests today pay double XP. Go!' })
  if (id === 'reroll') {
    const q = quests.find(x => x.id === after.extras.golden)
    emit({ type: 'extra', title: '🎲 Fate Reroll', text: q ? `The Golden Quest moved to: ${q.title}.` : 'The Golden Quest moved.' })
  }
  if (id === 'treasure-hunt') {
    emit({ type: 'extra', title: '🗝 Treasure Hunt', text: 'You found a hidden card pack…' })
    await dropLoot('pack', `hunt-${today}`, { girls: 1, minRarity: 'rare' })
  }
  if (id === 'shadow-step') {
    await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'wildcard', day: today, sourceId: `step-${today}`, value: '', createdAt: Date.now() })
    emit({ type: 'extra', title: '👣 Shadow Step', text: 'A Wildcard is in your pouch: use it to save a missed daily’s streak.' })
  }
  if (id === 'summon-gate') emit({ type: 'extra', title: '🌀 Red Gate summoned', text: `It's open now for ${after.progression.effects.gateMinutes / 60} hours. Clear 3 dailies inside it for loot.` })
  if (id === 'arise') {
    const open = quests.filter(q => q.kind === 'daily' && q.active && !summary.todayDone.has(q.id) && q.templateId !== 'int-photo')
    emit({ type: 'extra', title: '👑 ARISE', text: open.length ? `Your shadows rise and clear ${open.length} dail${open.length === 1 ? 'y' : 'ies'} for you.` : 'Nothing left to clear today. Your shadows bow.' })
    for (const q of open) await completeQuest(q, 'min')
  }
  await announceProgress(summary)
  return null
}

/** Opens today's login chest (once a day): XP that grows with your streak, plus packs and eggs on milestone days. */
export async function claimLoginChest(): Promise<void> {
  const { summary } = await snapshot()
  if (summary.login.claimedToday) return
  const day = summary.today
  const sourceId = `login-${day}`
  if (await db.bonuses.where('sourceId').equals(sourceId).count()) return
  const r = summary.login.next
  await db.bonuses.add({ id: newId(), userId: LOCAL_USER, kind: 'login', day, sourceId, value: String(r.xp), createdAt: Date.now() })
  if (r.pack) await dropLoot('login', sourceId, { minRarity: r.pack, girls: r.pack === 'legendary' ? 2 : 1 })
  if (r.egg) await (await import('./extras')).maybeEgg('roll20', sourceId)
  await announceProgress(summary)
}
