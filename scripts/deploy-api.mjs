import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { mkdtemp, copyFile, mkdir, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { projectId, site, verify } from './verify-live.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const checkOnly = process.argv[2] === '--check'
const major = Number(process.versions.node.split('.')[0])
if (major < 22) throw Error('Use Node 22 or 24 for this project.')
if (process.argv.slice(2).some((arg) => arg !== '--check')) throw Error('Supported option: --check')
const cwd = await mkdtemp(join(tmpdir(), 'pharmarx-api-'))
const run = (file, args, env = {}) => {
  const result = spawnSync(file, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(file + ' failed. Review the message above.')
}

try {
  // Only stage the API. Never copy private keys, local settings, dependencies
  // or the frontend from the developer's machine into a cloud deployment.
  const files = [
    'package.json',
    'package-lock.json',
    'index.js',
    'src/server.js',
    'src/accounts.js',
    'shared/demo.js',
    'shared/workflow.js',
    'showcase/api.js',
    'showcase/store.js',
  ]
  for (const file of files) {
    const dest = join(cwd, 'server', file)
    await mkdir(dirname(dest), { recursive: true })
    await copyFile(join(root, 'server', file), dest)
  }
  const { functions } = JSON.parse(await readFile(join(root, 'firebase.json'), 'utf8'))
  await writeFile(join(cwd, 'firebase.json'), JSON.stringify({ functions }))
  await writeFile(join(cwd, 'server', '.env.' + projectId), 'PHARMARX_SHOWCASE=true\n')
  console.log(
    'Preparing only functions:api for ' + projectId + '. Hosting, rules and account data stay in place.',
  )
  run('npm', [
    'ci',
    '--prefix',
    'server',
    '--no-fund',
    '--no-audit',
    '--prefer-offline',
    '--ignore-scripts',
  ])
  run(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import {api} from './server/index.js'
    if(typeof api!=='function') throw Error('Firebase HTTP export is missing.')
    const {showcaseEnabled}=await import('./server/src/server.js')
    if(!showcaseEnabled(process.env.GCLOUD_PROJECT, process.env.PHARMARX_SHOWCASE)) throw Error('Showcase flag failed.')
  `,
    ],
    { GCLOUD_PROJECT: projectId, PHARMARX_SHOWCASE: 'true' },
  )
  if (checkOnly) {
    console.log('API staging checks passed. No deployment requested.')
  } else {
    const cli = spawnSync('firebase', ['--version'], { cwd, stdio: 'ignore' })
    const command = ['deploy', '--project', projectId, '--only', 'functions:api']
    if (cli.error?.code === 'ENOENT') run('npx', ['--yes', 'firebase-tools', ...command])
    else run('firebase', command)
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        await verify()
        console.log(
          'Verified all three roles through Firestore. Open ' + site + ' and click Connect live.',
        )
        break
      } catch (error) {
        if (attempt === 3)
          throw Error(
            'Deployment completed but verification failed. ' +
              error.message +
              ' Run npm run verify:live to recheck.',
            { cause: error },
          )
        await delay(3000 * (attempt + 1))
      }
    }
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await rm(cwd, { recursive: true, force: true })
}
