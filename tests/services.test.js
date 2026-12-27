import test from 'node:test'
import assert from 'node:assert/strict'
import { people, seed } from '../src/model/demo.js'
import { createApi } from '../src/services/api.js'
import { createStreams, loadProfile, scopes, sessionWatcher } from '../src/services/streams.js'

const user = { uid: 'test-uid', email: 'test@example.test', getIdToken: async () => 'fixture-token' }
const auth = { currentUser: user }

test('API keeps the four routes, methods, bearer token and original payloads', async () => {
  const calls = []
  const api = createApi(auth, user, 'https://example.test/', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer fixture-token')
    calls.push([
      options.method,
      url.replace('https://example.test', ''),
      options.body && JSON.parse(options.body),
    ])
    return new Response('{}')
  })
  await api.patient()
  await api.write({ type: 'request', id: 'r1' })
  await api.write(
    { type: 'decision', id: 'a/b', status: 'On Hold', reason: '  Waiting for stock  ' },
    { status: 'Approved' },
  )
  await api.write({ type: 'decision', id: 'a', status: 'Approved' }, { status: 'Pending' })
  await api.write({ type: 'stock', id: 's1', delta: -50 }, { unitsOnHand: 40 })
  assert.deepEqual(calls, [
    ['GET', '/api/patients/me', undefined],
    ['POST', '/api/refills', { rxId: 'r1' }],
    [
      'PATCH',
      '/api/refills/a%2Fb/status',
      { status: 'On Hold', holdReason: 'Waiting for stock', expectedStatus: 'Approved' },
    ],
    [
      'PATCH',
      '/api/refills/a/status',
      { status: 'Approved', holdReason: '', expectedStatus: 'Pending' },
    ],
    ['PATCH', '/api/inventory/s1', { delta: -50, expectedUnits: 40 }],
  ])
})

test('an HTML fallback with HTTP 200 cannot masquerade as an API success', async () => {
  const fake = (status, content = null) =>
    createApi(auth, user, '', async () => new Response(content, { status }))
  await assert.rejects(fake(200, '<html>').patient(), /Expected JSON/)
  await assert.rejects(fake(409).patient(), /record changed/)
  await assert.rejects(fake(403).patient(), /cannot perform/)
  assert.equal(await fake(204).patient(), null)
})

test('account changes during token retrieval prevent the request', async () => {
  let calls = 0
  const local = { currentUser: user }
  const api = createApi(local, user, '', async () => {
    calls++
  })
  const read = api.patient()
  local.currentUser = null
  await assert.rejects(read, /Account changed/)
  assert.equal(calls, 0)
})

test('profile needs a known role and staff assignment, patient can lose optional API details', async () => {
  await assert.rejects(
    loadProfile(user, async () => null),
    /role/,
  )
  await assert.rejects(
    loadProfile(user, async () => ({ role: 'tech' })),
    /assignment/,
  )
  const profile = await loadProfile(user, async () => ({ role: 'patient' }), {
    patient: async () => {
      throw Error('offline')
    },
  })
  assert.match(profile.warning, /could not be loaded/)
  assert.deepEqual(scopes(profile), { prescriptions: ['prescriptions', 'patientUid', user.uid] })
  assert.deepEqual(scopes(people.tech).queue, ['refillRequests', 'pharmacyId', 'demo-01'])
  assert.ok(!scopes(people.tech).prescriptions)
  assert.deepEqual(scopes(people.pharmacist).prescriptions, ['prescriptions', 'pharmacyId', 'demo-01'])
})

test('late user profile cannot overwrite sign-out or populate an unmounted app', async () => {
  const result = []
  let release
  const observer = sessionWatcher(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
    (s) => result.push(s.phase),
  )
  const first = observer.change(user)
  await observer.change(null)
  release({ profile: people.patient })
  await first
  const second = observer.change(user)
  observer.stop()
  release({ profile: people.pharmacist })
  await second
  assert.deepEqual(result, ['loading', 'guest', 'loading'])
})

function harness(write = async () => {}, timeout = 200, profile = people.pharmacist) {
  const feeds = {}
  const stopped = []
  const store = createStreams(
    profile,
    ([name], receive, fail) => {
      feeds[name] = { receive, fail }
      return () => stopped.push(name)
    },
    write,
    timeout,
  )
  const stop = store.subscribe(() => {})
  return { ...store, feeds, stopped, stop }
}

test('duplicate queue events never mark other feeds as loaded, and failed feeds are isolated', () => {
  const { getSnapshot, feeds, stopped, stop } = harness()
  feeds.refillRequests.receive([])
  feeds.refillRequests.receive(seed().queue)
  feeds.refillRequests.receive(seed().queue)
  assert.deepEqual(getSnapshot().loading, { queue: false, inventory: true, prescriptions: true })
  feeds.inventory.fail()
  assert.ok(getSnapshot().errors.inventory)
  assert.equal(getSnapshot().queue.length, 7)
  stop()
  feeds.refillRequests.receive([])
  assert.equal(getSnapshot().queue.length, 7)
  assert.equal(stopped.length, 3)
})

test('a snapshot may arrive before HTTP completes, double submits stay blocked', async () => {
  let release
  const { feeds, save, stop } = harness(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const [row] = seed().queue
  const change = { id: row.id, type: 'decision', status: 'Approved' }
  feeds.refillRequests.receive([row])
  const first = save(change)
  await assert.rejects(save(change), /no longer available/)
  feeds.refillRequests.receive([{ ...row, status: 'Approved' }])
  release()
  await first
  stop()
})

test('another staff edit cannot falsely confirm a stock change or replace the live count', async () => {
  const { feeds, save, getSnapshot, stop } = harness()
  const [row] = seed().inventory
  feeds.inventory.receive([row])
  const first = save({ id: row.id, type: 'stock', delta: 50 })
  feeds.inventory.receive([{ ...row, unitsOnHand: 0 }])
  await assert.rejects(first, /unconfirmed/)
  assert.equal(getSnapshot().inventory[0].unitsOnHand, 0)
  stop()
})

test('timeouts release locks and independent records can update in parallel', async () => {
  const { feeds, save, stop } = harness(async () => {}, 25)
  const [a, b] = seed().inventory
  feeds.inventory.receive([a, b])
  const add = (row) => save({ id: row.id, type: 'stock', delta: 50 })
  const first = add(a)
  const second = add(b)
  const updated = { ...b, unitsOnHand: b.unitsOnHand + 50 }
  feeds.inventory.receive([a, updated])
  await second
  await assert.rejects(first, /unconfirmed/)
  const retry = add(a)
  feeds.inventory.receive([{ ...a, unitsOnHand: a.unitsOnHand + 50 }, updated])
  await retry
  stop()
})

test('a failed request leaves the prescription unchanged and allows a retry', async () => {
  let shouldFail = true
  const { feeds, save, getSnapshot, stop } = harness(
    async () => {
      if (shouldFail) throw Error('offline')
    },
    100,
    people.patient,
  )
  const [row] = seed().prescriptions
  feeds.prescriptions.receive([row])
  const change = { type: 'request', id: row.id }
  await assert.rejects(save(change), /offline/)
  assert.equal(getSnapshot().prescriptions[0].status, 'Active')
  shouldFail = false
  const retry = save(change)
  feeds.prescriptions.receive([{ ...row, status: 'Refill Requested' }])
  await retry
  stop()
})

test('the active account supplies its own scoped listener', async () => {
  const listen = () => {}
  let current
  const observer = sessionWatcher(
    async () => ({ profile: people.tech, listen }),
    (s) => {
      current = s
    },
  )
  await observer.change(user)
  assert.deepEqual(current, { phase: 'ready', user, profile: people.tech, listen })
  observer.stop()
})
