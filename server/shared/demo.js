import { adjusted, possible, queueStatus, source, shelfFor, onHand } from './workflow.js'

// Shared, deterministic domain model. The browser can run it locally. The
// live server always reads its own version and validates the command again.
export const pharmacy = {
  id: 'demo-01',
  name: 'Parkview Pharmacy',
  city: 'Ridgewood, NY',
  hours: 'Mon–Sat, 9 AM – 7 PM',
  phone: '(718) 555-0142',
}
export const people = {
  patient: {
    uid: 'p1',
    name: 'Alex Morgan',
    email: 'alex@example.test',
    role: 'patient',
    pharmacyId: pharmacy.id,
    pharmacy,
  },
  tech: {
    uid: 't1',
    name: 'Sam Rivera',
    email: 'sam@example.test',
    role: 'tech',
    pharmacyId: pharmacy.id,
    pharmacy,
  },
  pharmacist: {
    uid: 'r1',
    name: 'Jordan Lee',
    email: 'jordan@example.test',
    role: 'pharmacist',
    pharmacyId: pharmacy.id,
    pharmacy,
  },
}
export function seed() {
  const inventory = [
    ['Atorvastatin', '20 mg', 'Tablet', 180, 'violet'],
    ['Amoxicillin', '500 mg', 'Capsule', 90, 'orange'],
    ['Metformin', '500 mg', 'Tablet', 230, 'blue'],
    ['Lisinopril', '10 mg', 'Tablet', 45, 'mint'],
    ['Omeprazole', '20 mg', 'Capsule', 180, 'pink'],
    ['Cetirizine', '10 mg', 'Tablet', 55, 'yellow'],
    ['Metformin', '850 mg', 'Tablet', 80, 'blue'],
  ].map(([medicationName, strength, form, unitsOnHand, color], i) => ({
    id: 'stock-' + i,
    pharmacyId: pharmacy.id,
    ndc: '00000-100' + i + '-00',
    medicationName,
    strength,
    form,
    unitsOnHand,
    reorderThreshold: 60,
    color,
  }))
  const names = [people.patient.name, 'Mia Chen', 'Leo Ortiz', 'Nora Evans', 'Sami Khan']
  const prescriptions = [
    [0, 0, 30, 3, 'Active', '2026-12-02'],
    [0, 1, 21, 0, 'Ready for Pickup', '2026-12-21'],
    [0, 2, 60, 2, 'In Progress', '2026-11-25'],
    [0, 3, 30, 1, 'Active', '2026-12-06'],
    [0, 4, 30, 2, 'On Hold', '2026-11-21'],
    [0, 5, 30, 0, 'Active', '2026-12-10'],
    [1, 6, 30, 2, 'Refill Requested', '2026-11-22'],
    [2, 3, 30, 1, 'Approved', '2026-11-24'],
    [3, 0, 30, 0, 'Picked Up', '2026-12-20'],
    [4, 4, 30, 3, 'Refill Requested', '2026-11-27'],
    [2, 5, 30, 0, 'Active', '2026-11-11'],
  ].map(([person, med, quantity, refillsRemaining, status, lastFilled], i) => {
    const { id, medicationName, strength, form, color, ndc } = inventory[med]
    return {
      id: 'RX-' + (10428 + i),
      inventoryId: id,
      medicationName,
      strength,
      form,
      color,
      ndc,
      quantity,
      refillsRemaining,
      status,
      lastFilled,
      pharmacyId: pharmacy.id,
      pharmacyName: pharmacy.name,
      patientUid: 'p' + (person + 1),
      patientName: names[person],
      patientEmail: person === 0 ? people.patient.email : 'sample' + person + '@example.test',
      holdReason: status === 'On Hold' ? 'Waiting for insurance confirmation' : '',
    }
  })
  const queue = [6, 2, 7, 1, 4, 9, 8].map((index, i) => ({
    ...prescriptions[index],
    id: 'q' + index,
    rxId: prescriptions[index].id,
    status: queueStatus(prescriptions[index].status),
    stockApplied: ['Ready for Pickup', 'Picked Up'].includes(prescriptions[index].status),
    requestedAt: '2026-12-' + (22 - i),
  }))
  return { prescriptions, inventory, queue }
}

// Project the minimum view before data crosses the network.
export function viewFor(data, profile) {
  if (profile.role === 'patient') {
    return { prescriptions: data.prescriptions.filter((rx) => rx.patientUid === profile.uid) }
  }
  const local = (item) => item.pharmacyId === profile.pharmacyId
  return {
    queue: data.queue.filter(local).map((item) => {
      const copy = { ...item }
      delete copy.patientEmail
      return copy
    }),
    inventory: data.inventory.filter(local),
    prescriptions: profile.role === 'pharmacist' ? data.prescriptions.filter(local) : [],
  }
}
export const holdReasons = [
  'Waiting for insurance confirmation',
  'Waiting for prescriber response',
  'Waiting for stock',
]

export function applyDemo(data, profile, change, now = new Date().toISOString()) {
  const rows = data[source[change.type]]
  const record = rows?.find((item) => item.id === change.id)
  if (!possible(profile, change, record)) throw Error('This action is no longer available.')
  if (change.type === 'stock') {
    const unitsOnHand = adjusted(record, change.delta)
    return {
      ...data,
      inventory: rows.map((row) => (row.id === record.id ? { ...row, unitsOnHand } : row)),
    }
  }
  if (change.type === 'request') {
    if (data.queue.some((row) => row.rxId === record.id && row.status !== 'Picked Up'))
      throw Error('This prescription already has an open request.')
    const request = {
      ...record,
      rxId: record.id,
      // A prescription can be requested more than once, but only after pickup.
      id: 'fill-' + record.id + '-' + record.refillsRemaining,
      requestedAt: now,
      status: 'Pending',
      stockApplied: false,
    }
    return {
      ...data,
      queue: [request, ...data.queue],
      prescriptions: rows.map((row) =>
        row.id === record.id ? { ...row, status: 'Refill Requested' } : row,
      ),
    }
  }

  const { status } = change
  const holdReason = status === 'On Hold' ? change.reason.trim() : ''
  if (holdReason && !holdReasons.includes(holdReason)) throw Error('Select a listed hold reason.')
  const parent = data.prescriptions.find((rx) => rx.id === record.rxId)
  if (!parent || parent.patientUid !== record.patientUid || parent.pharmacyId !== profile.pharmacyId)
    throw Error('The prescription no longer matches the queue.')
  const next = { ...parent, status: status === 'Done' ? 'Ready for Pickup' : status, holdReason }
  const request = { ...record, status, holdReason, updatedAt: now }
  let inventory = data.inventory
  // Preparing the fill reserves stock once. A hold followed by a second
  // approval must not deduct it again. The refill count changes at pickup.
  if (status === 'Done' && !record.stockApplied) {
    const item = shelfFor(parent, inventory)
    if (!item || onHand(item) === null || onHand(item) < parent.quantity)
      throw Error('Not enough matching stock. Restock or ask the pharmacist to place a hold.')
    inventory = inventory.map((row) =>
      row.id === item.id ? { ...row, unitsOnHand: onHand(item) - parent.quantity } : row,
    )
    request.stockApplied = true
    next.lastFilled = now.slice(0, 10)
  }
  if (status === 'Picked Up') {
    next.refillsRemaining = Math.max(0, parent.refillsRemaining - 1)
    next.status = next.refillsRemaining ? 'Active' : 'Picked Up'
    request.refillsRemaining = next.refillsRemaining
    request.pickedUpAt = now
    request.pickedUpBy = profile.uid
  }
  return {
    inventory,
    queue: data.queue.map((row) => (row.id === request.id ? request : row)),
    prescriptions: data.prescriptions.map((rx) => (rx.id === next.id ? next : rx)),
  }
}
