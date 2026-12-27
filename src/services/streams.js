import {
  adjusted,
  source,
  onHand,
  patientStatus,
  possible,
  queueStatus,
  roleOf,
  tracked,
} from '../model/workflow.js'

export function scopes(profile) {
  if (profile.role === 'patient' && profile.uid)
    return { prescriptions: ['prescriptions', 'patientUid', profile.uid] }
  if (!profile.pharmacyId || !['tech', 'pharmacist'].includes(profile.role)) {
    throw Error('Your account needs a pharmacy assignment.')
  }
  const scoped = (name) => [name, 'pharmacyId', profile.pharmacyId]
  return {
    queue: scoped('refillRequests'),
    inventory: scoped('inventory'),
    ...(profile.role === 'pharmacist' && { prescriptions: scoped('prescriptions') }),
  }
}

export async function loadProfile(user, lookup, api) {
  const doc = await lookup(user.uid)
  const role = roleOf(doc?.role)
  if (!role) throw Error('No recognized portal role is assigned. Contact the demo administrator.')
  const pharmacyId = doc.pharmacyId || doc.defaultPharmacyId
  if (role !== 'patient' && !pharmacyId) throw Error('This account has no pharmacy assignment.')
  let patient = null
  let warning = ''
  if (role === 'patient') {
    try {
      const result = await api.patient()
      patient = result?.patient ?? result
    } catch {
      warning = 'Pharmacy details could not be loaded. Your prescription feed is separate.'
    }
  }
  return {
    uid: user.uid,
    email: user.email,
    role,
    warning,
    name: patient?.name || doc.name || user.displayName || user.email || 'there',
    pharmacyId: pharmacyId || patient?.pharmacyId,
    pharmacy: patient?.defaultPharmacy || (doc.pharmacyName && { name: doc.pharmacyName }),
  }
}

// Invalidate pending profile reads on every auth change, even if a previous
// user signs out while GET /patients/me is still in flight.
export function sessionWatcher(load, render) {
  let version = 0
  return {
    async change(user) {
      const ticket = ++version
      if (!user) return render({ phase: 'guest' })
      render({ phase: 'loading' })
      try {
        const { profile, listen } = await load(user)
        if (ticket === version) render({ phase: 'ready', user, profile, listen })
      } catch (error) {
        if (ticket === version) render({ phase: 'error', message: error.message })
      }
    },
    stop() {
      version++
    },
  }
}

export function createStreams(profile, listen, write, timeout = 12000) {
  const inputs = scopes(profile)
  const pending = new Map()
  let state = { loading: {}, errors: {}, prescriptions: [], inventory: [], queue: [] }
  for (const name of Object.keys(inputs)) state.loading[name] = true
  const current = (name, id) => state[name].find((row) => row.id === id)

  // Track each listener separately. A busy queue can emit several times
  // before the inventory listener has delivered even one snapshot.
  function subscribe(render) {
    let active = true
    const stops = Object.entries(inputs).map(([name, scope]) => {
      function receive(rows, failed = false) {
        if (!active) return
        state = {
          ...state,
          [name]: rows,
          loading: { ...state.loading, [name]: false },
          errors: { ...state.errors, [name]: failed },
        }
        for (const task of pending.values()) {
          if (task.name === name) task.observe(failed)
        }
        render()
      }
      return listen(scope, receive, () => receive([], true))
    })
    return () => {
      active = false
      for (const stop of stops) stop()
      for (const task of pending.values()) task.cancel()
    }
  }

  async function save(change) {
    const name = source[change.type]
    const row = current(name, change.id)
    const key = name + ':' + change.id
    if (pending.has(key) || !possible(profile, change, row))
      throw Error('This action is no longer available.')

    // The snapshot may beat the HTTP response or jump ahead to a later
    // state. Never let a stale optimistic badge cover the current record.
    let finish
    const changed = new Promise((resolve) => {
      finish = resolve
    })
    const task = {
      name,
      observe(failed) {
        const next = current(name, change.id)
        if (failed || !next) return finish(false)
        // Receiving an unrelated snapshot is not an acknowledgement. Treat
        // a conflicting update as unconfirmed, even when HTTP returned 200.
        if (name === 'inventory') {
          if (onHand(next) !== onHand(row)) finish(onHand(next) === adjusted(row, change.delta))
        } else if (name === 'prescriptions') {
          if (patientStatus(next.status) !== patientStatus(row.status)) finish(tracked(next))
        } else if (queueStatus(next.status) !== queueStatus(row.status)) {
          finish(queueStatus(next.status) === change.status)
        }
      },
      cancel() {
        finish(false)
      },
    }
    pending.set(key, task)
    let timer
    try {
      await write(change, row)
      timer = setTimeout(task.cancel, timeout)
      if (!(await changed)) throw Error('Update sent but unconfirmed. Refresh before retrying.')
    } finally {
      clearTimeout(timer)
      pending.delete(key)
    }
  }
  return { subscribe, getSnapshot: () => state, save }
}
