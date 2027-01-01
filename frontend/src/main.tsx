import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/wdth.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './index.css'
import App from './App.tsx'
import { dropPrerenderedHeadTags } from './utils/prerenderedHead'
import { peekPendingUrl } from './utils/pendingUrl'
import { reloadForMissingPage } from './utils/newRelease'

import { BrowserRouter } from 'react-router-dom'

// Before the first render: the SEO component re-renders these for the route
// that is actually open.
dropPrerenderedHeadTags()

// Drops an address from the home page that has waited longer than a day.
peekPendingUrl()

window.addEventListener('vite:preloadError', () => reloadForMissingPage())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
