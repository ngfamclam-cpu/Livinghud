import { describe, expect, it } from 'vitest'
import { handle, type Sender } from './push'
import { sha256, normalizeKey } from '../server/blob'
import { memoryStore } from '../server/memoryStore'

const KEY = 'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2'
const base = 'https://x/api/push'
const post = (q: string, body: unknown, key: string | null = KEY) =>
  new Request(`${base}?${q}`, { method: 'POST', body: JSON.stringify(body), headers: key ? { 'x-sync-key': key } : {} })

describe('push api', () => {
  it('subscribes a save, sends due reminders once, and stops once a daily is cleared', async () => {
    const store = memoryStore()
    await store.write(`saves/${await sha256(normalizeKey(KEY)!)}.json`, '{}')
    const sent: string[] = []
    const sender: Sender = async (_s, payload) => { sent.push(JSON.parse(payload).title); return { gone: false } }
    const key = await (await handle(new Request(`${base}?key=1`), store)).json()
    expect(key.publicKey.length).toBeGreaterThan(40)
    // The keys are made once.
    expect((await (await handle(new Request(`${base}?key=1`), store)).json()).publicKey).toBe(key.publicKey)
    expect((await handle(post('subscribe=1', { subscription: { endpoint: 'https://push.example/a', keys: { p256dh: 'p', auth: 'a' } }, times: ['12:00', '20:00'], offsetMin: 300, resetHour: 4, clearedDay: '', streak: 2 }), store)).status).toBe(200)
    const noon = Date.UTC(2026, 11, 27, 17, 30)
    expect(await (await handle(new Request(`${base}?cron=1`), store, noon, sender)).json()).toMatchObject({ sent: 1 })
    expect(await (await handle(new Request(`${base}?cron=1`), store, noon + 60_000, sender)).json()).toMatchObject({ sent: 0 })
    await handle(post('status=1', { clearedDay: '2026-12-27', streak: 3 }), store)
    expect(await (await handle(new Request(`${base}?cron=1`), store, Date.UTC(2026, 11, 28, 1, 10), sender)).json()).toMatchObject({ sent: 0 })
    expect(sent).toHaveLength(1)
    expect((await handle(post('test=1', {}), store, noon, sender)).status).toBe(200)
    const info = await (await handle(post('info=1', {}), store, noon)).json()
    expect(info).toMatchObject({ subscribed: true, cronAt: Date.UTC(2026, 11, 28, 1, 10), today: '2026-12-27', clearedDay: '2026-12-27', sentToday: ['12:00', '20:00'], lastSentAt: noon, lastError: null })
    // A refused push shows its reason in the status check and the test button.
    const broken: Sender = async () => { throw Object.assign(new Error('x'), { statusCode: 403, body: 'invalid VAPID' }) }
    expect(await (await handle(post('test=1', {}), store, noon, broken)).json()).toMatchObject({ detail: '403 invalid VAPID' })
  })
  it('refuses unknown saves and drops expired subscriptions', async () => {
    const store = memoryStore()
    expect((await handle(post('subscribe=1', { subscription: { endpoint: 'https://p/a' } }), store)).status).toBe(403)
    await store.write(`saves/${await sha256(normalizeKey(KEY)!)}.json`, '{}')
    await handle(post('subscribe=1', { subscription: { endpoint: 'https://p/a' }, times: ['12:00'], offsetMin: 0, resetHour: 4 }), store)
    const gone: Sender = async () => ({ gone: true })
    expect(await (await handle(new Request(`${base}?cron=1`), store, Date.UTC(2026, 11, 27, 12, 30), gone)).json()).toMatchObject({ removed: 1 })
    expect((await handle(post('test=1', {}), store)).status).toBe(404)
  })
})
