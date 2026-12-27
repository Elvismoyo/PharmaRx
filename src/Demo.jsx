import { useEffect, useState, useSyncExternalStore } from 'react'
import { liveApi, portal } from './services/live.js'
import Workspace from './Workspace.jsx'
import Welcome from './components/Welcome.jsx'
import Connection from './components/Connection.jsx'

const enabled = import.meta.env.VITE_APP_MODE !== 'demo'
const role = new URLSearchParams(location.search).get('live')
const startLive = enabled && ['patient', 'tech', 'pharmacist'].includes(role)

export default function Demo() {
  const [store] = useState(() =>
    portal(liveApi(import.meta.env.VITE_API_BASE_URL), startLive ? role : 'patient'),
  )
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { live, profile, data, generation, revision, pending } = state
  const [opening, setOpening] = useState(startLive)
  useEffect(() => {
    if (!enabled) return
    const stop = store.watch()
    if (startLive) void store.join(role).finally(() => setOpening(false))
    return stop
  }, [store])
  useEffect(() => {
    if (opening || !enabled) return
    const url = new URL(location.href)
    if (live) url.searchParams.set('live', state.role)
    else url.searchParams.delete('live')
    if (url.href !== location.href) history.replaceState(history.state, '', url)
  }, [live, state.role, opening])
  if (opening && !live && !state.error)
    return (
      <div className="screen" role="status">
        Opening live workspace…
      </div>
    )
  if (!profile) return <Welcome onRole={store.choose} />
  return (
    <Workspace
      key={[live, state.role, generation].join('-')}
      profile={profile}
      data={data}
      live={live}
      pending={pending}
      revision={revision}
      connection={enabled && <Connection state={state} store={store} />}
      save={(change) => store.save(change, revision)}
      onRole={store.choose}
      onSignOut={() => store.leave(null)}
      onReset={(seen) => store.save({ type: 'reset' }, seen)}
    />
  )
}
