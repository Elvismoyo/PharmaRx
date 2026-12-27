// Private showcase host. Hosting access is restricted to the owner. The
// separate Firebase deployment handles signed-in accounts via Express.
import { showcase } from '../server/showcase/api.js'
import { restStore, googleAccess } from './firestore.js'

const files = __ASSETS__
let database
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/api/')) {
      const error = (message, status) =>
        Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } })
      if (request.headers.get('sec-fetch-site') === 'cross-site')
        return error('Same-origin requests only.', 403)
      if (!path.startsWith('/api/showcase/')) return error('Unknown endpoint.', 404)
      try {
        if (!database) {
          const account = JSON.parse(env.PHARMARX_FIRESTORE_CREDENTIAL)
          database = restStore(account.project_id, googleAccess(account))
        }
        return await showcase(request, database)
      } catch {
        return error('The Firestore connection is unavailable.', 503)
      }
    }
    const key = path === '/' ? '/index.html' : path
    if (!Object.hasOwn(files, key)) return new Response('Not found', { status: 404 })
    const [type, data] = files[key]
    return new Response(
      Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
      {
        headers: {
          'Content-Type': type,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': key.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'private, no-cache',
        },
      },
    )
  },
}
