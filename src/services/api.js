import { onHand, queueStatus } from '../model/workflow.js'

// Bind the token to the account that loaded the workspace. An in-flight
// token request can finish after sign-out or an account switch.
export function createApi(auth, user, base = '', send = fetch) {
  async function request(path, method = 'GET', body) {
    const token = await user.getIdToken()
    if (auth.currentUser?.uid !== user.uid) throw Error('Account changed. Please sign in again.')
    const response = await send(base.replace(/\/+$/, '') + '/api/' + path, {
      method,
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      // A network failure can occur after a write reached the server.
      throw Error('Connection interrupted. Check the record before retrying.')
    })
    if (!response.ok) {
      if (response.status === 409) throw Error('This record changed. Check its current status.')
      if (response.status === 403) throw Error('Your account cannot perform this action.')
      throw Error('Request failed (' + response.status + '). Check the record before retrying.')
    }
    if (response.status === 204) return null
    // A missing API rewrite can send index.html with HTTP 200. Treat that
    // as a configuration error instead of confirming a write that never ran.
    try {
      return await response.json()
    } catch {
      throw Error('Expected JSON from the pharmacy API. Check the API address and Hosting rewrite.')
    }
  }
  return {
    patient: () => request('patients/me'),
    write(change, row) {
      const id = encodeURIComponent(change.id)
      if (change.type === 'request') return request('refills', 'POST', { rxId: change.id })
      if (change.type === 'decision') {
        return request('refills/' + id + '/status', 'PATCH', {
          status: change.status,
          expectedStatus: queueStatus(row.status),
          holdReason: change.status === 'On Hold' ? change.reason.trim() : '',
        })
      }
      if (change.type === 'stock') {
        return request('inventory/' + id, 'PATCH', { delta: change.delta, expectedUnits: onHand(row) })
      }
      throw Error('Unknown action.')
    },
  }
}
