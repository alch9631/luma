import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { bindAppViewport } from './lib/app-viewport';
import './styles.css';
import './ios.css';
import { applyIOSAppearance, readIOSAppearance } from './lib/ios-appearance';
import { isNativeApp } from './lib/platform';
if (isNativeApp()) {
  document.documentElement.classList.add('ios-app');
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover');
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', 'light dark');
  applyIOSAppearance(readIOSAppearance());
}
const stopViewport = bindAppViewport();
if (import.meta.hot) import.meta.hot.dispose(stopViewport);
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
if (!isNativeApp() && 'serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
