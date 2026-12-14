import { createApp } from 'vue';
import CartApp from './CartApp.vue';

export const contractVersion = 1;

function attachStylesToRoot(targetRoot) {
  const styles = window.__SHOPLITE_CART_STYLES__ || [];
  const injected = [];
  styles.forEach((styleEl) => {
    const clone = styleEl.cloneNode(true);
    targetRoot.appendChild(clone);
    injected.push(clone);
  });
  return injected;
}

export async function mount(element, { navigate, onError, shadowRoot } = {}) {
  const rootNode = shadowRoot || (element.getRootNode && element.getRootNode());
  const styleTarget = rootNode instanceof ShadowRoot ? rootNode : document.head;
  window.__SHOPLITE_CART_SHADOW__ = styleTarget;
  const injectedStyles = attachStylesToRoot(styleTarget);

  let app = null;
  let unmounted = false;

  try {
    app = createApp(CartApp, { navigate });
    app.config.errorHandler = (err) => {
      if (typeof onError === 'function') {
        onError(err);
      }
    };
    app.mount(element);
  } catch (err) {
    if (app) {
      try {
        app.unmount();
      } catch (_) {}
    }
    injectedStyles.forEach((el) => el.remove());
    if (window.__SHOPLITE_CART_SHADOW__ === styleTarget) {
      window.__SHOPLITE_CART_SHADOW__ = null;
    }
    element.innerHTML = '';
    throw err;
  }

  return () => {
    if (unmounted) return;
    unmounted = true;
    if (app) {
      app.unmount();
      app = null;
    }
    injectedStyles.forEach((el) => el.remove());
    if (window.__SHOPLITE_CART_SHADOW__ === styleTarget) {
      window.__SHOPLITE_CART_SHADOW__ = null;
    }
  };
}
