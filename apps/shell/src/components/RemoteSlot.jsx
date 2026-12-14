import React, { useEffect, useRef, useState } from 'react';
import { loadRemoteBootstrap } from '../remoteLoader';

const ALLOWED_ROUTES = new Set(['/products', '/cart', '/checkout']);

function safeCleanup(cleanupFn, remoteName) {
  if (typeof cleanupFn !== 'function') return;
  try {
    const result = cleanupFn();
    if (result && typeof result.catch === 'function') {
      result.catch((err) => {
        console.error(`[Shell] Lỗi cleanup bất đồng bộ cho ${remoteName}:`, err);
      });
    }
  } catch (err) {
    console.error(`[Shell] Lỗi cleanup cho ${remoteName}:`, err);
  }
}

export default function RemoteSlot({ name, displayName, onNavigate }) {
  const hostRef = useRef(null);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    let cleanupFn = null;

    const host = hostRef.current;
    if (!host) return undefined;

    // Fresh Shadow DOM host per mount for strict runtime CSS/DOM isolation
    const shadowHost = document.createElement('div');
    shadowHost.className = `remote-container remote-container--${name}`;
    shadowHost.dataset.mfe = name;
    host.innerHTML = '';
    host.appendChild(shadowHost);

    const shadowRoot = shadowHost.attachShadow({ mode: 'open' });
    const baseStyle = document.createElement('style');
    baseStyle.textContent = '*, *::before, *::after { box-sizing: border-box; }';
    shadowRoot.appendChild(baseStyle);

    const mountEl = document.createElement('div');
    mountEl.className = 'mfe-mount-root';
    shadowRoot.appendChild(mountEl);

    setStatus('loading');
    setErrorMessage('');

    const safeNavigate = (path) => {
      if (!active) return;
      if (!ALLOWED_ROUTES.has(path)) {
        console.warn(`[Shell] Route không hợp lệ từ ${name}:`, path);
        return;
      }
      onNavigate(path);
    };

    const handleRemoteError = (err) => {
      if (!active) return;
      console.error(`[Shell] Lỗi runtime từ ${displayName}:`, err);
      setErrorMessage(err?.message || String(err));
      setStatus('error');

      // Defer cleanup so unmount is not invoked synchronously inside render/error handler
      const toCleanup = cleanupFn;
      cleanupFn = null;
      if (toCleanup) {
        queueMicrotask(() => {
          safeCleanup(toCleanup, name);
          if (shadowHost.parentNode === host) {
            shadowHost.remove();
          }
        });
      }
    };

    (async () => {
      try {
        const mod = await loadRemoteBootstrap(name);
        if (!active) return;

        const returnedCleanup = await mod.mount(mountEl, {
          navigate: safeNavigate,
          onError: handleRemoteError,
          shadowRoot,
        });

        if (!active) {
          safeCleanup(returnedCleanup, name);
          shadowHost.remove();
          return;
        }

        cleanupFn = returnedCleanup;
        setStatus('ready');
      } catch (err) {
        if (!active) return;
        console.error(`[Shell] Không thể tải hoặc mount ${displayName}:`, err);
        setErrorMessage(err?.message || String(err));
        setStatus('error');
        if (shadowHost.parentNode === host) {
          shadowHost.remove();
        }
      }
    })();

    return () => {
      active = false;
      const toCleanup = cleanupFn;
      cleanupFn = null;
      safeCleanup(toCleanup, name);
      if (shadowHost.parentNode === host) {
        shadowHost.remove();
      }
    };
  }, [name, displayName, onNavigate]);

  return (
    <section className="remote-slot">
      {status === 'loading' && (
        <div className="shell-status">Đang tải {displayName}...</div>
      )}
      {status === 'error' && (
        <div className="shell-error-box" role="alert">
          <h2>Không thể tải {displayName}. Vui lòng thử lại hoặc chuyển trang</h2>
          {errorMessage && <p className="shell-error-detail">{errorMessage}</p>}
          <button
            type="button"
            className="shell-btn"
            onClick={() => window.location.reload()}
          >
            Thử lại
          </button>
        </div>
      )}
      <div
        ref={hostRef}
        style={{ display: status === 'error' ? 'none' : 'block' }}
      />
    </section>
  );
}
