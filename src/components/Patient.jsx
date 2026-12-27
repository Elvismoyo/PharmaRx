import { useState } from 'react'
import {
  Check,
  CircleAlert,
  Clock3,
  FileText,
  MapPin,
  Phone,
  RefreshCw,
  ShoppingBag,
  Timer,
} from 'lucide-react'
import { canRefill, matches, patientStatus, rxNumber, tracked } from '../model/workflow.js'
import { Modal, Results, RxFacts, Status, Toolbar } from './UI.jsx'

const artwork = (
  <img className="shop" src="./pharmacy.webp" alt="" width="1120" height="560" fetchPriority="high" />
)

function MedArt({ rx }) {
  const type = rx.color || (rx.form?.toLowerCase() === 'capsule' ? 'orange' : 'violet')
  return (
    <span className={'med-art ' + type} aria-hidden="true">
      <i />
    </span>
  )
}

function Summary({ rx }) {
  return (
    <div className="summary">
      <h3>
        {rx.medicationName || 'Prescription'} <span>{rx.strength}</span>
      </h3>
      <p>
        {rx.form && (
          <>
            {rx.form}
            <span>·</span>
          </>
        )}
        {rxNumber(rx)}
      </p>
    </div>
  )
}

function PharmacyInfo({ pharmacy }) {
  return (
    <div className="pharmacy-info">
      <strong>{pharmacy.name || 'Pharmacy information unavailable'}</strong>
      {pharmacy.city && (
        <span>
          <MapPin />
          {pharmacy.city}
        </span>
      )}
      {pharmacy.hours && (
        <span>
          <Clock3 />
          {pharmacy.hours}
        </span>
      )}
      {pharmacy.phone && (
        <span>
          <Phone />
          {pharmacy.phone}
        </span>
      )}
    </div>
  )
}

function greeting(count, data) {
  if (data.loading?.prescriptions) return 'Checking your prescription status…'
  if (data.errors?.prescriptions) return 'Your prescription feed is unavailable.'
  if (!count) return 'Manage your prescriptions and track your refills.'
  return (
    <>
      You have{' '}
      <strong>
        {count} prescription{count === 1 ? '' : 's'}
      </strong>{' '}
      ready for pickup.
    </>
  )
}
function Hero({ profile, data, ready, open, navigate }) {
  const pickup = ready.length > 0
  return (
    <section className="hero">
      <div className="hero-text">
        <h1>Welcome back, {profile.name.trim().split(/\s+/)[0]}!</h1>
        <p>{greeting(ready.length, data)}</p>
        {pickup ? (
          <button
            className="primary"
            onClick={() => (ready.length === 1 ? open(ready[0]) : navigate('tracker'))}
          >
            <ShoppingBag size={18} />
            View pickup details
          </button>
        ) : (
          <button className="primary" onClick={() => navigate('pharmacy')}>
            <MapPin size={18} />
            View my pharmacy
          </button>
        )}
      </div>
      <div className="art" aria-hidden="true">
        <i />
        <i />
        <i />
        {artwork}
      </div>
    </section>
  )
}

function actionFor(rx) {
  if (canRefill(rx)) return ['Request refill', RefreshCw]
  const status = patientStatus(rx.status)
  if (status === 'Ready for Pickup') return ['Pickup details', ShoppingBag]
  if (status === 'On Hold') return ['View hold details', CircleAlert]
  if (tracked(rx)) return ['Track refill', Timer]
  return ['View details', FileText]
}

function Card({ rx, open, busy }) {
  const [text, Icon] = actionFor(rx)
  return (
    <article className="card">
      <div className="card-top">
        <MedArt rx={rx} />
        <Status value={patientStatus(rx.status)} />
      </div>
      <Summary rx={rx} />
      <RxFacts rx={rx} />
      <button
        className={canRefill(rx) ? 'primary' : 'secondary'}
        disabled={busy}
        aria-label={text + ' for ' + rx.medicationName + ' ' + (rx.strength || '')}
        onClick={() => open(rx)}
      >
        <Icon size={17} />
        {busy ? 'Sending…' : text}
      </button>
    </article>
  )
}

function Progress({ rx }) {
  const status = patientStatus(rx.status)
  if (status === 'On Hold')
    return <p className="warning">{rx.holdReason || 'Contact the pharmacy for an update.'}</p>
  const step = { 'Refill Requested': 0, 'In Progress': 1, Approved: 2, 'Ready for Pickup': 3 }[status]
  return (
    <ol className="progress" aria-label="Refill progress">
      {['Requested', 'In progress', 'Approved', 'Ready'].map((title, i) => (
        <li
          key={title}
          aria-current={step === i ? 'step' : undefined}
          className={step >= i ? 'reached' : ''}
        >
          <span>{step >= i && <Check size={12} strokeWidth={3} />}</span>
          {title}
        </li>
      ))}
    </ol>
  )
}

function RxDetails({ rx, pharmacy, busy, run, close }) {
  const [title] = actionFor(rx)
  const submitting = busy.includes('prescriptions:' + rx.id)
  const assigned =
    rx.pharmacyName && rx.pharmacyName !== pharmacy.name ? { name: rx.pharmacyName } : pharmacy
  async function submit() {
    // On failure we leave the record unchanged and expose the error notice
    // outside the native modal, where it can be read and dismissed.
    await run({ type: 'request', id: rx.id }, 'Refill requested for ' + rx.medicationName + '.')
    close()
  }
  return (
    <Modal title={title} close={close}>
      <div className="detail-med">
        <MedArt rx={rx} />
        <Summary rx={rx} />
      </div>
      <Status value={patientStatus(rx.status)} />
      <RxFacts rx={rx} full />
      {tracked(rx) && <Progress rx={rx} />}
      {(rx.description || rx.generalInfo) && <p>{rx.description || rx.generalInfo}</p>}
      {rx.status === 'Active' && Number(rx.refillsRemaining) === 0 && (
        <p className="warning">No refills remain. Contact your prescriber for a renewal.</p>
      )}
      <PharmacyInfo pharmacy={assigned} />
      {canRefill(rx) ? (
        <div className="actions">
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={submitting} onClick={submit}>
            {submitting ? 'Sending…' : 'Confirm refill'}
          </button>
        </div>
      ) : (
        <button className="secondary wide" onClick={close}>
          Done
        </button>
      )}
    </Modal>
  )
}

export default function Patient({ profile, data, page, navigate, run, busy }) {
  const [query, setQuery] = useState('')
  const [selected, select] = useState('All')
  const [id, setId] = useState(null)
  const records = data.prescriptions
  const active = records.find((rx) => rx.id === id)
  const ready = records.filter((rx) => patientStatus(rx.status) === 'Ready for Pickup')
  const pharmacy = profile.pharmacy || { name: records[0]?.pharmacyName || profile.pharmacyId }
  const home = page === 'rx'
  const list = home ? records : records.filter(tracked)
  const filters = [...new Set(list.map((rx) => patientStatus(rx.status)))]
  const filter = filters.includes(selected) ? selected : 'All'
  const filtered = list.filter(
    (rx) =>
      (filter === 'All' || patientStatus(rx.status) === filter) &&
      matches(
        query,
        rx.medicationName,
        rx.strength,
        rx.form,
        rxNumber(rx),
        [rx.medicationName, rx.strength].join(' '),
      ),
  )
  const clear =
    query || filter !== 'All'
      ? () => {
          setQuery('')
          select('All')
        }
      : undefined
  function open(rx) {
    setId(rx.id)
  }

  if (page === 'pharmacy')
    return (
      <section className="hero location">
        <div className="hero-text">
          <h1>My pharmacy</h1>
          <PharmacyInfo pharmacy={pharmacy} />
          <button className="primary" onClick={() => navigate('tracker')}>
            Track refills
            <Timer size={17} />
          </button>
        </div>
        <div className="art" aria-hidden="true">
          {artwork}
        </div>
      </section>
    )

  return (
    <>
      {home ? (
        <Hero {...{ profile, data, ready, open, navigate }} />
      ) : (
        <div className="page-title">
          <h1>Refill tracker</h1>
          <p>Follow your requests from submission to pickup.</p>
        </div>
      )}
      <Toolbar
        title={home ? 'My prescriptions' : 'Open requests'}
        query={query}
        setQuery={setQuery}
        filters={filters}
        active={filter}
        select={select}
        placeholder="Search medications…"
      />
      <Results data={data} name="prescriptions" clear={clear} empty={!filtered.length}>
        {home ? (
          <section className="card-grid" aria-label="Prescriptions">
            {filtered.map((rx) => (
              <Card key={rx.id} {...{ rx, open }} busy={busy.includes('prescriptions:' + rx.id)} />
            ))}
          </section>
        ) : (
          <div className="tracker">
            {filtered.map((rx) => (
              <article key={rx.id} className="track-item">
                <div className="detail-med">
                  <MedArt rx={rx} />
                  <Summary rx={rx} />
                </div>
                <Progress rx={rx} />
                <Status value={patientStatus(rx.status)} />
                <button
                  className="link"
                  onClick={() => open(rx)}
                  aria-label={'Details for ' + rx.medicationName}
                >
                  Details
                </button>
              </article>
            ))}
          </div>
        )}
      </Results>
      {active && <RxDetails {...{ rx: active, pharmacy, busy, run }} close={() => setId(null)} />}
    </>
  )
}
