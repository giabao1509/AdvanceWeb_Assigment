import React from 'react';
import { createRoot } from 'react-dom/client';
import ProductApp from './ProductApp';

export const contractVersion = 1;

class ProductErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    if (typeof this.props.onError === 'function') {
      this.props.onError(error);
    }
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

function attachStylesToRoot(targetRoot) {
  const styles = window.__SHOPLITE_PRODUCT_STYLES__ || [];
  const injected = [];
  styles.forEach((styleEl) => {
    const clone = styleEl.cloneNode(true);
    targetRoot.appendChild(clone);
    injected.push(clone);
  });
  return injected;
}

export async function mount(element, { navigate, onError, shadowRoot } = {}) {
  if (window.__SHOPLITE_DEBUG__?.shellReact) {
    console.log(
      '[Product] Shared React singleton ===',
      React === window.__SHOPLITE_DEBUG__.shellReact
    );
  }

  const rootNode = shadowRoot || (element.getRootNode && element.getRootNode());
  const styleTarget = rootNode instanceof ShadowRoot ? rootNode : document.head;
  window.__SHOPLITE_PRODUCT_SHADOW__ = styleTarget;
  const injectedStyles = attachStylesToRoot(styleTarget);

  let root = null;
  let unmounted = false;

  try {
    root = createRoot(element);
    root.render(
      <ProductErrorBoundary onError={onError}>
        <ProductApp navigate={navigate} />
      </ProductErrorBoundary>
    );
  } catch (err) {
    if (root) {
      try {
        root.unmount();
      } catch (_) {}
    }
    injectedStyles.forEach((el) => el.remove());
    if (window.__SHOPLITE_PRODUCT_SHADOW__ === styleTarget) {
      window.__SHOPLITE_PRODUCT_SHADOW__ = null;
    }
    element.innerHTML = '';
    throw err;
  }

  return () => {
    if (unmounted) return;
    unmounted = true;
    if (root) {
      root.unmount();
      root = null;
    }
    injectedStyles.forEach((el) => el.remove());
    if (window.__SHOPLITE_PRODUCT_SHADOW__ === styleTarget) {
      window.__SHOPLITE_PRODUCT_SHADOW__ = null;
    }
  };
}
