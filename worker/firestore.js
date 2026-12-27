import { boardPath, decode, encode, previewFields } from '../server/showcase/store.js'

const oauth = 'https://oauth2.googleapis.com/token'
const url64 = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
const str64 = (obj) => url64(new TextEncoder().encode(JSON.stringify(obj)))

// No plain-text keys in files or client bundles. The private host stores a
// service credential as a runtime secret. Ask Google only for Datastore scope.
export function googleAccess(account, send = fetch) {
  let pending,
    cached,
    expires = 0
  async function obtain() {
    const now = Math.floor(Date.now() / 1000)
    const claims = {
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: oauth,
      iat: now - 15,
      exp: now + 3000,
    }
    const part = str64({ alg: 'RS256', typ: 'JWT', kid: account.private_key_id }) + '.' + str64(claims)
    const raw = account.private_key.replace(/-----[^-]+-----|\s+/g, '')
    const key = await crypto.subtle.importKey(
      'pkcs8',
      Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(part))
    const res = await send(oauth, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(18000),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: part + '.' + url64(new Uint8Array(signature)),
      }),
    })
    if (!res.ok) throw Error('Google authorization failed')
    const token = await res.json()
    if (!token.access_token) throw Error('Google authorization unavailable')
    cached = token.access_token
    expires = now + Math.min(3000, Number(token.expires_in) || 0) - 90
    return cached
  }
  return () => {
    if (cached && Date.now() / 1000 < expires) return Promise.resolve(cached)
    pending ??= obtain().finally(() => {
      pending = null
    })
    return pending
  }
}

export function restStore(project, access, send = fetch, path = boardPath) {
  if (
    !/^[a-z][a-z0-9-]{4,29}$/.test(project) ||
    !/^pharmarxShowcases\/(portal-v1|check-[\w-]{1,50})$/.test(path)
  )
    throw Error('Invalid test workspace')
  const endpoint =
    'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents/' + path
  async function call(params, fields) {
    const headers = { Authorization: 'Bearer ' + (await access()) }
    if (fields) headers['Content-Type'] = 'application/json'
    return send(endpoint + '?' + params.toString(), {
      method: fields ? 'PATCH' : 'GET',
      headers,
      body: fields ? JSON.stringify({ fields }) : undefined,
      signal: AbortSignal.timeout(16000),
      redirect: 'error',
    })
  }
  return {
    async read(partial = false) {
      const query = new URLSearchParams()
      if (partial) for (const key of previewFields) query.append('mask.fieldPaths', key)
      const res = await call(query)
      if (res.status === 404) return null
      if (!res.ok) throw Error('Firestore read failed ' + res.status)
      const { fields, updateTime } = await res.json()
      if (!fields || !updateTime) throw Error('Incomplete test workspace')
      const values = Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, v.stringValue ?? Number(v.integerValue)]),
      )
      return { board: decode(values, partial), stamp: updateTime }
    },
    async write(stamp, board) {
      const params = new URLSearchParams({ 'mask.fieldPaths': 'revision' })
      if (stamp) params.set('currentDocument.updateTime', stamp)
      else params.set('currentDocument.exists', 'false')
      const fields = Object.fromEntries(
        Object.entries(encode(board)).map(([k, v]) => [
          k,
          typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v },
        ]),
      )
      const res = await call(params, fields)
      if (!res.ok) {
        const error = await res.json().catch(() => null)
        if (
          ['FAILED_PRECONDITION', 'ALREADY_EXISTS', 'ABORTED', 'NOT_FOUND'].includes(
            error?.error?.status,
          )
        )
          return false
        throw Error('Firestore write failed ' + res.status)
      }
      const saved = await res.json()
      if (!saved.updateTime || Number(saved.fields?.revision?.integerValue) !== board.revision)
        throw Error('Write was not confirmed')
      return true
    },
  }
}
