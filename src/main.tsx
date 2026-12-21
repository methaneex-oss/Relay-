import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {shouldRegisterServiceWorkerAtLocation} from './core/pwa';
import './index.css';

if (typeof window !== 'undefined' && shouldRegisterServiceWorkerAtLocation(window.location.pathname)) {
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        void registration.update().catch(() => {});
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
