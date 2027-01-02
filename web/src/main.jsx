import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import '@521studios/pfsrd2-display/style.css'
import '@521studios/report-a-problem/style.css'
import './editor.css'
import '@521studios/access/style.css'
import '@521studios/access/header.css'
import './styles.css'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
