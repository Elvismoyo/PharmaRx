import { lazy } from 'react'

// Vite removes the unused branch at build time. No Firebase configuration
// or sign-in code ships in the public demo bundle.
const App = __DEMO__ ? lazy(() => import('./Demo.jsx')) : lazy(() => import('./Connected.jsx'))

export default App
