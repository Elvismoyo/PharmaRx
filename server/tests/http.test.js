import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp, showcaseEnabled } from '../src/server.js'

test('no live/reset endpoints by default and no anonymous account access', async (t) => {
  const app = createApp({
    db: {},
    auth: {
      verifyIdToken: async () => {
        throw Error('rejected')
      },
    },
  })
  const http = app.listen(0, '127.0.0.1')
  await once(http, 'listening')
  t.after(() => http.close())
  const url = 'http://127.0.0.1:' + http.address().port + '/api/'
  const check = async (path, status, opts = {}) =>
    assert.equal((await fetch(url + path, opts)).status, status)
  await check('health', 200)
  await check('showcase/reset', 404, { method: 'POST' })
  await check('patients/me', 401)
  await check('patients/me', 401, { headers: { Authorization: 'Bearer rejected' } })
  await check('refills', 401, { method: 'POST' })
  await check('inventory/rx', 401, { method: 'PATCH' })
  await check('showcase/session', 403, { method: 'POST', headers: { Origin: 'https://other.example' } })
  await check('refills', 400, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  })
})

test('only the specified portfolio project defaults to a live demo', () => {
  assert.equal(showcaseEnabled('pharmarx-e1519'), true)
  assert.equal(showcaseEnabled('another-project'), false)
  assert.equal(showcaseEnabled(undefined), false)
  assert.equal(showcaseEnabled('pharmarx-e1519', 'false'), false)
  assert.equal(showcaseEnabled('pharmarx-e1519', 'typo'), false)
  assert.equal(showcaseEnabled('isolated-sandbox', ' TRUE '), true)
})
