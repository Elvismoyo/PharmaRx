import process from 'node:process'
import express from 'express'
import cors from 'cors'
import { fileURLToPath } from 'node:url'
import { initializeApp, getApps, getApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { accountRouter, Problem } from './accounts.js'
import { showcase } from '../showcase/api.js'
import { adminStore } from '../showcase/store.js'

// This deployment is the public portfolio sandbox. Other projects stay
// closed unless explicitly enabled. A false value always overrides the default.
export function showcaseEnabled(project, override) {
  if (override === undefined) return project === 'pharmarx-e1519'
  return String(override).trim().toLowerCase() === 'true'
}

export function createApp({ db, auth, enableDemo = false, origins = [] }) {
  const app = express()
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' })
    const origin = req.get('origin')
    if (
      origin &&
      !origins.includes(origin) &&
      origin !== 'https://' + req.get('host') &&
      !(origin === 'http://' + req.get('host') && /^localhost:|^127\.0\.0\.1:/.test(req.get('host')))
    )
      return res.status(403).json({ error: 'Origin is not allowed.' })
    next()
  })
  app.use(
    cors({
      origin: true,
      methods: ['GET', 'PATCH', 'POST'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-PharmaRx-Session'],
    }),
  )
  app.use(express.json({ limit: '4kb' }))
  app.get(['/health', '/api/health'], (_req, res) =>
    res.json({ status: 'ok', service: 'pharmarx-server', showcase: enableDemo }),
  )

  // Reset belongs to the isolated showcase only. This adapter and the
  // private host run exactly the same request and projection code.
  app.use('/api/showcase', async (req, res) => {
    if (!enableDemo) return res.status(404).json({ error: 'Live demo is disabled on this server.' })
    const headers = new Headers()
    for (const name of ['content-type', 'x-pharmarx-session'])
      if (req.get(name)) headers.set(name, req.get(name))
    const request = new Request('https://internal.invalid' + req.originalUrl, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body),
    })
    const result = await showcase(request, adminStore(db))
    res
      .status(result.status)
      .set(Object.fromEntries(result.headers))
      .end(await result.text())
  })
  app.use('/api', accountRouter(db, auth))
  app.use((_req, res) => res.status(404).json({ error: 'Unknown endpoint.' }))
  app.use((err, _req, res, _next) => {
    if (res.headersSent) return _next(err)
    if (err instanceof Problem) return res.status(err.status).json({ error: err.message })
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large')
      return res.status(err.status).json({ error: 'Check the JSON body.' })
    res.status(503).json({ error: 'Server unavailable. Check the record before retrying.' })
  })
  return app
}

const firebase = getApps().length ? getApp() : initializeApp()
const project =
  process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || firebase.options.projectId
const app = createApp({
  db: getFirestore(firebase),
  auth: getAuth(firebase),
  enableDemo: showcaseEnabled(project, process.env.PHARMARX_SHOWCASE),
  origins: [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
    ...(project ? ['https://' + project + '.web.app', 'https://' + project + '.firebaseapp.com'] : []),
    process.env.CLIENT_URL,
  ].filter(Boolean),
})
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4000)
  app.listen(port, '127.0.0.1', () => console.log('PharmaRx API listening on http://127.0.0.1:' + port))
}
export default app
