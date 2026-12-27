import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth'
import { auth } from './firebase.js'
import { createApi } from './services/api.js'
import { createStreams, loadProfile, sessionWatcher } from './services/streams.js'
import Workspace from './Workspace.jsx'
import Welcome from './components/Welcome.jsx'
import { Loading } from './components/UI.jsx'

const api = (user) => createApi(auth, user, import.meta.env.VITE_API_BASE_URL)

// Guests only need Firebase Auth. Defer Firestore until we have a user.
async function loadAccount(user) {
  const { lookup, listen } = await import('./services/firestore.js')
  const profile = await loadProfile(user, lookup, api(user))
  return { profile, listen }
}

function Session({ profile, user, listen }) {
  const store = useMemo(() => createStreams(profile, listen, api(user).write), [profile, user, listen])
  const data = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return <Workspace profile={profile} data={data} save={store.save} onSignOut={() => signOut(auth)} />
}
export default function Connected() {
  const [session, setSession] = useState({ phase: 'loading' })
  useEffect(() => {
    const watcher = sessionWatcher(loadAccount, setSession)
    const stop = onAuthStateChanged(auth, watcher.change)
    return () => {
      watcher.stop()
      stop()
    }
  }, [])
  if (session.phase === 'loading') return <Loading />
  if (session.phase === 'guest') {
    return <Welcome onLogin={(email, password) => signInWithEmailAndPassword(auth, email, password)} />
  }
  if (session.phase === 'error') {
    return (
      <main className="screen">
        <h1>Unable to open your workspace</h1>
        <p role="alert">{session.message}</p>
        <button className="primary" onClick={() => signOut(auth)}>
          Sign out
        </button>
      </main>
    )
  }
  return (
    <Session
      key={session.profile.uid}
      user={session.user}
      profile={session.profile}
      listen={session.listen}
    />
  )
}
