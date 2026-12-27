import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveApi, portal } from '../src/services/live.js'
import { showcase, initialBoard } from '../server/showcase/api.js'
import { encode, decode } from '../server/showcase/store.js'

const rx = 'RX-10428'
const refill = { type: 'request', id: rx }
const reset = { type: 'reset' }
const stock = { type: 'stock', id: 'stock-0', delta: 50 }
const status = (id, status, reason) => ({ type: 'decision', id, status, reason })
function setup() {
  let board,
    version = 0
  const store = {
    async read(partial) {
      return board && { board: decode(board, partial), stamp: version }
    },
    async write(stamp, data) {
      if (stamp !== (version || null)) return false
      version++
      board = encode(data)
      return true
    },
  }
  const send = (path, options) => showcase(new Request('https://portal.test' + path, options), store)
  const api = liveApi('', send)
  const tab = async (role) => {
    const tab = portal(api, role)
    await tab.join()
    assert.equal(tab.getSnapshot().live, true)
    return tab
  }
  return { api, send, store, tab }
}
test('three tabs coordinate staging, approval, stock, late hold, pickup, repeat refill and reset', async () => {
  const { tab } = setup()
  const [patient, tech, rph] = await Promise.all(['patient', 'tech', 'pharmacist'].map(tab))
  const rxRow = () => patient.getSnapshot().data.prescriptions.find((item) => item.id === rx)
  assert.deepEqual(Object.keys(patient.getSnapshot().data), ['prescriptions'])
  assert.equal(tech.getSnapshot().data.prescriptions.length, 0)
  assert.equal(
    tech.getSnapshot().data.queue.some((r) => r.patientEmail),
    false,
  )
  await patient.save(refill)
  assert.equal(rxRow().status, 'Refill Requested')
  await tech.refresh()
  const item = tech.getSnapshot().data.queue[0]
  assert.equal(item.rxId, rx)
  await assert.rejects(tech.save(status(item.id, 'Approved')), /Pharmacist/)
  await tech.save(status(item.id, 'In Progress'))
  await rph.refresh()
  await rph.save(status(item.id, 'Approved'))
  await tech.refresh()
  await tech.save(status(item.id, 'Done'))
  await patient.refresh()
  assert.equal(rxRow().status, 'Ready for Pickup')
  await rph.refresh()
  await rph.save(status(item.id, 'On Hold', 'Waiting for stock'))
  await patient.refresh()
  assert.equal(rxRow().holdReason, 'Waiting for stock')
  await rph.save(status(item.id, 'Approved'))
  await rph.save(status(item.id, 'Done'))
  assert.equal(rph.getSnapshot().data.inventory[0].unitsOnHand, 150)
  await tech.refresh()
  await tech.save(status(item.id, 'Picked Up'))
  await patient.refresh()
  assert.equal(rxRow().status, 'Active')
  assert.equal(rxRow().refillsRemaining, 2)
  await patient.save(refill)
  await tech.refresh()
  assert.notEqual(tech.getSnapshot().data.queue[0].id, item.id)
  await tech.save(reset)
  await patient.refresh()
  await rph.refresh()
  assert.equal(rxRow().refillsRemaining, 3)
  assert.equal(rph.getSnapshot().data.inventory[0].unitsOnHand, 180)
  assert.equal(patient.getSnapshot().generation, 2)
})

test('a local rehearsal stays local when connecting, changing roles and disconnecting', async () => {
  const { api } = setup()
  const client = portal(api)
  await client.save(refill)
  await client.join()
  assert.equal(client.getSnapshot().data.prescriptions[0].status, 'Active')
  await client.choose('tech')
  assert.equal(client.getSnapshot().profile.role, 'tech')
  client.leave('patient')
  assert.equal(client.getSnapshot().data.prescriptions[0].status, 'Refill Requested')
  await client.save(reset)
  assert.equal(client.getSnapshot().data.prescriptions[0].status, 'Active')
})

test('only one racing client can write, and stale reset cannot roll it back', async () => {
  const { api } = setup()
  const { session, revision } = await api.join('tech')
  const results = await Promise.allSettled([
    api.write(session, revision, stock),
    api.write(session, revision, stock),
  ])
  assert.deepEqual(results.map((r) => r.value?.revision || r.reason.status).sort(), [2, 409])
  await assert.rejects(api.write(session, revision, reset), { status: 409 })
  assert.equal((await api.read(session, revision)).data.inventory[0].unitsOnHand, 230)
  assert.equal(await api.read(session, 2), null)
})

test('server enforces role, field names, exact reset confirmation and command replay', async () => {
  const { api, send } = setup()
  const { session, revision } = await api.join('patient')
  const headers = { 'Content-Type': 'application/json', 'X-PharmaRx-Session': session }
  const request = (body, path = 'refills', extra = {}) =>
    send('/api/showcase/' + path, {
      method: 'POST',
      headers: { ...headers, ...extra },
      body: JSON.stringify(body),
    })
  const cmd = { requestId: crypto.randomUUID(), revision, rxId: rx }
  assert.equal((await request(cmd, 'refills', { 'X-PharmaRx-Session': 'wrong' })).status, 401)
  assert.equal((await request({ ...cmd, role: 'pharmacist' })).status, 400)
  assert.equal(
    (await request({ requestId: cmd.requestId, revision, confirm: 'ok' }, 'reset')).status,
    400,
  )
  await assert.rejects(api.write(session, revision, stock), { status: 403 })
  assert.equal((await request(cmd)).status, 200)
  const replay = await (await request(cmd)).json()
  assert.equal(replay.replay, true)
  assert.equal(replay.revision, 2)
  assert.equal((await request({ ...cmd, rxId: 'RX-10431' })).status, 409)
})

test('low stock cannot leave the prescription half ready', async () => {
  const { store, tab } = setup()
  const initial = initialBoard()
  initial.data.inventory[3].unitsOnHand = 1
  await store.write(null, initial)
  const tech = await tab('tech')
  await assert.rejects(tech.save(status('q7', 'Done')), /stock/)
  assert.deepEqual((await store.read()).board, initial)
})

test('a late read cannot switch a pharmacist back to the previous role', async () => {
  const { api } = setup()
  let resolve
  const client = portal({
    ...api,
    read: () =>
      new Promise((done) => {
        resolve = done
      }),
  })
  await client.join()
  const old = client.refresh()
  await client.choose('pharmacist')
  resolve(await api.join('patient'))
  await old
  assert.equal(client.getSnapshot().role, 'pharmacist')
})

test('offline or HTML responses are never reported as live', async () => {
  const client = portal(liveApi('', async () => new Response('<html></html>')))
  await client.join()
  assert.equal(client.getSnapshot().live, false)
  assert.match(client.getSnapshot().error, /API/)
  const { api } = setup()
  const offline = portal({
    ...api,
    read: async () => {
      throw Error('network')
    },
  })
  await offline.join()
  await offline.refresh()
  await assert.rejects(offline.save(refill), /Refresh/)
})
