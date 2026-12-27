import { holdReasons as reasons } from '../model/demo.js'
import { useState } from 'react'
import { Check, ChevronDown, Minus, Pause, Plus, Users } from 'lucide-react'
import {
  decisions,
  displayDate,
  groupPatients,
  low,
  matches,
  onHand,
  patientStatus,
  queueStatus,
  rxNumber,
  shelfFor,
  stages,
  threshold,
} from '../model/workflow.js'
import { Facts, Modal, Results, RxFacts, Status, Toolbar } from './UI.jsx'

const actionText = {
  'In Progress': 'Start staging',
  Approved: 'Approve',
  Done: 'Mark ready for pickup',
  'Picked Up': 'Confirm pickup',
}
const medication = (row) =>
  [row.medicationName || 'Prescription', row.strength].filter(Boolean).join(' ')
const nameOf = (row) => row.patientName || row.patientUid || 'Unnamed patient'
const stockState = (row) => (onHand(row) === null ? 'Unknown' : low(row) ? 'Low stock' : 'In stock')

function Review({ profile, row, data, run, busy, close }) {
  const [holding, setHolding] = useState(false)
  const [reason, choose] = useState('')
  const options = decisions(profile.role, row.status)
  const next = options.find((status) => status !== 'On Hold')
  const saving = busy.includes('queue:' + row.id)
  const stock = shelfFor(row, data.inventory)
  async function update(status) {
    await run(
      { type: 'decision', id: row.id, status, reason },
      'Request updated for ' + nameOf(row) + '.',
    )
    close()
  }
  return (
    <Modal title="Refill details" close={close}>
      <Status value={queueStatus(row.status)} />
      <h3>{medication(row)}</h3>
      <Facts
        pairs={[
          ['Patient', nameOf(row)],
          ['Rx number', rxNumber(row)],
          ['Requested', displayDate(row.requestedAt)],
          ['Quantity', row.quantity],
          ['Refills left', row.refillsRemaining],
          ['Shelf stock', data.loading?.inventory ? 'Loading…' : (onHand(stock) ?? 'Unverified')],
        ]}
      />
      {row.holdReason && <p className="warning">{row.holdReason}</p>}
      {holding ? (
        <>
          <fieldset>
            <legend>Reason for hold</legend>
            {reasons.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name="reason"
                  checked={value === reason}
                  onChange={() => choose(value)}
                />
                {value}
              </label>
            ))}
          </fieldset>
          <div className="actions">
            <button className="secondary" disabled={saving} onClick={() => setHolding(false)}>
              Back
            </button>
            <button className="primary" disabled={!reason || saving} onClick={() => update('On Hold')}>
              {saving ? 'Saving…' : 'Confirm hold'}
            </button>
          </div>
        </>
      ) : (
        <div className="actions">
          {options.includes('On Hold') && (
            <button className="secondary" onClick={() => setHolding(true)} disabled={saving}>
              <Pause size={15} />
              Hold
            </button>
          )}
          {next ? (
            <button className="primary" disabled={saving} onClick={() => update(next)}>
              <Check size={17} />
              {saving ? 'Saving…' : actionText[next]}
            </button>
          ) : (
            <button className="secondary" onClick={close}>
              Close details
            </button>
          )}
        </div>
      )}
    </Modal>
  )
}

function Queue({ items, open, profile, busy }) {
  return (
    <div className="sheet">
      <table aria-label="Refill queue">
        <thead>
          <tr>
            <th>Patient</th>
            <th>Medication</th>
            <th>Qty</th>
            <th>Requested</th>
            <th>Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => (
            <tr key={row.id}>
              <td data-label="Patient">
                <strong>{nameOf(row)}</strong>
                <small>{rxNumber(row)}</small>
              </td>
              <td data-label="Medication">
                {medication(row)}
                <small>{row.form}</small>
              </td>
              <td data-label="Qty">{row.quantity ?? '—'}</td>
              <td data-label="Requested">{displayDate(row.requestedAt)}</td>
              <td data-label="Status">
                <Status value={queueStatus(row.status)} />
              </td>
              <td>
                <button
                  className="secondary"
                  onClick={() => open(row)}
                  aria-label={'View request ' + rxNumber(row) + ' for ' + nameOf(row)}
                  disabled={busy.includes('queue:' + row.id)}
                >
                  {decisions(profile.role, row.status).length ? 'Review' : 'Details'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
function Inventory({ items, run, busy }) {
  return (
    <div className="sheet">
      <table aria-label="Inventory">
        <thead>
          <tr>
            <th>Medication</th>
            <th>NDC</th>
            <th>On hand</th>
            <th>Reorder at</th>
            <th>Status</th>
            <th>Adjust units</th>
          </tr>
        </thead>
        <tbody>
          {items.map((row) => {
            const units = onHand(row)
            const locked = busy.includes('inventory:' + row.id) || units === null
            function adjust(delta) {
              run({ type: 'stock', id: row.id, delta }, 'Stock updated for ' + medication(row) + '.')
            }
            return (
              <tr key={row.id}>
                <td data-label="Medication">
                  <strong>{medication(row)}</strong>
                  <small>{row.form}</small>
                </td>
                <td data-label="NDC">{row.ndc || '—'}</td>
                <td data-label="On hand">
                  <strong>{units ?? '—'}</strong>
                </td>
                <td data-label="Reorder at">{threshold(row)}</td>
                <td data-label="Status">
                  <Status value={stockState(row)} />
                </td>
                <td data-label="Adjust units">
                  <div className="stock-buttons">
                    <button
                      className="secondary"
                      aria-label={'Remove up to 50 units of ' + medication(row)}
                      disabled={locked || !units}
                      onClick={() => adjust(-50)}
                    >
                      <Minus size={14} />
                      {Math.min(50, units || 50)}
                    </button>
                    <button
                      className="secondary"
                      aria-label={'Add 50 units of ' + medication(row)}
                      disabled={locked}
                      onClick={() => adjust(50)}
                    >
                      <Plus size={14} />
                      50
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Patients({ items }) {
  return (
    <div className="records">
      {items.map((patient) => (
        <details key={patient.id}>
          <summary>
            <Users size={20} />
            <strong>
              {patient.name}
              <small>{patient.email}</small>
            </strong>
            <span>{patient.items.length} Rx</span>
            <ChevronDown size={18} />
          </summary>
          {patient.items.map((rx) => (
            <article key={rx.id}>
              <div>
                <h3>{medication(rx)}</h3>
                <small>
                  {rx.form} · {rxNumber(rx)}
                </small>
              </div>
              <RxFacts rx={rx} />
              <Status value={patientStatus(rx.status)} />
            </article>
          ))}
        </details>
      ))}
    </div>
  )
}

const pages = {
  queue: ['Refill queue', 'queue', 'Search patient or Rx…', stages],
  stock: ['Inventory', 'inventory', 'Search drug or NDC…', ['In stock', 'Low stock', 'Unknown']],
  patients: ['Patient records', 'prescriptions', 'Search patient or Rx…'],
}

export default function Staff({ profile, page, data, busy, run }) {
  const [query, setQuery] = useState('')
  const [filter, select] = useState('All')
  const [selected, setSelected] = useState(null)
  const [title, name, placeholder, filters] = pages[page]
  const source = data[name]
  const list = page === 'patients' ? groupPatients(source) : source
  const includesRx = (row) =>
    matches(
      query,
      medication(row),
      rxNumber(row),
      row.ndc,
      row.patientName,
      row.patientUid,
      row.patientEmail,
      row.form,
      row.status,
    )
  const items = list.filter((row) => {
    if (page === 'patients') return row.items.some(includesRx)
    const status = page === 'stock' ? stockState(row) : queueStatus(row.status)
    return (filter === 'All' || status === filter) && includesRx(row)
  })
  const active = data.queue.find((item) => item.id === selected?.id)
  const clear =
    query || filter !== 'All'
      ? () => {
          setQuery('')
          select('All')
        }
      : undefined
  return (
    <>
      <div className="page-title">
        <h1>{title}</h1>
        <p>
          {profile.pharmacy?.name || profile.pharmacyId} · {profile.name}
        </p>
      </div>
      <Toolbar
        title={items.length + (items.length === 1 ? ' result' : ' results')}
        {...{ query, setQuery, placeholder, filters, active: filter, select }}
      />
      <Results {...{ data, name, clear }} empty={!items.length}>
        {page === 'queue' && <Queue {...{ items, profile, busy, open: setSelected }} />}
        {page === 'stock' && <Inventory {...{ items, run, busy }} />}
        {page === 'patients' && <Patients items={items} />}
      </Results>
      {/* A live change must not silently turn an approval button into a pickup action. */}
      {selected &&
        (active && (selected.status === active.status || busy.includes('queue:' + selected.id)) ? (
          <Review {...{ profile, data, row: active, busy, run }} close={() => setSelected(null)} />
        ) : (
          <Modal title="Request updated" close={() => setSelected(null)}>
            <p>The status changed. Reopen the request to see the latest details.</p>
            <button className="primary" onClick={() => setSelected(null)}>
              Return to queue
            </button>
          </Modal>
        ))}
    </>
  )
}
