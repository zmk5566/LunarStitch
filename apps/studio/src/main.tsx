import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ProjectorOutputWindow } from './ProjectorOutputWindow.tsx';
import './styles.css';

const isProjectorWindow =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('view') === 'projector';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isProjectorWindow ? <ProjectorOutputWindow /> : <App />}
  </StrictMode>,
);
