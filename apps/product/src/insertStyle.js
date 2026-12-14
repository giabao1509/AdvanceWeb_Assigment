module.exports = function insertProductStyle(element) {
  window.__SHOPLITE_PRODUCT_STYLES__ = window.__SHOPLITE_PRODUCT_STYLES__ || [];
  window.__SHOPLITE_PRODUCT_STYLES__.push(element);
  if (window.__SHOPLITE_PRODUCT_SHADOW__) {
    window.__SHOPLITE_PRODUCT_SHADOW__.appendChild(element);
  }
};
