import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { DemoProvider } from './hooks/useDemo'
import { Layout } from './layouts/Layout'
import { Home } from './pages/Home'
import { Dashboard } from './pages/Dashboard'
import { roles } from './utils/roles'
import '@fontsource-variable/manrope'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <DemoProvider>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            {roles.map(role => (
              <Route key={role.path} path={role.path} element={<Dashboard role={role} />} />
            ))}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </DemoProvider>
    </BrowserRouter>
  </StrictMode>,
)
