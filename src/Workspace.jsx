import { useCallback, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { source } from './model/workflow.js'
import { Modal, Notice } from './components/UI.jsx'
import Navigation from './components/Navigation.jsx'
import Patient from './components/Patient.jsx'
import Staff from './components/Staff.jsx'

export default function Workspace({
  profile,
  data,
  save,
  onRole,
  onReset,
  onSignOut,
  connection,
  live,
  pending,
  revision,
}) {
  const patient = profile.role === 'patient'
  const [page, setPage] = useState(patient ? 'rx' : 'queue')
  const [notice, setNotice] = useState(null)
  const [reset, setReset] = useState(null)
  const [problem, setProblem] = useState('')
  function confirmReset() {
    if (pending) return
    setProblem('')
    setReset({ revision })
  }
  async function restore() {
    try {
      await onReset(reset.revision)
    } catch (error) {
      setProblem(error.message)
    }
  }
  const locks = useRef(new Set())
  const [busy, setBusy] = useState([])
  const dismiss = useCallback(() => setNotice(null), [])

  function navigate(next) {
    setPage(next)
    window.scrollTo(0, 0)
  }

  // A synchronous lock catches double taps before React paints the disabled
  // button. Other records can still be updated independently.
  async function run(change, text) {
    const key = source[change.type] + ':' + change.id
    if (locks.current.has(key)) return false
    locks.current.add(key)
    setBusy([...locks.current])
    dismiss()
    try {
      await save(change)
      setNotice({ text })
      return true
    } catch (error) {
      setNotice({ text: error.message, error: true })
      return false
    } finally {
      locks.current.delete(key)
      setBusy([...locks.current])
    }
  }
  async function signOut() {
    try {
      await onSignOut()
    } catch {
      setNotice({ error: true, text: 'Could not sign out. Check your connection and retry.' })
    }
  }
  const props = { profile, data, page, busy, navigate, run }
  return (
    <>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <Navigation
        {...props}
        onRole={onRole}
        onSignOut={signOut}
        live={live}
        pending={pending}
        onReset={confirmReset}
      />
      <main className="wrap workspace" id="content" tabIndex={-1}>
        {connection}
        {profile.warning && (
          <p className="warning" role="alert">
            {profile.warning}
          </p>
        )}
        {patient ? <Patient key={page} {...props} /> : <Staff key={page} {...props} />}
      </main>
      <footer className="wrap">
        <span>Demo only · Use fictional records</span>
        {onReset && (
          <button className="link" disabled={!!pending} onClick={confirmReset}>
            <RotateCcw size={15} /> {live ? 'Reset shared demo' : 'Reset demo'}
          </button>
        )}
      </footer>
      {reset && (
        <Modal
          title={live ? 'Reset the shared demo?' : 'Reset demo?'}
          close={() => !pending && setReset(null)}
        >
          <p>
            {live
              ? 'All connected users will see the original fictional prescriptions, queue and stock. Your local demo and signed-in accounts stay unchanged.'
              : 'This restores the original fictional records for all three roles in this tab.'}
          </p>
          {problem && (
            <p className="warning" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <button className="secondary" disabled={!!pending} onClick={() => setReset(null)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!!pending || revision !== reset.revision}
              onClick={restore}
            >
              {pending ? 'Resetting…' : live ? 'Reset for everyone' : 'Reset demo'}
            </button>
          </div>
          {revision !== reset.revision && (
            <p role="alert">Records changed. Close and review before resetting.</p>
          )}
        </Modal>
      )}
      <Notice item={notice} dismiss={dismiss} />
    </>
  )
}
