// Optional one-process dev setup. Vite passes requests to the same Express
// app as Cloud Functions. Only start a JAR explicitly selected by its owner.
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'

export async function attachEmulator(vite, jar) {
  await access(jar)
  if (
    await fetch('http://127.0.0.1:8180', { signal: AbortSignal.timeout(500) }).then(
      () => true,
      () => false,
    )
  )
    throw Error('Stop the service already using port 8180 and try again.')
  const project = 'demo-pharmarx'
  const host = '127.0.0.1:8180'
  const env = process.env
  env.FIRESTORE_EMULATOR_HOST = host
  env.GCLOUD_PROJECT = project
  env.PHARMARX_SHOWCASE = 'true'
  const proc = spawn(
    'java',
    [
      '-jar',
      jar,
      '--host',
      '127.0.0.1',
      '--port',
      '8180',
      '--project_id',
      project,
      '--rules',
      'firestore.rules',
    ],
    { stdio: 'inherit' },
  )
  const close = () => proc.kill()
  process.once('exit', close)
  vite.httpServer.once('close', close)
  let failed
  proc.on('error', (err) => {
    failed = err
  })
  for (let i = 0; i < 60; i++) {
    if (failed || proc.exitCode != null)
      throw failed || Error('The local Firestore emulator could not start.')
    await pause(250)
    if (
      await fetch('http://' + host, { signal: AbortSignal.timeout(500) }).then(
        (r) => r.ok,
        () => false,
      )
    ) {
      const app = (await import('./src/server.js')).default
      // Serve only the fictional API through this local development shortcut.
      vite.middlewares.use((req, res, next) => {
        if (req.url.startsWith('/api/showcase/') || req.url === '/api/health') {
          app(req, res)
        } else next()
      })
      return
    }
  }
  close()
  throw Error('Timed out waiting for Firestore on ' + host)
}
