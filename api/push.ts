// Reminder notifications with Web Push, no extra app needed.
//
// GET  /api/push?key=1                      -> { publicKey }  (VAPID keys are made once and kept in the Blob store)
// POST /api/push?subscribe=1   x-sync-key   { subscription, times, offsetMin, resetHour, clearedDay, streak }
// POST /api/push?unsubscribe=1 x-sync-key
// POST /api/push?status=1      x-sync-key   { clearedDay, streak }   the app reports when a daily gets cleared
// POST /api/push?test=1        x-sync-key   sends a test notification now
// POST /api/push?info=1      x-sync-key   status check: subscribed?, times, last server check, last send, last error
// GET  /api/push?cron=1                     sends the reminders that are due (Vercel Cron, every hour)
//
// Only sync codes with a cloud save can subscribe. The cron call is safe to repeat:
// each reminder is sent at most once per game day.

import webpush from 'web-push'
import { blobStore, jsonResponse, normalizeKey, sha256, storageError, type Store } from '../server/blob.js'
import { dueReminders, gameDayAt, reminderMessage, type ReminderSub } from '../server/reminders.js'

const KEYS_PATH = 'push/vapid.json'
const SUBS_PATH = 'push/subs.json'
const CRON_PATH = 'push/cron.json'
const errText = (e: unknown) => {
  const x = e as { statusCode?: number; body?: string; message?: string }
  return `${x.statusCode ?? ''} ${x.body || x.message || String(e)}`.trim().slice(0, 200)
}
const env = () => (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}

export type Sender = (sub: ReminderSub['subscription'], payload: string, keys: { publicKey: string; privateKey: string }) => Promise<{ gone: boolean }>

const webPushSender: Sender = async (sub, payload, keys) => {
  try {
    await webpush.sendNotification(sub as webpush.PushSubscription, payload, {
      vapidDetails: { subject: 'mailto:noreply@livinghud.app', publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 60 * 60,
    })
    return { gone: false }
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode
    if (code === 404 || code === 410) return { gone: true }
    throw e
  }
}

async function vapidKeys(store: Store): Promise<{ publicKey: string; privateKey: string }> {
  const stored = await store.read(KEYS_PATH)
  if (stored) return JSON.parse(stored.body)
  const keys = webpush.generateVAPIDKeys()
  // Two first calls at once: only one set of keys may win.
  if (await store.writeIf(KEYS_PATH, JSON.stringify(keys), null)) return keys
  return JSON.parse((await store.read(KEYS_PATH))!.body)
}

type Subs = Record<string, ReminderSub>

/** Read-modify-write the subscriptions file, retrying if someone else wrote first. */
async function updateSubs(store: Store, change: (subs: Subs) => Subs): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    const stored = await store.read(SUBS_PATH)
    let subs: Subs = {}
    try {
      if (stored) subs = JSON.parse(stored.body)
    } catch {
      subs = {}
    }
    if (await store.writeIf(SUBS_PATH, JSON.stringify(change(subs)), stored?.etag ?? null)) return true
  }
  return false
}

const cleanTimes = (t: unknown) => (Array.isArray(t) ? t : []).filter((x): x is string => typeof x === 'string' && /^\d{2}:\d{2}$/.test(x)).slice(0, 4)
const num = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d)

export async function handle(request: Request, store: Store = blobStore, now = Date.now(), send: Sender = webPushSender): Promise<Response> {
  const url = new URL(request.url)
  try {
    if (request.method === 'GET' && url.searchParams.has('key')) return jsonResponse({ publicKey: (await vapidKeys(store)).publicKey })

    if (request.method === 'GET' && url.searchParams.has('cron')) {
      const secret = env().CRON_SECRET
      if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) return jsonResponse({ error: 'forbidden' }, 403)
      const stored = await store.read(SUBS_PATH)
      const subs: Subs = stored ? JSON.parse(stored.body) : {}
      const keys = await vapidKeys(store)
      const sentNow: Record<string, string[]> = {}
      const results: Record<string, { at?: number; error?: string }> = {}
      const gone: string[] = []
      let count = 0
      for (const [id, sub] of Object.entries(subs)) {
        const due = dueReminders(sub, now)
        if (!due.length) continue
        sentNow[id] = due.map(d => `${d.day}|${d.time}`)
        const live = due.filter(d => !d.late)
        if (!live.length) continue
        const index = sub.times.indexOf(live[live.length - 1].time)
        const msg = reminderMessage(index, sub.times.length, sub.streak)
        try {
          const r = await send(sub.subscription, JSON.stringify({ ...msg, tag: 'livinghud-reminder', url: '/' }), keys)
          if (r.gone) gone.push(id)
          else {
            count++
            results[id] = { at: now }
          }
        } catch (e) {
          results[id] = { error: errText(e) }
        }
      }
      if (Object.keys(sentNow).length || gone.length) {
        await updateSubs(store, s => {
          for (const id of gone) delete s[id]
          for (const [id, list] of Object.entries(sentNow)) {
            if (!s[id]) continue
            const r = results[id]
            s[id] = { ...s[id], sent: [...s[id].sent, ...list].slice(-20), ...(r?.at ? { lastSentAt: r.at, lastError: undefined } : {}), ...(r?.error ? { lastError: r.error } : {}) }
          }
          return s
        })
      }
      await store.write(CRON_PATH, JSON.stringify({ at: now, subs: Object.keys(subs).length, sent: count }))
      return jsonResponse({ ok: true, sent: count, removed: gone.length })
    }

    if (request.method !== 'POST') return jsonResponse({ error: 'method' }, 405)
    const key = normalizeKey(request.headers.get('x-sync-key') ?? '')
    if (!key) return jsonResponse({ error: 'bad-key' }, 400)
    const hash = await sha256(key)
    if (!(await store.read(`saves/${hash}.json`))) return jsonResponse({ error: 'unknown-save' }, 403)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

    if (url.searchParams.has('subscribe')) {
      const sub = body.subscription as ReminderSub['subscription'] | undefined
      if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint)) return jsonResponse({ error: 'bad-subscription' }, 400)
      const record: ReminderSub = {
        subscription: { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys?.p256dh ?? ''), auth: String(sub.keys?.auth ?? '') } },
        times: cleanTimes(body.times),
        offsetMin: num(body.offsetMin, -900, 900, 0),
        resetHour: num(body.resetHour, 0, 23, 4),
        clearedDay: typeof body.clearedDay === 'string' ? body.clearedDay.slice(0, 10) : '',
        streak: num(body.streak, 0, 10_000, 0),
        sent: [],
      }
      const ok = await updateSubs(store, s => ({ ...s, [hash]: { ...record, sent: s[hash]?.sent ?? [] } }))
      return ok ? jsonResponse({ ok: true }) : jsonResponse({ error: 'busy' }, 503)
    }
    if (url.searchParams.has('unsubscribe')) {
      await updateSubs(store, s => {
        delete s[hash]
        return s
      })
      return jsonResponse({ ok: true })
    }
    if (url.searchParams.has('status')) {
      const ok = await updateSubs(store, s => {
        if (s[hash]) s[hash] = { ...s[hash], clearedDay: typeof body.clearedDay === 'string' ? body.clearedDay.slice(0, 10) : s[hash].clearedDay, streak: num(body.streak, 0, 10_000, s[hash].streak) }
        return s
      })
      return ok ? jsonResponse({ ok: true }) : jsonResponse({ error: 'busy' }, 503)
    }
    if (url.searchParams.has('info')) {
      const stored = await store.read(SUBS_PATH)
      const sub = stored ? (JSON.parse(stored.body) as Subs)[hash] : undefined
      const cron = await store.read(CRON_PATH)
      const cronAt = cron ? (JSON.parse(cron.body) as { at?: number }).at ?? null : null
      if (!sub) return jsonResponse({ subscribed: false, cronAt })
      return jsonResponse({
        subscribed: true,
        cronAt,
        times: sub.times,
        clearedDay: sub.clearedDay,
        today: gameDayAt(now, sub.offsetMin, sub.resetHour),
        sentToday: sub.sent.filter(x => x.startsWith(gameDayAt(now, sub.offsetMin, sub.resetHour))).map(x => x.split('|')[1]),
        lastSentAt: sub.lastSentAt ?? null,
        lastError: sub.lastError ?? null,
      })
    }
    if (url.searchParams.has('test')) {
      const stored = await store.read(SUBS_PATH)
      const sub = stored ? (JSON.parse(stored.body) as Subs)[hash] : undefined
      if (!sub) return jsonResponse({ error: 'not-subscribed' }, 404)
      try {
        const r = await send(sub.subscription, JSON.stringify({ title: '⚔️ LivingHUD reminders are on', body: 'This is what a reminder looks like. Go clear a daily!', tag: 'livinghud-test', url: '/' }), await vapidKeys(store))
        return r.gone ? jsonResponse({ error: 'gone' }, 410) : jsonResponse({ ok: true })
      } catch (e) {
        return jsonResponse({ error: 'push-failed', detail: errText(e) }, 502)
      }
    }
    return jsonResponse({ error: 'unknown' }, 400)
  } catch (e) {
    return storageError(e)
  }
}

export const GET = (request: Request) => handle(request)
export const POST = (request: Request) => handle(request)
