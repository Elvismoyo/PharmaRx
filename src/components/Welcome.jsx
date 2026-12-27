import { useState } from 'react'
import { ClipboardList, Eye, EyeOff, Pill, ShieldCheck } from 'lucide-react'
import { roles } from '../model/workflow.js'
import { Brand } from './UI.jsx'

export default function Welcome({ onLogin, onRole }) {
  const [error, setError] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    setError('')
    setBusy(true)
    try {
      await onLogin(fields.get('email').trim(), fields.get('password'))
    } catch (e) {
      setError(
        e.code === 'auth/network-request-failed'
          ? 'Check your connection and try again.'
          : 'Sign-in failed. Check your email and password.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="welcome">
      <section>
        <div className="welcome-art">
          <Brand />
          <img src="./pharmacy.webp" alt="" width="1120" height="560" />
        </div>
        <div className="entry">
          <h1>{onRole ? 'Explore the demo' : 'Welcome back'}</h1>
          <p>
            {onRole
              ? 'Choose a role to continue with fictional records.'
              : 'Sign in to your pharmacy portal.'}
          </p>
          {onRole ? (
            Object.entries(roles).map(([role, name]) => {
              const Icon = { patient: Pill, tech: ClipboardList, pharmacist: ShieldCheck }[role]
              return (
                <button key={role} className="secondary role-entry" onClick={() => onRole(role)}>
                  <Icon size={18} />
                  Continue as {name}
                </button>
              )
            })
          ) : (
            <form onSubmit={submit} className="sign-in">
              <label>
                Email address
                <input type="email" autoComplete="username" name="email" required />
              </label>
              <label>
                Password
                <span className="password">
                  <input
                    type={show ? 'text' : 'password'}
                    name="password"
                    autoComplete="current-password"
                    required
                  />
                  <button
                    className="icon-btn"
                    type="button"
                    onClick={() => setShow(!show)}
                    aria-label={show ? 'Hide password' : 'Show password'}
                  >
                    {show ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </span>
              </label>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <button className="primary" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}
          <small>For demonstration only. Use fictional data.</small>
        </div>
      </section>
    </main>
  )
}
