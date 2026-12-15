import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { DataProvider } from './store/data';
import { UiProvider } from './store/ui';
import './styles/theme.css';
import './styles/app.css';
import './styles/components.css';
import './styles/screens.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <UiProvider>
        <DataProvider>
          <App />
        </DataProvider>
      </UiProvider>
    </BrowserRouter>
  </StrictMode>,
);
