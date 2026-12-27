import { useEffect, useId, useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CircleX,
  Inbox,
  LoaderCircle,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { displayDate, label, rxNumber } from '../model/workflow.js'

export function Brand() {
  return (
    <span className="brand">
      <img src="./mark.svg" width="39" height="39" alt="" />
      <span>
        Pharma<span>Rx</span>
      </span>
    </span>
  )
}
export function Loading() {
  return (
    <div className="screen" role="status">
      <LoaderCircle className="spin" /> Loading PharmaRx…
    </div>
  )
}
export function Status({ value }) {
  const text = label(value)
  return (
    <span className="badge" data-status={text}>
      <i aria-hidden="true" />
      {text}
    </span>
  )
}
export function Modal({ title, children, close }) {
  const ref = useRef(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-body">
        <div className="modal-heading">
          <h2 id={id}>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Popover({ name, trigger, className, children }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const toggle = useRef(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    function outside(e) {
      if (!ref.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  function close() {
    setOpen(false)
    toggle.current?.focus()
  }
  return (
    <div
      className={'popover ' + className}
      ref={ref}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) close()
      }}
    >
      <button
        className="trigger"
        ref={toggle}
        aria-label={name}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div id={id} className="menu">
          {children(close)}
        </div>
      )}
    </div>
  )
}
export function Toolbar({ title, query, setQuery, placeholder, filters, active, select }) {
  return (
    <div className="toolbar">
      {title && <h2>{title}</h2>}
      <div className="tools">
        <div className="search">
          <Search size={18} />
          <input
            type="search"
            aria-label={placeholder}
            placeholder={placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery('')}>
              <CircleX size={16} />
            </button>
          )}
        </div>
        {filters && (
          <Popover
            className={'filter ' + (active !== 'All' ? 'selected' : '')}
            name={'Filter by status, ' + label(active)}
            trigger={
              <>
                <SlidersHorizontal size={17} />
                <span>{active === 'All' ? 'Filter' : label(active)}</span>
              </>
            }
          >
            {(close) => (
              <>
                <div className="menu-label">Filter by status</div>
                {['All', ...filters].map((value) => (
                  <button
                    key={value}
                    aria-pressed={active === value}
                    onClick={() => {
                      select(value)
                      close()
                    }}
                  >
                    {value === 'All' ? 'All statuses' : label(value)}
                    {value === active && <Check size={16} />}
                  </button>
                ))}
              </>
            )}
          </Popover>
        )}
      </div>
    </div>
  )
}
export function Results({ data, name, empty, clear, children }) {
  if (data.loading?.[name])
    return (
      <div className="empty" role="status">
        <LoaderCircle className="spin" /> Loading records…
      </div>
    )
  if (data.errors?.[name])
    return (
      <div className="empty" role="alert">
        <AlertCircle /> This list could not be loaded.
        <button className="link" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    )
  if (empty)
    return (
      <div className="empty">
        <Inbox size={32} />
        <strong>{clear ? 'No matches' : 'Nothing here yet'}</strong>
        {clear && (
          <button className="link" onClick={clear}>
            Clear search and filters
          </button>
        )}
      </div>
    )
  return children
}
export function Facts({ pairs }) {
  return (
    <dl className="facts">
      {pairs.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}
export function RxFacts({ rx, full = false }) {
  return (
    <Facts
      pairs={[
        ['Quantity', rx.quantity],
        ['Refills left', rx.refillsRemaining],
        ['Last filled', displayDate(rx.lastFilled)],
        ...(full
          ? [
              ['Rx number', rxNumber(rx)],
              ['Form', rx.form],
              ['Strength', rx.strength],
            ]
          : []),
      ]}
    />
  )
}
export function Notice({ item, dismiss }) {
  useEffect(() => {
    if (!item || item.error) return
    const id = setTimeout(dismiss, 4100)
    return () => clearTimeout(id)
  }, [item, dismiss])
  if (!item) return null
  return (
    <div className={'notice ' + (item.error ? 'failure' : '')} role={item.error ? 'alert' : 'status'}>
      {item.error ? <AlertCircle /> : <CheckCircle2 />}
      <span>{item.text}</span>
      <button aria-label="Dismiss notice" onClick={dismiss}>
        <X size={18} />
      </button>
    </div>
  )
}
