import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { initPwaInstallCapture } from './utils/pwaInstallUtils';
import App from './App.tsx';
import './index.css';

initPwaInstallCapture();

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  try {
    let isRefreshing = false;
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        updateSW(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          registration.update().catch(() => {});
        }
      },
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (isRefreshing) return;
      const href = window.location.href;
      if (href.includes('apiKey=') || href.includes('firebaseapp') || href.includes('oauth')) return;
      isRefreshing = true;
      window.location.reload();
    });
  } catch {
    // Non-blocking SW registration in restricted environments
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
