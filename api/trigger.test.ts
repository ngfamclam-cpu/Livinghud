import { describe, expect, it } from 'vitest'
import { gameDayAt, handle, type InboxItem } from './trigger'
import { memoryStore } from '../server/memoryStore'
import type { Store } from '../server/blob'

const T = 'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2'
const base = 'https://hud.example/api/trigger'
const fire = (store: Store, q: string, extra = '', at = 1000) => handle(new Request(`${base}?t=${T}&q=${q}${extra}`), store, at)
const inbox = async (store: Store): Promise<InboxItem[]> => (await (await handle(new Request(`${base}?t=${T}&inbox=1`), store)).json()).items
const ack = (store: Store, ids: string[]) =>
  handle(new Request(`${base}?t=${T}&ack=1`, { method: 'POST', body: JSON.stringify({ ids }) }), store)

describe('trigger api', () => {
  it('queues completions from a plain link and lists them for the app', async () => {
    const store = memoryStore()
    expect((await fire(store, 'quest-1', '', 1000)).status).toBe(200)
    expect((await fire(store, 'quest-2', '&v=min', 2000)).status).toBe(200)
    const items = await inbox(store)
    expect(items.map(i => [i.questId, i.version, i.at])).toEqual([['quest-1', 'full', 1000], ['quest-2', 'min', 2000]])
  })

  it('queues exercise to log, such as a posture check-in', async () => {
    const store = memoryStore()
    expect((await handle(new Request(`${base}?t=${T}&x=postureCheckins`), store, 5)).status).toBe(200)
    expect((await handle(new Request(`${base}?t=${T}&x=chinTucks&n=10`), store, 6)).status).toBe(200)
    expect((await handle(new Request(`${base}?t=${T}&x=chinTucks&n=0`), store)).status).toBe(400)
    expect((await inbox(store)).map(i => [i.exercise, i.amount, i.at])).toEqual([['postureCheckins', 1, 5], ['chinTucks', 10, 6]])
  })

  it('removes only the completions the app handled', async () => {
    const store = memoryStore()
    await fire(store, 'a')
    await fire(store, 'b')
    const [first] = await inbox(store)
    await ack(store, [first.id])
    expect((await inbox(store)).map(i => i.questId)).toEqual(['b'])
  })

  it('does not lose a completion when someone else writes at the same moment', async () => {
    const store = memoryStore()
    await fire(store, 'a')
    // Another write sneaks in between this request's read and write, once.
    const racing: Store = {
      ...store,
      read: store.read,
      write: store.write,
      writeIf: async (p, body, etag) => {
        racing.writeIf = store.writeIf
        await fire(store, 'sneaky')
        return store.writeIf(p, body, etag)
      },
    }
    expect((await fire(racing, 'b')).status).toBe(200)
    expect((await inbox(store)).map(i => i.questId).sort()).toEqual(['a', 'b', 'sneaky'])
  })

  it('keeps players apart and stores only a hash of the token', async () => {
    const store = memoryStore()
    await fire(store, 'a')
    const other = await handle(new Request(`${base}?t=ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ&inbox=1`), store)
    expect((await other.json()).items).toEqual([])
    expect([...store.files.keys()][0]).toMatch(/^inbox\/[0-9a-f]{64}\.json$/)
  })

  it('rejects links without a token or quest', async () => {
    const store = memoryStore()
    expect((await handle(new Request(`${base}?q=a`), store)).status).toBe(400)
    expect((await handle(new Request(`${base}?t=${T}`), store)).status).toBe(400)
    expect((await handle(new Request(`${base}?t=${T}&q=../../etc`), store)).status).toBe(400)
    expect(store.files.size).toBe(0)
  })
})

describe('penalty status for the phone game lock', () => {
  it('reads unlocked until the app reports a Penalty Quest, then locked until it clears', async () => {
    const store = memoryStore()
    const status = async () => (await handle(new Request(`${base}?t=${T}&status=1`), store)).json()
    const set = (locked: boolean, task: string) =>
      handle(new Request(`${base}?t=${T}&setstatus=1`, { method: 'POST', body: JSON.stringify({ locked, task }) }), store)
    expect(await status()).toEqual({ locked: false, task: '' })
    expect((await set(true, 'Take a 2-minute cold shower')).status).toBe(200)
    expect(await status()).toEqual({ locked: true, task: 'Take a 2-minute cold shower' })
    await set(false, '')
    expect((await status()).locked).toBe(false)
    // The status check never touches the completion inbox.
    expect(await inbox(store)).toEqual([])
  })
})

describe('daily lock: games stay locked until a daily is cleared', () => {
  it('locks each new game day until the app reports a clear, in the phone\'s time zone', async () => {
    const store = memoryStore()
    // 2026-12-27 15:00 UTC = 10:00 in New York (offset 300): game day 2026-12-27.
    const noon = Date.UTC(2026, 11, 27, 15)
    const status = async (at = noon) => (await handle(new Request(`${base}?t=${T}&status=1`), store, at)).json()
    const set = (daily: object) => handle(new Request(`${base}?t=${T}&setstatus=1`, { method: 'POST', body: JSON.stringify({ locked: false, task: '', daily }) }), store)
    await set({ on: true, clearedDay: '2026-12-26', offsetMin: 300, resetHour: 4 })
    expect(await status()).toEqual({ locked: true, task: 'Open LivingHUD and clear 1 daily to unlock' })
    await set({ on: true, clearedDay: '2026-12-27', offsetMin: 300, resetHour: 4 })
    expect((await status()).locked).toBe(false)
    // 3 a.m. the next morning still belongs to the 27th (reset at 4 a.m.); 5 a.m. is a new day.
    expect((await status(Date.UTC(2026, 11, 28, 8))).locked).toBe(false)
    expect((await status(Date.UTC(2026, 11, 28, 10))).locked).toBe(true)
    await set({ on: false, clearedDay: '2026-12-01', offsetMin: 300, resetHour: 4 })
    expect((await status()).locked).toBe(false)
    expect(gameDayAt(noon, 300, 4)).toBe('2026-12-27')
  })
})
