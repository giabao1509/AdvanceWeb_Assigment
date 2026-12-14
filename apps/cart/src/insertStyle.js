module.exports = function insertCartStyle(element) {
  window.__SHOPLITE_CART_STYLES__ = window.__SHOPLITE_CART_STYLES__ || [];
  window.__SHOPLITE_CART_STYLES__.push(element);
  if (window.__SHOPLITE_CART_SHADOW__) {
    window.__SHOPLITE_CART_SHADOW__.appendChild(element);
  }
};
