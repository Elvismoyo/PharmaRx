// Run only with a disposable emulator, never the configured cloud project.
import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { createApp, showcaseEnabled } from '../src/server.js'
import { verify } from '../../scripts/verify-live.mjs'
import { liveApi, portal } from '../../src/services/live.js'
import { createApi } from '../../src/services/api.js'
import { initializeApp as browserApp, deleteApp as removeApp } from 'firebase/app'
import {
  getFirestore as browserStore,
  connectFirestoreEmulator,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  terminate,
} from 'firebase/firestore'

const projectId = 'demo-pharmarx'
assert.equal(process.env.GCLOUD_PROJECT, projectId)
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8180')
const app = initializeApp({ projectId }, 'emulator')
const db = getFirestore(app)
const roles = {
  patient: 'patient',
  second: 'patient',
  tech: 'tech',
  rph: 'pharmacist',
  other: 'pharmacist',
}
const fakeAuth = {
  async verifyIdToken(token) {
    if (!Object.hasOwn(roles, token)) throw Error('Unknown test identity')
    return { uid: token }
  },
}
const http = createApp({ db, auth: fakeAuth, enableDemo: showcaseEnabled('pharmarx-e1519') }).listen(
  0,
  '127.0.0.1',
)
await once(http, 'listening')
const url = 'http://127.0.0.1:' + http.address().port
const as = (uid) => {
  const user = { uid, getIdToken: async () => uid }
  return createApi({ currentUser: user }, user, url)
}
const read = async (path) => (await db.doc(path).get()).data()
const sample = {
  patientUid: 'patient',
  pharmacyId: 'A',
  status: 'Active',
  refillsRemaining: 2,
  medicationName: 'Fictional',
  form: 'Tablet',
  strength: '10 mg',
  quantity: 30,
}
const shelf = {
  pharmacyId: 'A',
  medicationName: 'Fictional',
  form: 'Tablet',
  strength: '10mg',
  unitsOnHand: 20,
}
const request = { type: 'request', id: 'rx1' }
const decision = (id, status) => ({ type: 'decision', id, status })
test.after(async () => {
  http.close()
  await db.terminate()
  await deleteApp(app)
})
test.before(async () => {
  const batch = db.batch()
  for (const [uid, role] of Object.entries(roles))
    batch.set(db.doc('users/' + uid), { role, pharmacyId: uid === 'other' ? 'B' : 'A' })
  for (const [path, data] of Object.entries({
    'prescriptions/rx1': sample,
    'prescriptions/rx2': { ...sample, patientUid: 'second' },
    'prescriptions/rx3': { ...sample, patientUid: 'second', pharmacyId: 'B' },
    'inventory/item': shelf,
    'inventory/other': { ...shelf, pharmacyId: 'B' },
    'inventory/strong': { ...shelf, strength: '40 mg', unitsOnHand: 99 },
  }))
    batch.set(db.doc(path), data)
  await batch.commit()
})

test('Express and Firestore share live test records, reject stale reset, and never reset accounts', async () => {
  const api = liveApi(url)
  const patient = portal(api),
    tech = portal(api, 'tech')
  await patient.join()
  assert.equal(patient.getSnapshot().live, true, patient.getSnapshot().error)
  await patient.save({ type: 'reset' })
  await tech.join()
  await patient.save({ type: 'request', id: 'RX-10428' })
  await assert.rejects(tech.save({ type: 'reset' }), { status: 409 })
  await tech.refresh()
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(tech.getSnapshot().data.queue[0].rxId, 'RX-10428')
  await tech.save({ type: 'reset' })
  await patient.refresh()
  assert.equal(patient.getSnapshot().data.prescriptions[0].status, 'Active')
  assert.deepEqual(await read('prescriptions/rx1'), sample)
})
test('authenticated workflow uses atomic updates, one winner under contention and rollback on low stock', async () => {
  const client = as('patient'),
    tech = as('tech'),
    rph = as('rph')
  const info = await client.patient()
  assert.equal(info.patient.uid, 'patient')
  assert.ok(info.prescriptions.every((rx) => rx.patientUid === 'patient'))
  await assert.rejects(as('second').write(request), /cannot perform/)
  const both = await Promise.allSettled([client.write(request), client.write(request)])
  assert.equal(both.filter((o) => o.status === 'fulfilled').length, 1)
  let row = both.find((o) => o.status === 'fulfilled').value.refillRequest
  const change = async (actor, status, reason) => {
    row = (await actor.write({ ...decision(row.id, status), reason }, row)).refillRequest
  }
  assert.equal((await read('prescriptions/rx1')).refillsRemaining, 2)
  await assert.rejects(change(as('other'), 'Approved'), /cannot perform/)
  await assert.rejects(change(tech, 'Approved'), /cannot perform/)
  await change(tech, 'In Progress')
  await change(rph, 'Approved')
  await assert.rejects(change(tech, 'Done'), /changed/)
  assert.equal((await read('refillRequests/' + row.id)).status, 'Approved')
  assert.equal((await read('prescriptions/rx1')).status, 'Approved')
  assert.deepEqual(await read('inventory/item'), shelf)
  const stock = { type: 'stock', delta: 50, id: 'item' }
  const edits = await Promise.allSettled([tech.write(stock, shelf), rph.write(stock, shelf)])
  assert.equal(edits.filter((o) => o.status === 'fulfilled').length, 1)
  await change(tech, 'Done')
  await change(rph, 'On Hold', 'Waiting for insurance confirmation')
  await change(rph, 'Approved')
  await change(tech, 'Done')
  await change(tech, 'Picked Up')
  assert.equal((await read('inventory/item')).unitsOnHand, 40)
  assert.equal((await read('inventory/strong')).unitsOnHand, 99)
  assert.equal((await read('inventory/other')).unitsOnHand, 20)
  const updated = await read('prescriptions/rx1')
  assert.equal(updated.refillsRemaining, 1)
  assert.equal(updated.status, 'Active')
  await assert.rejects(change(tech, 'Picked Up'))
})
test('pickup of an older request does not spend a second refill', async () => {
  const base = { ...sample, refillsRemaining: 1 }
  await db.doc('prescriptions/old').set({ ...base, status: 'Ready for Pickup' })
  await db.doc('refillRequests/old').set({ ...base, status: 'Done', rxId: 'old' })
  await as('tech').write(decision('old', 'Picked Up'), { status: 'Done' })
  assert.equal((await read('prescriptions/old')).refillsRemaining, 1)
})
test('direct client rules isolate pharmacies and deny writes and raw session reads', async (t) => {
  function client(uid) {
    const app = browserApp({ projectId }, uid)
    const store = browserStore(app)
    connectFirestoreEmulator(store, '127.0.0.1', 8180, { mockUserToken: { sub: uid } })
    t.after(async () => {
      await terminate(store)
      await removeApp(app)
    })
    return store
  }
  const patient = client('patient'),
    tech = client('tech'),
    rph = client('rph')
  const denied = (promise) => assert.rejects(promise, { code: 'permission-denied' })
  const get = (store, path) => getDoc(doc(store, path))
  assert.ok((await get(patient, 'prescriptions/rx1')).exists())
  await denied(get(patient, 'prescriptions/rx2'))
  await denied(get(tech, 'prescriptions/rx1'))
  await denied(get(tech, 'inventory/other'))
  await denied(get(rph, 'users/patient'))
  await denied(get(rph, 'pharmarxShowcases/portal-v1'))
  await denied(get(rph, 'pharmarxShowcases/firebase-v1'))
  await denied(setDoc(doc(tech, 'inventory/item'), { unitsOnHand: 500 }))
  await denied(getDocs(collection(rph, 'prescriptions')))
  assert.ok(
    (await getDocs(query(collection(rph, 'prescriptions'), where('pharmacyId', '==', 'A')))).size >= 2,
  )
  assert.ok(
    (await getDocs(query(collection(tech, 'refillRequests'), where('pharmacyId', '==', 'A')))).size >= 1,
  )
  assert.ok(
    (await getDocs(query(collection(patient, 'prescriptions'), where('patientUid', '==', 'patient'))))
      .size >= 1,
  )
})

test('the same post-deploy check opens all roles and leaves the private workspace untouched', async () => {
  const privateRef = db.doc('pharmarxShowcases/portal-v1')
  const previous = await privateRef.get()
  await verify(url)
  assert.ok((await db.doc('pharmarxShowcases/firebase-v1').get()).exists)
  assert.deepEqual((await privateRef.get()).data(), previous.data())
})
