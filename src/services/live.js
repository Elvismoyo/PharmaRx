import { applyDemo, people, seed, viewFor } from '../model/demo.js'

// The browser never receives service credentials. This header only selects
// one fictional persona in the isolated test workspace.
export function liveApi(base = '', send = fetch) {
  const prefix = base.replace(/\/+$/, '') + '/api/showcase/'
  async function request(path, session, method = 'GET', body) {
    const result = await send(prefix + path, {
      method,
      cache: 'no-store',
      signal: AbortSignal.timeout(40000),
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(session && { 'X-PharmaRx-Session': session }),
      },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw Error('Cannot reach the server. Check your connection.')
    })
    if (result.status === 204 && method === 'GET') return null
    const payload = await result.json().catch(() => null)
    if (!result.ok) {
      const message = payload?.error || 'The pharmacy server is unavailable.'
      throw Object.assign(Error(message), { status: result.status })
    }
    if (
      payload?.database !== 'Firestore' ||
      !Number.isSafeInteger(payload.revision) ||
      !Number.isSafeInteger(payload.generation) ||
      !Object.hasOwn(people, payload.profile?.role) ||
      !payload.data ||
      (path === 'session' && !payload.session)
    )
      throw Error('The server did not return a valid Firestore workspace. Check the API address.')
    return payload
  }
  return {
    join: (role) => request('session', null, 'POST', { role }),
    read: (session, revision) => request('state?since=' + revision, session),
    write(session, revision, change) {
      const meta = { revision, requestId: crypto.randomUUID() }
      const id = encodeURIComponent(change.id)
      if (change.type === 'request')
        return request('refills', session, 'POST', { ...meta, rxId: change.id })
      if (change.type === 'decision')
        return request('refills/' + id + '/status', session, 'PATCH', {
          ...meta,
          status: change.status,
          holdReason: change.status === 'On Hold' ? change.reason : '',
        })
      if (change.type === 'stock')
        return request('inventory/' + id, session, 'PATCH', { ...meta, delta: change.delta })
      if (change.type === 'reset')
        return request('reset', session, 'POST', { ...meta, confirm: 'RESET_TEST_RECORDS' })
      throw Error('Unknown change.')
    },
  }
}

export function portal(api, initialRole = 'patient') {
  let local = seed(),
    localGeneration = 1
  let token,
    epoch = 0,
    readTicket,
    failures = 0
  let channel,
    timer,
    queued = false
  const listeners = new Set()
  function offline(role) {
    const profile = people[role]
    return {
      live: false,
      role,
      profile,
      data: profile && viewFor(local, profile),
      generation: localGeneration,
      revision: 0,
      stale: false,
      error: '',
      pending: '',
    }
  }
  let state = offline(initialRole)
  function set(delta) {
    state = { ...state, ...delta }
    listeners.forEach((fn) => fn())
  }
  function snapshot(payload, role) {
    if (payload.profile.role !== role || (state.live && payload.revision < state.revision))
      throw Error('The server returned an unexpected workspace. Please reconnect.')
    failures = 0
    return {
      role,
      live: true,
      profile: payload.profile,
      data: payload.data,
      revision: payload.revision,
      generation: payload.generation,
      stale: false,
      error: '',
    }
  }
  function invalidate() {
    epoch++
    readTicket = null
    queued = false
    clearTimeout(timer)
  }
  function schedule() {
    clearTimeout(timer)
    if (!channel || !state.live || state.pending || document.hidden) return
    timer = setTimeout(refresh, queued ? 0 : Math.min(4000 * 2 ** failures, 32000))
    queued = false
  }
  async function join(role = state.role) {
    if (state.pending) return
    invalidate()
    set({ pending: 'connect', error: '' })
    try {
      const payload = await api.join(role)
      const next = snapshot(payload, role)
      token = payload.session
      set({ ...next, pending: '' })
    } catch (error) {
      set({ pending: '', error: error.message })
    } finally {
      schedule()
    }
  }
  function leave(role = state.role) {
    if (state.pending) return
    invalidate()
    token = null
    set(offline(role))
  }
  async function refresh() {
    if (!state.live || (channel && document.hidden)) return
    if (state.pending || readTicket) {
      queued = true
      return
    }
    clearTimeout(timer)
    const mine = epoch
    readTicket = mine + 1
    try {
      const data = await api.read(token, state.revision)
      // A slower poll must never bring back an old role or undo a reset.
      if (epoch !== mine) return
      failures = 0
      if (data) set(snapshot(data, state.role))
      else if (state.stale) set({ error: '', stale: false })
    } catch (error) {
      if (epoch !== mine) return
      failures++
      set({ error: error.message, stale: true })
    } finally {
      if (epoch === mine) {
        readTicket = null
        schedule()
      }
    }
  }
  async function save(change, seen = state.revision) {
    if (state.pending) throw Error('Finish the current change first.')
    if (!state.live) {
      if (change.type === 'reset') {
        local = seed()
        localGeneration++
      } else local = applyDemo(local, state.profile, change)
      set(offline(state.role))
      return
    }
    if (state.stale) throw Error('Refresh the workspace before making changes.')
    if (seen !== state.revision) throw Error('These records have changed. Review them and try again.')
    invalidate()
    set({ pending: change.type, error: '' })
    try {
      const saved = await api.write(token, seen, change)
      set({ ...snapshot(saved, state.role), pending: '' })
      // Send a revision hint only. Re-read the correct projection in each tab.
      channel?.postMessage?.(saved.revision)
    } catch (error) {
      const stale = !error.status || [401, 409].includes(error.status) || error.status >= 500
      set({ pending: '', stale, error: stale ? error.message : '' })
      if (stale) void refresh()
      throw error
    } finally {
      schedule()
    }
  }
  function watch() {
    try {
      channel = new BroadcastChannel('pharmarx-showcase-v1')
    } catch {
      channel = {}
    }
    channel.onmessage = ({ data }) => {
      if (data > state.revision) void refresh()
    }
    const visibility = () => (document.hidden ? clearTimeout(timer) : refresh())
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('focus', refresh)
    window.addEventListener('online', refresh)
    schedule()
    return () => {
      clearTimeout(timer)
      channel.close?.()
      channel = null
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('focus', refresh)
      window.removeEventListener('online', refresh)
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    join,
    leave,
    refresh,
    save,
    watch,
    choose: (role) => (state.live ? join(role) : leave(role)),
  }
}
