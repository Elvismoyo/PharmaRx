import test from 'node:test'
import assert from 'node:assert/strict'
import {
  adjusted,
  canRefill,
  decisions,
  displayDate,
  groupPatients,
  label,
  low,
  matches,
  onHand,
  patientStatus,
  possible,
  queueStatus,
  roleOf,
  shelfFor,
  tracked,
} from '../src/model/workflow.js'
import { applyDemo, people, seed, viewFor } from '../src/model/demo.js'

const { patient, tech, pharmacist } = people
const request = { type: 'request', id: 'RX-10428' }
const refill = (data, profile, status, reason) =>
  applyDemo(data, profile, {
    type: 'decision',
    id: data.queue[0].id,
    status,
    reason,
  })

test('role aliases match known accounts and unsupported roles fail closed', () => {
  assert.equal(roleOf(' Pharmacy_Tech '), 'tech')
  assert.equal(roleOf('technician'), 'tech')
  assert.equal(roleOf('RPh'), 'pharmacist')
  for (const role of ['other', undefined, 'admin']) assert.equal(roleOf(role), null)
})

test('refills require active status and a positive integer count', () => {
  const rx = seed().prescriptions[0]
  assert.ok(canRefill({ ...rx, refillsRemaining: '2' }))
  for (const value of [null, undefined, false, true, 'x', '', -1, 0, 2.1]) {
    assert.equal(canRefill({ ...rx, refillsRemaining: value }), false)
  }
  for (const status of ['On Hold', 'Ready for Pickup', 'Refill Requested', 'Picked Up', 'Unknown']) {
    assert.equal(canRefill({ ...rx, status }), false)
  }
})

test('one request flows across three roles and consumes a refill only at pickup', () => {
  const original = seed()
  let data = applyDemo(original, patient, request)
  assert.equal(original.prescriptions[0].status, 'Active')
  assert.equal(data.queue[0].rxId, request.id)
  assert.equal(data.queue[0].status, 'Pending')
  assert.throws(() => applyDemo(data, patient, request))
  data = refill(data, tech, 'In Progress')
  assert.throws(() => refill(data, tech, 'Approved'))
  assert.throws(() => refill(data, tech, 'Done'))
  data = refill(data, pharmacist, 'Approved')
  data = refill(data, tech, 'Done')
  assert.equal(data.prescriptions[0].status, 'Ready for Pickup')
  assert.equal(data.prescriptions[0].refillsRemaining, 3)
  data = refill(data, tech, 'Picked Up')
  assert.equal(data.prescriptions[0].refillsRemaining, 2)
  assert.equal(tracked(data.prescriptions[0]), false)
  assert.throws(() => refill(data, pharmacist, 'Picked Up'))
})

test('a hold needs a pharmacist and a reason, and approving clears the reason', () => {
  const data = seed()
  assert.throws(() => refill(data, tech, 'On Hold', 'Waiting for stock'))
  assert.throws(() => refill(data, pharmacist, 'On Hold', '  '))
  const held = refill(data, pharmacist, 'On Hold', 'Waiting for stock')
  assert.equal(held.queue[0].holdReason, 'Waiting for stock')
  assert.deepEqual(decisions('tech', held.queue[0].status), [])
  const approved = refill(held, pharmacist, 'Approved')
  assert.equal(approved.queue[0].holdReason, '')
  assert.equal(approved.prescriptions.find((x) => x.id === approved.queue[0].rxId).holdReason, '')
})

test('Completed on a queue record and a historical prescription mean different things', () => {
  assert.equal(queueStatus('Completed'), 'Done')
  assert.equal(patientStatus('Completed'), 'Completed')
  assert.equal(label('Done'), 'Ready for pickup')
  assert.equal(label('Pending'), 'Pending')
  for (const role of ['tech', 'pharmacist']) {
    assert.ok(decisions(role, 'Completed').includes('Picked Up'))
    assert.ok(!decisions(role, 'Completed').includes('Approved'))
    assert.deepEqual(decisions(role, 'Picked Up'), [])
    assert.deepEqual(decisions(role, 'Unexpected'), [])
  }
})

test('staff cannot change foreign records and a patient cannot request for someone else', () => {
  const data = seed()
  const other = { ...tech, pharmacyId: 'other' }
  assert.equal(viewFor(data, other).queue.length, 0)
  assert.equal(viewFor(data, tech).prescriptions.length, 0)
  assert.equal(viewFor(data, patient).prescriptions.length, 6)
  assert.throws(() => applyDemo(data, { ...patient, uid: 'p2' }, request))
  assert.throws(() => refill(data, other, 'In Progress'))
  const change = { type: 'stock', id: 'stock-0', delta: 50 }
  assert.equal(possible(other, change, data.inventory[0]), false)
  assert.equal(possible(patient, change, data.inventory[0]), false)
})

test('same name with different strengths matches one shelf or stays unverified', () => {
  const { inventory } = seed()
  const rx = { medicationName: 'metformin', strength: '850mg' }
  assert.equal(onHand(shelfFor(rx, inventory)), 80)
  assert.equal(onHand(shelfFor({ ...rx, strength: '500 mg' }, inventory)), 230)
  assert.equal(shelfFor({ ...rx, pharmacyId: 'elsewhere' }, inventory), null)
  assert.equal(shelfFor({ ...rx, inventoryId: 'stock-2' }, inventory), null)
  assert.equal(shelfFor({ ...rx, form: 'Liquid' }, inventory), null)
  assert.equal(shelfFor({ ...rx, strength: '' }, inventory), null)
  assert.equal(shelfFor(rx, inventory.concat(inventory)), null)
  assert.equal(shelfFor({ ndc: inventory[0].ndc }, inventory).id, 'stock-0')
})

test('legacy counts, low stock at threshold, zero floor and invalid units', () => {
  assert.ok(low({ stockOnHand: 50, reorderLevel: 50 }))
  assert.equal(adjusted({ stockOnHand: 45 }, -50), 0)
  assert.equal(adjusted({ unitsOnHand: 0 }, 50), 50)
  assert.equal(adjusted({ unitsOnHand: 200 }, 500), null)
  for (const unitsOnHand of ['bad', null, '', -1, 1.5, true]) assert.equal(onHand({ unitsOnHand }), null)
  const empty = applyDemo(seed(), tech, { type: 'stock', id: 'stock-3', delta: -50 })
  assert.equal(onHand(empty.inventory[3]), 0)
  assert.throws(() => applyDemo(empty, tech, { type: 'stock', id: 'stock-3', delta: -50 }))
})

test('people with identical names are grouped by ID only', () => {
  const list = ['u1', 'u1', 'u2', null, null].map((patientUid, i) => ({
    id: String(i),
    patientUid,
    patientName: 'Alex',
  }))
  assert.deepEqual(
    groupPatients(list).map((p) => p.items.length),
    [2, 1, 1, 1],
  )
  assert.ok(matches('  RX-1042 ', 'atorvastatin', request.id))
})

test('handles Firestore timestamps and ISO calendar dates without slicing an object', () => {
  const date = new Date('2026-12-04T16:00:00Z')
  assert.equal(displayDate({ toDate: () => date }), displayDate(date.toISOString()))
  assert.equal(displayDate({ seconds: date.getTime() / 1000 }), displayDate(date.toISOString()))
  assert.equal(displayDate('2026-12-04'), 'Dec 4, 2026')
  assert.equal(displayDate('invalid'), '—')
  assert.equal(displayDate(null), '—')
})
