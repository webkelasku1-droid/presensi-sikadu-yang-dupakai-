import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import AdminUtamaApp from './AdminUtamaApp.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminUtamaApp />
  </StrictMode>,
);
