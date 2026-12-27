import { Router } from 'express'
import { holdReasons } from '../shared/demo.js'
import {
  adjusted,
  canRefill,
  decisions,
  onHand,
  patientStatus,
  queueStatus,
  roleOf,
  shelfFor,
} from '../shared/workflow.js'

export class Problem extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}
function check(flag, status = 403, reason = 'This action is not available to your account.') {
  if (!flag) throw new Problem(status, reason)
}
function input(ok) {
  check(ok, 400, 'Invalid request.')
}
function current(ok) {
  check(ok, 409, 'The record changed. Review its current state.')
}
function id(value) {
  input(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,150}$/.test(value))
  return value
}
const row = (s) => ({ ...s.data(), id: s.id })
const project = (object, keys) =>
  Object.fromEntries(keys.filter((k) => object[k] != null).map((k) => [k, object[k]]))

// Account identity always comes from a verified ID token. Re-read assignments
// in the same transaction as a write so a role change invalidates the read set.
async function profile(db, uid, tx) {
  const ref = db.collection('users').doc(uid)
  const doc = tx ? await tx.get(ref) : await ref.get()
  const user = doc.data()
  const role = roleOf(user?.role)
  const pharmacyId = user?.pharmacyId || user?.defaultPharmacyId
  check(role && (role === 'patient' || pharmacyId))
  return {
    ...project(user, ['name', 'email', 'defaultPharmacy', 'pharmacyName']),
    uid,
    role,
    pharmacyId,
  }
}
const staff = (actor) => check(['tech', 'pharmacist'].includes(actor.role) && actor.pharmacyId)
function member(actor, snap) {
  check(snap.exists && snap.get('pharmacyId') === actor.pharmacyId)
  return row(snap)
}
export function accountRouter(db, auth) {
  const router = Router()
  router.use(async (req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    check(token, 401, 'Sign in first.')
    try {
      const { uid } = await auth.verifyIdToken(token, true)
      check(uid, 401)
      res.locals.uid = uid
    } catch {
      throw new Problem(401, 'Please sign in again.')
    }
    next()
  })
  router.get('/patients/me', async (req, res) => {
    const uid = res.locals.uid
    const patient = await profile(db, uid)
    check(patient.role === 'patient')
    // The signed-in client obtains changing rows from its scoped listeners.
    // Preserve the original lookup contract for older clients as well.
    const rows = async (name) =>
      (await db.collection(name).where('patientUid', '==', uid).get()).docs.map(row)
    const [prescriptions, refillRequests] = await Promise.all([
      rows('prescriptions'),
      rows('refillRequests'),
    ])
    refillRequests.sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)))
    res.json({ patient, user: patient, prescriptions, refillRequests })
  })

  router.post('/refills', async (req, res) => {
    const rxId = id(req.body?.rxId)
    const ref = db.collection('prescriptions').doc(rxId)
    const request = db.collection('refillRequests').doc()
    const result = await db.runTransaction(async (tx) => {
      const actor = await profile(db, res.locals.uid, tx)
      check(actor.role === 'patient')
      const rx = (await tx.get(ref)).data()
      check(
        rx &&
          rx.patientUid === actor.uid &&
          rx.pharmacyId &&
          (!actor.pharmacyId || actor.pharmacyId === rx.pharmacyId),
      )
      current(canRefill(rx) && !rx.openRequestId)
      const data = {
        ...project(rx, [
          'patientUid',
          'pharmacyId',
          'medicationName',
          'strength',
          'form',
          'quantity',
          'ndc',
          'inventoryId',
          'refillsRemaining',
        ]),
        patientName: rx.patientName || actor.name || 'Patient',
        rxId,
        status: 'Pending',
        requestedAt: new Date().toISOString(),
        holdReason: '',
        countAtPickup: true,
        stockApplied: false,
      }
      tx.update(ref, { status: 'Refill Requested', openRequestId: request.id, holdReason: '' })
      tx.create(request, data)
      return { ...data, id: request.id }
    })
    res.status(201).json({ refillRequest: result })
  })

  router.patch('/refills/:requestId/status', async (req, res) => {
    const ref = db.collection('refillRequests').doc(id(req.params.requestId))
    const { status, holdReason = '', expectedStatus } = req.body || {}
    input(typeof status === 'string' && typeof expectedStatus === 'string')
    input(status === 'On Hold' ? holdReasons.includes(holdReason) : holdReason === '')
    const result = await db.runTransaction(async (tx) => {
      const actor = await profile(db, res.locals.uid, tx)
      staff(actor)
      const request = member(actor, await tx.get(ref))
      const from = queueStatus(request.status)
      current(from === expectedStatus)
      check(decisions(actor.role, from).includes(status))
      const parent = db.collection('prescriptions').doc(id(request.rxId))
      const rx = member(actor, await tx.get(parent))
      current(
        rx.patientUid &&
          rx.patientUid === request.patientUid &&
          (!rx.openRequestId || rx.openRequestId === ref.id) &&
          (!request.countAtPickup || rx.openRequestId === ref.id),
      )
      // The old API presented an approved queue item as "In Progress".
      current(
        patientStatus(rx.status) === patientStatus(from) ||
          (!request.countAtPickup && from === 'Approved' && rx.status === 'In Progress'),
      )
      const now = new Date().toISOString()
      const update = { status, holdReason, updatedAt: now }
      const rxUpdate = { status: patientStatus(status), holdReason, openRequestId: ref.id }
      if (status === 'Done' && !request.stockApplied) {
        // Prefer a fixed shelf ID. Older data must resolve to exactly one
        // pharmacy, strength and form. Reject ambiguity and insufficient stock.
        const query = db.collection('inventory')
        const rows = rx.inventoryId
          ? [member(actor, await tx.get(query.doc(id(rx.inventoryId))))]
          : (await tx.get(query.where('pharmacyId', '==', actor.pharmacyId))).docs.map(row)
        const item = shelfFor(rx, rows)
        const units = onHand(item)
        const qty = Number(rx.quantity)
        current(Number.isSafeInteger(qty) && qty > 0 && qty === Number(request.quantity))
        current(
          ['medicationName', 'strength', 'form', 'ndc', 'inventoryId'].every(
            (key) => !request[key] || request[key] === rx[key],
          ),
        )
        check(
          item && units !== null && units >= qty,
          409,
          'Check available inventory before preparing this refill.',
        )
        tx.update(query.doc(item.id), { unitsOnHand: units - qty, updatedAt: now, updatedBy: actor.uid })
        update.stockApplied = true
        rxUpdate.lastFilled = now.slice(0, 10)
      }
      if (status === 'Picked Up') {
        // Legacy requests already consumed a refill at submission. Only new
        // requests decrement on pickup. The same fill can never count twice.
        const left = Number(rx.refillsRemaining) - Number(request.countAtPickup === true)
        current(
          Number.isSafeInteger(left) &&
            left >= 0 &&
            (!request.countAtPickup || request.stockApplied === true),
        )
        Object.assign(update, { pickedUpAt: now, pickedUpBy: actor.uid, refillsRemaining: left })
        Object.assign(rxUpdate, {
          status: left ? 'Active' : 'Picked Up',
          refillsRemaining: left,
          openRequestId: null,
        })
      }
      tx.update(parent, rxUpdate)
      tx.update(ref, update)
      return { ...request, ...update }
    })
    res.json({ refillRequest: result })
  })

  router.patch('/inventory/:itemId', async (req, res) => {
    const ref = db.collection('inventory').doc(id(req.params.itemId))
    const { delta, expectedUnits } = req.body || {}
    input([-50, 50].includes(delta) && Number.isSafeInteger(expectedUnits) && expectedUnits >= 0)
    const result = await db.runTransaction(async (tx) => {
      const actor = await profile(db, res.locals.uid, tx)
      staff(actor)
      const item = member(actor, await tx.get(ref))
      current(onHand(item) === expectedUnits)
      const unitsOnHand = adjusted(item, delta)
      current(unitsOnHand !== null && unitsOnHand !== expectedUnits)
      const changes = { unitsOnHand, updatedAt: new Date().toISOString(), updatedBy: actor.uid }
      tx.update(ref, changes)
      return { ...item, ...changes }
    })
    res.json({ inventory: result })
  })
  return router
}
