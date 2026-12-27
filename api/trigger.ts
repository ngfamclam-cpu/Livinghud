// Auto-complete links. Automation apps (MacroDroid, Tasker), NFC tags or a
// bookmark open a quest's private link; the completion waits in an inbox until
// LivingHUD next opens, then counts for the moment the link was opened.
//
// GET  /api/trigger?t=TOKEN&q=QUEST_ID[&v=min]  queue a quest completion
// GET  /api/trigger?t=TOKEN&x=EXERCISE[&n=1]    queue logged exercise (e.g. a posture check-in)
// GET  /api/trigger?t=TOKEN&inbox=1             list waiting completions (the app)
// POST /api/trigger?t=TOKEN&ack=1  {ids: [...]} remove handled completions (the app)
// GET  /api/trigger?t=TOKEN&status=1            Penalty Zone status for a phone game lock: {locked, task}
// POST /api/trigger?t=TOKEN&setstatus=1 {locked, task, daily?}  the app updates it when a Penalty Quest opens or clears
//      daily = {on, clearedDay, offsetMin, resetHour}: the daily lock (games stay locked each game day until
//      the app reports a cleared daily for that day), worked out here so it holds while the app is closed
// GET  /api/trigger?t=TOKEN&nudge=1             a reminder for MacroDroid: {nudge: "Water + vitamins" | null, left}
// POST /api/trigger?t=TOKEN&setnudges=1 {items: [{title, at}]}  today's undone dailies and when you usually do them
//
// The inbox is one small file per player, updated with version checks so two
// writes at the same moment can't lose each other. Only a hash of the token is stored.

import { blobStore, jsonResponse, normalizeKey, sha256, storageError, type Store } from '../server/blob.js'

export interface InboxItem {
  id: string
  /** A quest to clear... */
  questId?: string
  version?: 'full' | 'min'
  /** ...or exercise to log. */
  exercise?: string
  amount?: number
  /** When the link was opened, in milliseconds. */
  at: number
}

const MAX_ITEMS = 200
const RETRIES = 5

interface DailyLock {
  on: boolean
  /** The latest game day the app reported a cleared daily (or a Recovery Day) for. */
  clearedDay: string
  /** The phone's Date.getTimezoneOffset() (minutes behind UTC). */
  offsetMin: number
  resetHour: number
}

/** The player's game day (YYYY-MM-DD) at a moment, in their time zone, with dailies resetting at resetHour. */
export function gameDayAt(now: number, offsetMin: number, resetHour: number): string {
  return new Date(now - offsetMin * 60_000 - resetHour * 3_600_000).toISOString().slice(0, 10)
}

export async function handle(request: Request, store: Store = blobStore, now = Date.now()): Promise<Response> {
  const url = new URL(request.url)
  const token = normalizeKey(url.searchParams.get('t') ?? '')
  if (!token) return jsonResponse({ error: 'bad-link', message: 'This link is incomplete. Copy it again from LivingHUD Settings.' }, 400)
  const path = `inbox/${await sha256(token)}.json`

  try {
    if (request.method === 'GET' && url.searchParams.has('inbox')) {
      const stored = await store.read(path)
      return jsonResponse({ items: stored ? parse(stored.body) : [] })
    }

    if (request.method === 'POST' && url.searchParams.has('ack')) {
      const { ids } = (await request.json().catch(() => ({}))) as { ids?: unknown }
      if (!Array.isArray(ids)) return jsonResponse({ error: 'bad-request' }, 400)
      const done = new Set(ids)
      const ok = await update(store, path, items => items.filter(i => !done.has(i.id)))
      return ok ? jsonResponse({ ok: true }) : jsonResponse({ error: 'busy' }, 503)
    }

    // Penalty Zone status for phone automations (MacroDroid game lock).
    const statusPath = `status/${await sha256(token)}.json`
    if (request.method === 'GET' && url.searchParams.has('status')) {
      const stored = await store.read(statusPath)
      let status: { locked: boolean; task: string; daily?: DailyLock } = { locked: false, task: '' }
      try {
        if (stored) status = { ...status, ...JSON.parse(stored.body) }
      } catch {
        // A damaged status file reads as unlocked.
      }
      if (status.locked) return jsonResponse({ locked: true, task: String(status.task ?? '').slice(0, 120) })
      if (status.daily?.on && status.daily.clearedDay !== gameDayAt(now, status.daily.offsetMin, status.daily.resetHour)) {
        return jsonResponse({ locked: true, task: 'Open LivingHUD and clear 1 daily to unlock' })
      }
      return jsonResponse({ locked: false, task: '' })
    }
    // Nudges at your usual time (src/engine/motivation.ts usualMinute): the app keeps the list fresh.
    const nudgePath = `nudge/${await sha256(token)}.json`
    if (request.method === 'GET' && url.searchParams.has('nudge')) {
      const stored = await store.read(nudgePath)
      let items: { title: string; at: number }[] = []
      try {
        if (stored) items = (JSON.parse(stored.body) as { items?: { title: string; at: number }[] }).items ?? []
      } catch {
        items = []
      }
      const due = items.filter(i => typeof i.at === 'number' && i.at <= now).sort((a, b) => a.at - b.at)
      return jsonResponse({ nudge: due[0] ? String(due[0].title).slice(0, 80) : null, left: items.length })
    }
    if (request.method === 'POST' && url.searchParams.has('setnudges')) {
      const body = (await request.json().catch(() => ({}))) as { items?: unknown }
      const items = (Array.isArray(body.items) ? body.items : [])
        .filter((i): i is { title: string; at: number } => !!i && typeof (i as { title?: unknown }).title === 'string' && typeof (i as { at?: unknown }).at === 'number')
        .slice(0, 30)
        .map(i => ({ title: i.title.slice(0, 80), at: i.at }))
      await store.write(nudgePath, JSON.stringify({ items, updated: now }))
      return jsonResponse({ ok: true })
    }
    if (request.method === 'POST' && url.searchParams.has('setstatus')) {
      const body = (await request.json().catch(() => ({}))) as { locked?: unknown; task?: unknown; daily?: Partial<DailyLock> }
      const d = body.daily
      const daily: DailyLock | undefined = d && typeof d === 'object'
        ? { on: d.on === true, clearedDay: typeof d.clearedDay === 'string' ? d.clearedDay.slice(0, 10) : '', offsetMin: Number.isFinite(Number(d.offsetMin)) ? Math.max(-900, Math.min(900, Number(d.offsetMin))) : 0, resetHour: Number.isFinite(Number(d.resetHour)) ? Math.max(0, Math.min(23, Number(d.resetHour))) : 4 }
        : undefined
      await store.write(statusPath, JSON.stringify({ locked: body.locked === true, task: typeof body.task === 'string' ? body.task.slice(0, 120) : '', ...(daily ? { daily } : {}), at: now }))
      return jsonResponse({ ok: true })
    }

    if (request.method === 'GET' || request.method === 'POST') {
      const id = /^[A-Za-z0-9-]{1,64}$/
      const questId = url.searchParams.get('q') ?? ''
      const exercise = url.searchParams.get('x') ?? ''
      const amount = Math.round(Number(url.searchParams.get('n') ?? 1))
      let item: InboxItem
      if (id.test(questId)) {
        item = { id: crypto.randomUUID(), questId, version: url.searchParams.get('v') === 'min' ? 'min' : 'full', at: now }
      } else if (id.test(exercise) && amount >= 1 && amount <= 10_000) {
        item = { id: crypto.randomUUID(), exercise, amount, at: now }
      } else {
        return jsonResponse({ error: 'bad-link', message: 'This link has no quest or exercise in it.' }, 400)
      }
      const ok = await update(store, path, items => [...items, item].slice(-MAX_ITEMS))
      return ok
        ? jsonResponse({ ok: true, message: 'Sent to LivingHUD. It shows the next time the app is open.' })
        : jsonResponse({ error: 'busy', message: 'Busy, try again.' }, 503)
    }

    return jsonResponse({ error: 'method' }, 405)
  } catch (e) {
    return storageError(e)
  }
}

/** Read, change, write back only if nobody else wrote in between; retry if they did. */
async function update(store: Store, path: string, change: (items: InboxItem[]) => InboxItem[]): Promise<boolean> {
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const stored = await store.read(path)
    const next = change(stored ? parse(stored.body) : [])
    if (await store.writeIf(path, JSON.stringify({ items: next }), stored?.etag ?? null)) return true
  }
  return false
}

function parse(body: string): InboxItem[] {
  try {
    const items = JSON.parse(body)?.items
    return Array.isArray(items) ? items : []
  } catch {
    return []
  }
}

export const GET = (request: Request) => handle(request)
export const POST = (request: Request) => handle(request)
