import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import AnalyticsRouter from './components/analytics/AnalyticsRouter.tsx';
import GlobalTooltip from './components/ui/GlobalTooltip';
import { followLanguageChanges } from './i18n';
import './index.css';

// --- Console Noise Filtering ---
// Suppress "SES Removing unpermitted intrinsics" and similar polyfill warnings
const filterPatterns = [
  'SES Removing',
  'Removing intrinsics',
  '%MapPrototype%',
  '%WeakMapPrototype%',
  'toTemporalInstant'
];

const wrapConsole = (method: 'error' | 'warn' | 'log') => {
  const original = console[method];
  console[method] = (...args) => {
    if (typeof args[0] === 'string' && filterPatterns.some(p => args[0].includes(p))) {
      return;
    }
    original(...args);
  };
};

wrapConsole('error');
wrapConsole('warn');
// -----------------------------

// Register Service Worker for P&L Portal "Program" mode
if (!window.desktopAPI && 'serviceWorker' in navigator && (window.isSecureContext || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
    .then(() => {
        // Registration successful
    })
    .catch(err => {
      // Silently ignore failures to avoid console noise for the user
    });
  });
}

followLanguageChanges();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
const tool = new URLSearchParams(window.location.search).get('tool');
root.render(
  <React.StrictMode>
    {tool ? <AnalyticsRouter tool={tool} /> : <App />}
    <GlobalTooltip />
  </React.StrictMode>
);
