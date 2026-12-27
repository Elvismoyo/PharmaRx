import { useState } from 'react'
import {
  Bell,
  Check,
  ChevronDown,
  ClipboardList,
  Clock3,
  LogOut,
  MapPin,
  Package,
  Pill,
  Repeat2,
  RotateCcw,
  Users,
} from 'lucide-react'
import { label, low, patientStatus, queueStatus, roles, tracked } from '../model/workflow.js'
import { Brand, Popover } from './UI.jsx'

const patientTabs = [
  ['rx', 'Prescriptions', Pill],
  ['tracker', 'Refill tracker', Clock3],
  ['pharmacy', 'My pharmacy', MapPin],
]
const staffTabs = [
  ['queue', 'Refill queue', ClipboardList],
  ['patients', 'Patient records', Users],
  ['stock', 'Inventory', Package],
]

function notices(profile, data) {
  if (profile.role === 'patient') {
    return data.prescriptions.filter(tracked).map((rx) => ({
      id: rx.id + rx.status,
      title: rx.medicationName + ' · ' + label(patientStatus(rx.status)),
      page: 'tracker',
    }))
  }
  const pending = data.queue.filter((rx) => queueStatus(rx.status) === 'Pending')
  const stock = data.inventory.filter(low)
  return [
    ...(pending.length
      ? [
          {
            id: 'queue:' + pending.map((x) => x.id),
            title: 'Pending requests (' + pending.length + ')',
            page: 'queue',
          },
        ]
      : []),
    ...(stock.length
      ? [
          {
            id: 'stock:' + stock.map((x) => x.id),
            title: 'Low stock (' + stock.length + ')',
            page: 'stock',
          },
        ]
      : []),
  ]
}

export default function Navigation({
  profile,
  data,
  page,
  navigate,
  onRole,
  onSignOut,
  onReset,
  live,
  pending,
}) {
  const { role, name } = profile
  const tabs =
    role === 'patient'
      ? patientTabs
      : staffTabs.filter(([id]) => role === 'pharmacist' || id !== 'patients')
  const [read, setRead] = useState([])
  const alerts = notices(profile, data)
  const unread = alerts.filter((a) => !read.includes(a.id)).length
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
  return (
    <header className="topbar">
      <div className="wrap topbar-inner">
        <button className="home" onClick={() => navigate(tabs[0][0])} aria-label="PharmaRx home">
          <Brand />
        </button>
        <nav aria-label="Main">
          {tabs.map(([id, title, Icon]) => (
            <button
              key={id}
              aria-current={id === page ? 'page' : undefined}
              onClick={() => navigate(id)}
            >
              <Icon size={18} />
              {title}
            </button>
          ))}
        </nav>
        <div className="account">
          {onRole ? (
            <Popover
              className="role-menu"
              name={'Switch demo role. Current role: ' + roles[role]}
              trigger={
                <>
                  <Repeat2 size={16} />
                  <span>
                    <span className="long-role">{role === 'tech' ? 'Tech' : roles[role]}</span>
                    <span className="short-role">
                      {role === 'pharmacist' ? 'RPh' : role === 'tech' ? 'Tech' : 'Patient'}
                    </span>{' '}
                    demo
                  </span>
                  <ChevronDown size={14} />
                </>
              }
            >
              {(close) => (
                <>
                  <div className="menu-label">Switch demo role</div>
                  {Object.entries(roles).map(([id, title]) => (
                    <button
                      key={id}
                      disabled={!!pending}
                      aria-pressed={role === id}
                      onClick={() => {
                        close()
                        onRole(id)
                      }}
                    >
                      {title}
                      {id === role && <Check size={17} />}
                    </button>
                  ))}
                  <p>
                    {live
                      ? 'All connected roles share these fictional records across devices.'
                      : 'All three roles share the same fictional records in this tab.'}
                  </p>
                  <button
                    className="menu-action"
                    onClick={() => {
                      close()
                      onReset()
                    }}
                  >
                    <RotateCcw size={16} />
                    {live ? 'Reset shared demo' : 'Reset demo'}
                  </button>
                </>
              )}
            </Popover>
          ) : (
            <span className="role-label">{roles[role]}</span>
          )}
          <Popover
            className="bell"
            name={'Notifications, ' + unread + ' unread'}
            trigger={
              <>
                <Bell size={21} />
                {unread > 0 && <i />}
              </>
            }
          >
            {(close) => (
              <>
                <div className="menu-label">Notifications</div>
                {!alerts.length && <p>No updates right now.</p>}
                {alerts.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => {
                      setRead([...read, item.id])
                      close()
                      navigate(item.page)
                    }}
                  >
                    {item.title}
                    {!read.includes(item.id) && <i />}
                  </button>
                ))}
                {unread > 0 && (
                  <button className="menu-action" onClick={() => setRead(alerts.map((a) => a.id))}>
                    Mark all as read
                  </button>
                )}
              </>
            )}
          </Popover>
          <Popover
            className="profile"
            name={'Account for ' + name}
            trigger={
              <>
                <span className="avatar">{initials}</span>
                <ChevronDown size={15} />
              </>
            }
          >
            {(close) => (
              <>
                <div className="profile-name">
                  <strong>{name}</strong>
                  <small>{profile.email}</small>
                </div>
                <button
                  className="menu-action"
                  onClick={() => {
                    close()
                    onSignOut()
                  }}
                >
                  <LogOut size={17} />
                  {onRole ? 'Exit demo' : 'Sign out'}
                </button>
              </>
            )}
          </Popover>
        </div>
      </div>
    </header>
  )
}
