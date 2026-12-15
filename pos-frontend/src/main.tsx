import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {/* B3: lo que no atrapa el de cada pantalla (un cuadro, el login). */}
    <ErrorBoundary pantalla="general" general>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)
