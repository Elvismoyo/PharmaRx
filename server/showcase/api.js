import { applyDemo, people, seed, viewFor, holdReasons } from '../shared/demo.js'
import { roles } from '../shared/workflow.js'

// This API grants interchangeable *fictional* personas only. It never opens
// the real account collections. A session authorizes one role, never a role
// supplied in the mutation body. The account router uses Firebase ID tokens.
const channel = '/api/showcase'
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const reply = (value, status = 200) => Response.json(value, { status, headers })
const fail = (status, error) => reply({ error }, status)
const rolesList = Object.keys(roles)
const matches = (obj, keys) => Object.keys(obj).every((key) => keys.includes(key))
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

export function initialBoard() {
  return {
    version: 1,
    revision: 1,
    generation: 1,
    sessions: Object.fromEntries(rolesList.map((role) => [role, crypto.randomUUID()])),
    data: seed(),
    receipts: [],
  }
}

function project(board, role) {
  const profile = people[role]
  return {
    database: 'Firestore',
    revision: board.revision,
    generation: board.generation,
    profile,
    data: viewFor(board.data, profile),
  }
}

function command(method, path, input) {
  const only = (...fields) => matches(input, ['revision', 'requestId', ...fields])
  if (
    method === 'POST' &&
    path === '/reset' &&
    only('confirm') &&
    input.confirm === 'RESET_TEST_RECORDS'
  )
    return { type: 'reset' }
  if (
    method === 'POST' &&
    path === '/refills' &&
    only('rxId') &&
    typeof input.rxId === 'string' &&
    /^RX-\d{5}$/.test(input.rxId)
  )
    return { type: 'request', id: input.rxId }
  if (method !== 'PATCH') return
  const fill = path.match(/^\/refills\/([\w-]{1,70})\/status$/)
  if (
    fill &&
    only('status', 'holdReason') &&
    ['In Progress', 'Approved', 'On Hold', 'Done', 'Picked Up'].includes(input.status)
  ) {
    if (input.status === 'On Hold' ? !holdReasons.includes(input.holdReason) : Boolean(input.holdReason))
      return
    return { type: 'decision', id: fill[1], status: input.status, reason: input.holdReason || '' }
  }
  const stock = path.match(/^\/inventory\/(stock-\d+)$/)
  if (stock && only('delta') && [-50, 50].includes(input.delta))
    return { type: 'stock', id: stock[1], delta: input.delta }
}

export async function showcase(request, store) {
  const url = new URL(request.url)
  if (!url.pathname.startsWith(channel + '/')) return fail(404, 'Unknown route.')
  const path = url.pathname.slice(channel.length)
  const method = request.method
  const login = path === '/session' && method === 'POST'
  const reading = path === '/state' && method === 'GET'
  if (!reading && !['POST', 'PATCH'].includes(method)) return fail(405, 'Unsupported method.')
  const token = request.headers.get('X-PharmaRx-Session')
  if (!login && !uuid.test(token)) return fail(401, 'Connect to a test role first.')
  let body, change
  if (!reading) {
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
      return fail(415, 'Use JSON.')
    if (Number(request.headers.get('content-length')) > 2048) return fail(413, 'Request too large.')
    try {
      const raw = await request.text()
      if (raw.length > 2048) return fail(413, 'Request too large.')
      body = JSON.parse(raw)
    } catch {
      return fail(400, 'Invalid JSON.')
    }
    if (!body || Array.isArray(body) || typeof body !== 'object') return fail(400, 'Invalid input.')
    if (login) {
      if (!matches(body, ['role']) || !rolesList.includes(body.role))
        return fail(400, 'Choose a test role.')
    } else {
      change = command(method, path, body)
      if (
        !change ||
        typeof body.requestId !== 'string' ||
        !uuid.test(body.requestId) ||
        !Number.isSafeInteger(body.revision) ||
        body.revision < 1
      )
        return fail(400, 'Invalid change or missing version.')
    }
  }

  try {
    // A version-only read does not ship the entire board on every poll.
    const since = reading && url.searchParams.get('since')
    let snapshot = await store.read(Boolean(since))
    if (!snapshot && login) {
      const first = initialBoard()
      const created = await store.write(null, first)
      snapshot = created ? { board: first } : await store.read()
    }
    if (!snapshot) return fail(401, 'Reconnect to the test workspace.')
    if (login)
      return reply({
        ...project(snapshot.board, body.role),
        session: snapshot.board.sessions[body.role],
      })

    const role = rolesList.find((key) => snapshot.board.sessions[key] === token)
    if (!role) return fail(401, 'Reconnect to the test workspace.')
    if (reading) {
      if (since === String(snapshot.board.revision)) return new Response(null, { status: 204, headers })
      if (since) snapshot = await store.read()
      if (!snapshot || snapshot.board.sessions[role] !== token)
        return fail(401, 'Reconnect to the test workspace.')
      return reply(project(snapshot.board, role))
    }

    const board = snapshot.board
    if (change.type !== 'reset' && (change.type === 'request') !== (role === 'patient'))
      return fail(403, 'This action belongs to a different role.')
    if (role === 'tech' && ['Approved', 'On Hold'].includes(change.status))
      return fail(403, 'Pharmacist review is required.')

    const intent = JSON.stringify([role, body.revision, change])
    const receipt = board.receipts.find((entry) => entry.id === body.requestId)
    if (receipt)
      return receipt.intent === intent
        ? reply({ ...project(board, role), replay: true })
        : fail(409, 'This request ID has already been used.')
    const conflict = () => fail(409, 'Another window updated the workspace. Review the latest records.')
    if (body.revision !== board.revision) return conflict()

    const reset = change.type === 'reset'
    let data
    try {
      data = reset ? seed() : applyDemo(board.data, people[role], change)
    } catch (error) {
      return fail(422, error.message)
    }
    const next = {
      ...board,
      data,
      revision: board.revision + 1,
      generation: board.generation + Number(reset),
      receipts: [{ id: body.requestId, intent }, ...(reset ? [] : board.receipts.slice(0, 23))],
    }
    // Only one atomic replacement can win, including against a racing reset.
    // A retry with the same command ID can recover an interrupted response.
    if (!(await store.write(snapshot.stamp, next))) {
      const latest = await store.read()
      if (latest?.board.receipts.some((r) => r.id === body.requestId && r.intent === intent))
        return reply({ ...project(latest.board, role), replay: true })
      return conflict()
    }
    return reply(project(next, role))
  } catch {
    // Never echo Google request bodies, credentials, or patient data.
    return fail(503, 'Firestore is unavailable. Refresh to check the latest records before retrying.')
  }
}
