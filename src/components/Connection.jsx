import { Cloud, Database, ExternalLink, Laptop, LoaderCircle, RefreshCw, Unplug } from 'lucide-react'
import { roles } from '../model/workflow.js'

export default function Connection({ store, state }) {
  const { live, stale, error, pending, role } = state
  const Icon = pending ? LoaderCircle : live ? Database : Laptop
  const label =
    pending === 'connect'
      ? 'Connecting…'
      : pending
        ? 'Saving…'
        : !live
          ? 'Local demo'
          : stale
            ? 'Sync paused'
            : 'Live · Firestore'
  return (
    <section
      className={'connection' + (live ? ' connected' : '') + (stale ? ' interrupted' : '')}
      aria-label="Demo connection"
    >
      <div className="connection-line">
        <div className="mode" role="status">
          <Icon className={pending ? 'progress-icon' : ''} size={17} />
          <strong>{label}</strong>
        </div>
        {live ? (
          <div className="launch-role">
            <span>Open in a new tab</span>
            {Object.entries(roles)
              .filter(([key]) => key !== role)
              .map(([key, name]) => (
                <a key={key} href={'?live=' + key} target="_blank" rel="noopener noreferrer">
                  {name} <ExternalLink size={14} />
                </a>
              ))}
          </div>
        ) : (
          <span className="connect-help">
            Try a refill here or connect to share test records across tabs.
          </span>
        )}
        <button
          type="button"
          className="connect-toggle"
          disabled={!!pending}
          onClick={() => (live ? store.leave() : store.join())}
        >
          {live ? (
            <>
              <Unplug size={16} /> Disconnect
            </>
          ) : (
            <>
              <Cloud size={17} /> Connect live
            </>
          )}
        </button>
      </div>
      {error && (
        <div className="sync-warning" role="alert">
          <span>
            {error}{' '}
            {live
              ? stale
                ? 'Changes are paused until you reconnect.'
                : 'Your previous role is still open.'
              : 'You’re still in the local demo.'}
          </span>
          {stale && (
            <button className="link" disabled={!!pending} onClick={() => store.join()}>
              <RefreshCw size={16} /> Reconnect
            </button>
          )}
        </div>
      )}
    </section>
  )
}
