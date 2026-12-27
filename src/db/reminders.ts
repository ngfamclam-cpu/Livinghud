// Reminder notifications, app side: asks permission, subscribes this phone with
// api/push.ts, and keeps the server told whether a daily is cleared today.

import { syncKey } from './sync'

const PREFS = 'livinghud-reminders'
const STATUS = 'livinghud-reminders-status'

export interface ReminderPrefs {
  on: boolean
  times: string[]
}

export const DEFAULT_TIMES = ['12:00', '19:00', '21:30']

export function reminderPrefs(): ReminderPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? 'null') as ReminderPrefs | null
    if (p && Array.isArray(p.times)) return p
  } catch {
    // ignore
  }
  return { on: false, times: DEFAULT_TIMES }
}

function savePrefs(p: ReminderPrefs) {
  try {
    localStorage.setItem(PREFS, JSON.stringify(p))
  } catch {
    // ignore
  }
}

export const remindersSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function b64ToBytes(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

async function post(query: string, body: unknown): Promise<Response | null> {
  const key = syncKey()
  if (!key) return null
  return fetch(`/api/push?${query}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sync-key': key }, body: JSON.stringify(body) }).catch(() => null)
}

export type ReminderOutcome = { ok: true } | { ok: false; message: string }

/** Turns reminders on (or updates the times): permission, push subscription, saved on the server. */
export async function enableReminders(times: string[], status: { clearedDay: string; streak: number; resetHour: number }): Promise<ReminderOutcome> {
  if (!remindersSupported()) return { ok: false, message: 'This browser can’t show notifications. Install the app to your home screen in Chrome first.' }
  if (!syncKey()) return { ok: false, message: 'Turn on cloud sync first (Settings → Sync).' }
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return { ok: false, message: 'Notifications are blocked. Allow them for LivingHUD in your phone’s settings, then try again.' }
  const res = await fetch('/api/push?key=1').catch(() => null)
  const data = res?.ok ? ((await res.json()) as { publicKey?: string }) : null
  if (!data?.publicKey) return { ok: false, message: 'The reminder server isn’t ready yet. Try again in a minute.' }
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(data.publicKey) as BufferSource }))
  const saved = await post('subscribe=1', { subscription: sub.toJSON(), times, offsetMin: new Date().getTimezoneOffset(), ...status })
  if (!saved?.ok) return { ok: false, message: 'Couldn’t save your reminders. Check your connection and try again.' }
  savePrefs({ on: true, times })
  rememberStatus(status.clearedDay, status.streak)
  return { ok: true }
}

export async function disableReminders(): Promise<void> {
  await post('unsubscribe=1', {})
  try {
    const reg = await navigator.serviceWorker.ready
    await (await reg.pushManager.getSubscription())?.unsubscribe()
  } catch {
    // ignore
  }
  savePrefs({ ...reminderPrefs(), on: false })
}

export async function testReminder(): Promise<ReminderOutcome> {
  const res = await post('test=1', {})
  if (res?.ok) return { ok: true }
  return { ok: false, message: res?.status === 404 || res?.status === 410 ? 'This phone isn’t subscribed. Turn reminders off and on again.' : 'Couldn’t send a test. Check your connection.' }
}

function rememberStatus(clearedDay: string, streak: number) {
  try {
    localStorage.setItem(STATUS, `${clearedDay}|${streak}`)
  } catch {
    // ignore
  }
}

/** Tells the server when today's daily gets cleared (only when it changes). */
export async function pushReminderStatus(clearedDay: string, streak: number): Promise<void> {
  if (!reminderPrefs().on) return
  try {
    if (localStorage.getItem(STATUS) === `${clearedDay}|${streak}`) return
  } catch {
    // ignore
  }
  const res = await post('status=1', { clearedDay, streak })
  if (res?.ok) rememberStatus(clearedDay, streak)
}
