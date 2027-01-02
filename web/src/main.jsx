import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { followTheme } from '@521studios/access'
import App from './App.jsx'
import '@521studios/pfsrd2-display/style.css'
import '@521studios/report-a-problem/style.css'
import './editor.css'
import '@521studios/access/style.css'
import '@521studios/access/header.css'
import './styles.css'

followTheme()
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
