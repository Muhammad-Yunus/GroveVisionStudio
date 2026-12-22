import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

// Defer ResizeObserver callbacks via requestAnimationFrame to prevent Chromium
// "ResizeObserver loop completed with undelivered notifications" from React Flow & Monaco split panes.
if (typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined') {
  const NativeResizeObserver = window.ResizeObserver;
  window.ResizeObserver = class DeferredResizeObserver extends NativeResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        window.requestAnimationFrame(() => {
          callback(entries, observer);
        });
      });
    }
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    if (
      event.message === 'ResizeObserver loop completed with undelivered notifications.' ||
      event.message === 'ResizeObserver loop limit exceeded'
    ) {
      event.stopImmediatePropagation();
      return;
    }
    console.error('[Grove Vision Studio] Window error:', {
      message: event.message,
      source: event.filename,
      line: event.lineno,
      col: event.colno,
      error: event.error,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string; stack?: string } | undefined;
    const msg = typeof reason?.message === 'string' ? reason.message : String(event.reason ?? '');
    const stack = typeof reason?.stack === 'string' ? reason.stack : '';
    // Ignore benign Vite HMR WebSocket disconnect when preview disables HMR.
    if (msg.includes('WebSocket closed without opened') && stack.includes('@vite/client')) {
      event.preventDefault();
      return;
    }
    console.error('[Grove Vision Studio] Unhandled promise rejection:', event.reason);
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
