import { onRequest } from 'firebase-functions/v2/https'
import app from './src/server.js'

export const api = onRequest(
  {
    region: 'us-central1',
    memory: '256MiB',
    timeoutSeconds: 30,
  },
  app,
)
