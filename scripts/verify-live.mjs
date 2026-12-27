import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { liveApi } from '../src/services/live.js'

export const projectId = 'pharmarx-e1519'
export const site = 'https://' + projectId + '.web.app'

// Check the same routes and X-PharmaRx-Session header as Connect live.
// Never print a session, submit a refill or reset another visitor's records.
export async function verify(origin = site) {
  const send = (url, options) =>
    fetch(url, {
      ...options,
      headers: { ...options.headers, Origin: origin },
      redirect: 'error',
    })
  const health = await send(origin + '/api/health', {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  const info = await health.json().catch(() => null)
  if (!health.ok || info?.service !== 'pharmarx-server')
    throw Error('Hosting did not return the PharmaRx API. Check the /api/** rewrite and project.')
  if (info.showcase !== true) throw Error('The deployed api function still has the showcase disabled.')
  const api = liveApi(origin, send)
  for (const role of ['patient', 'tech', 'pharmacist']) {
    const session = await api.join(role)
    if (session.profile.role !== role) throw Error('Unexpected session role.')
    const data = await api.read(session.session, session.revision)
    if (data && (data.profile.role !== role || data.revision < session.revision))
      throw Error('Invalid role refresh.')
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await verify()
    console.log('Connected to Firestore through Firebase Hosting for all three demo roles.')
  } catch (error) {
    console.error('Connection check failed.', error.message)
    process.exitCode = 1
  }
}
