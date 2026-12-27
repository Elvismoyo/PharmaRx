export const roles = { patient: 'Patient', tech: 'Pharmacy tech', pharmacist: 'Pharmacist' }
export const stages = ['Pending', 'In Progress', 'Approved', 'On Hold', 'Done', 'Picked Up']
export const source = { request: 'prescriptions', decision: 'queue', stock: 'inventory' }
export const rxNumber = (row) => row.rxId || row.prescriptionId || row.id
const clean = (value) => String(value ?? '').trim()
const key = (value) => clean(value).toLowerCase()

export function roleOf(value) {
  const role = key(value)
  if (['tech', 'pharmacy tech', 'pharmacy_tech', 'technician'].includes(role)) return 'tech'
  if (['pharmacist', 'rph'].includes(role)) return 'pharmacist'
  return role === 'patient' ? 'patient' : null
}

// "Completed" is an alias for Done only in the queue. A completed
// prescription is historical and must not be advertised as ready for pickup.
export function queueStatus(value) {
  const status = clean(value)
  if (['Completed', 'Ready for Pickup'].includes(status)) return 'Done'
  if (['Pending Review', 'Refill Requested'].includes(status)) return 'Pending'
  return status || 'Unknown'
}
export function patientStatus(value) {
  const status = clean(value)
  if (status === 'Done') return 'Ready for Pickup'
  if (status === 'Pending') return 'Refill Requested'
  return status || 'Unknown'
}
export function label(value) {
  const status = value === 'Pending' ? 'Pending' : patientStatus(value)
  return status[0] + status.slice(1).toLowerCase()
}
export function canRefill(rx) {
  const n = Number(rx.refillsRemaining)
  return (
    clean(rx.status) === 'Active' &&
    /^\d+$/.test(clean(rx.refillsRemaining)) &&
    Number.isSafeInteger(n) &&
    n > 0
  )
}
export function tracked(rx) {
  return ['Ready for Pickup', 'Refill Requested', 'In Progress', 'Approved', 'On Hold'].includes(
    patientStatus(rx.status),
  )
}

// Share the same allowed actions across buttons, the local demo and the
// client guard. The server must recheck the current role and record state.
const actions = {
  tech: { Pending: ['In Progress'], Approved: ['Done'], Done: ['Picked Up'] },
  pharmacist: {
    Pending: ['Approved', 'On Hold'],
    'In Progress': ['Approved', 'On Hold'],
    'On Hold': ['Approved'],
    Approved: ['Done', 'On Hold'],
    Done: ['Picked Up', 'On Hold'],
  },
}
export function decisions(role, status) {
  const rules = Object.hasOwn(actions, role) ? actions[role] : {}
  const from = queueStatus(status)
  return Object.hasOwn(rules, from) ? rules[from] : []
}
export function onHand(item) {
  const raw = item?.unitsOnHand ?? item?.stockOnHand
  const value = Number(raw)
  return /^\d+$/.test(clean(raw)) && Number.isSafeInteger(value) && value >= 0 ? value : null
}
export const threshold = (item) => Number(item.reorderThreshold ?? item.reorderLevel ?? 60)
export const low = (item) => onHand(item) !== null && onHand(item) <= threshold(item)
export function adjusted(item, delta) {
  if (![-50, 50].includes(delta) || onHand(item) === null) return null
  const units = Math.max(0, onHand(item) + delta)
  return Number.isSafeInteger(units) ? units : null
}

// Never use the first name match. Different strengths can share a name.
export function shelfFor(row, stock) {
  const found = stock.filter((item) => {
    if (row.pharmacyId && item.pharmacyId && row.pharmacyId !== item.pharmacyId) return false
    // Even an explicit reference should not display a conflicting strength.
    const units = (value) => key(value).replace(/\s/g, '')
    if (row.strength && item.strength && units(row.strength) !== units(item.strength)) return false
    if (row.inventoryId) return row.inventoryId === item.id
    if (row.ndc) return clean(row.ndc) === clean(item.ndc)
    return (
      key(row.medicationName) &&
      key(row.strength) &&
      key(item.medicationName) === key(row.medicationName) &&
      units(item.strength) === units(row.strength) &&
      (!row.form || !item.form || key(row.form) === key(item.form))
    )
  })
  return found.length === 1 ? found[0] : null
}
export function groupPatients(rows) {
  const patients = new Map()
  for (const rx of rows) {
    // Never combine two people just because they have the same name.
    const id = rx.patientUid || rx.patientId || 'rx:' + rx.id
    if (!patients.has(id))
      patients.set(id, {
        id,
        name: rx.patientName || 'Unnamed patient',
        email: rx.patientEmail,
        items: [],
      })
    patients.get(id).items.push(rx)
  }
  return [...patients.values()]
}
export const matches = (term, ...values) => values.some((value) => key(value).includes(key(term)))

// Accept Firestore Timestamp, serialized seconds or ISO strings. Preserve
// calendar dates west of UTC, where midnight could show the previous day.
export function displayDate(value) {
  if (value == null || value === '') return '—'
  let date
  if (typeof value.toDate === 'function') date = value.toDate()
  else if (typeof value.seconds === 'number') date = new Date(value.seconds * 1000)
  else date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  const day = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(day && { timeZone: 'UTC' }),
  })
}

export function possible(profile, change, row) {
  if (!row || change.id !== row.id) return false
  if (change.type === 'request')
    return (
      profile.role === 'patient' &&
      profile.uid === row.patientUid &&
      (!profile.pharmacyId || !row.pharmacyId || profile.pharmacyId === row.pharmacyId) &&
      canRefill(row)
    )
  if (!profile.pharmacyId || row.pharmacyId !== profile.pharmacyId) return false
  if (change.type === 'stock') {
    const units = adjusted(row, change.delta)
    return ['tech', 'pharmacist'].includes(profile.role) && units !== null && units !== onHand(row)
  }
  return (
    change.type === 'decision' &&
    decisions(profile.role, row.status).includes(change.status) &&
    (change.status !== 'On Hold' || Boolean(clean(change.reason)))
  )
}
