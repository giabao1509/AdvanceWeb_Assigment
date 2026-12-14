import React, { useCallback } from 'react';
import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
} from 'react-router-dom';
import RemoteSlot from './components/RemoteSlot';
import ShellErrorBoundary from './components/ShellErrorBoundary';

function ShellLayout() {
  const navigate = useNavigate();
  const handleNavigate = useCallback((path) => navigate(path), [navigate]);

  return (
    <div className="shell-app">
      <header className="shell-header">
        <div className="shell-header__inner">
          <div className="shell-brand">ShopLite</div>
          <nav className="shell-nav" aria-label="Điều hướng chính">
            <NavLink
              to="/products"
              className={({ isActive }) =>
                `shell-nav__link${isActive ? ' shell-nav__link--active' : ''}`
              }
            >
              Sản phẩm
            </NavLink>
            <NavLink
              to="/cart"
              className={({ isActive }) =>
                `shell-nav__link${isActive ? ' shell-nav__link--active' : ''}`
              }
            >
              Giỏ hàng
            </NavLink>
            <NavLink
              to="/checkout"
              className={({ isActive }) =>
                `shell-nav__link${isActive ? ' shell-nav__link--active' : ''}`
              }
            >
              Thanh toán
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="shell-main">
        <ShellErrorBoundary>
          <Routes>
            <Route path="/" element={<Navigate to="/products" replace />} />
            <Route
              path="/products"
              element={
                <RemoteSlot
                  name="product"
                  displayName="Product"
                  onNavigate={handleNavigate}
                />
              }
            />
            <Route
              path="/cart"
              element={
                <RemoteSlot
                  name="cart"
                  displayName="Cart"
                  onNavigate={handleNavigate}
                />
              }
            />
            <Route
              path="/checkout"
              element={
                <RemoteSlot
                  name="order"
                  displayName="Order"
                  onNavigate={handleNavigate}
                />
              }
            />
            <Route path="*" element={<Navigate to="/products" replace />} />
          </Routes>
        </ShellErrorBoundary>
      </main>

      <footer className="shell-footer">
        ShopLite Micro Frontend Lab &middot; Shell | React | v1
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ShellLayout />
    </BrowserRouter>
  );
}
