import React, { useState } from 'react';
import { TITLE_COLOR, VERSION } from './config';
import './ProductApp.css';

const CART_KEY = 'shoplite-cart';

const SAMPLE_PRODUCTS = [
  { id: 1, name: 'Laptop', price: 15000000 },
  { id: 2, name: 'Tai nghe Bluetooth', price: 1200000 },
  { id: 3, name: 'Bàn phím cơ', price: 1850000 },
  { id: 4, name: 'Chuột không dây', price: 650000 },
];

function formatVnd(amount) {
  return `${amount.toLocaleString('vi-VN')} đ`;
}

function addToCart(product) {
  let cart = [];
  try {
    const raw = localStorage.getItem(CART_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) cart = parsed;
    }
  } catch (_) {
    cart = [];
  }

  const existing = cart.find((item) => item.id === product.id);
  if (existing) {
    existing.quantity += 1;
  } else {
    cart.push({
      id: product.id,
      name: product.name,
      price: product.price,
      quantity: 1,
    });
  }

  localStorage.setItem(CART_KEY, JSON.stringify(cart));
}

export default function ProductApp({ navigate }) {
  const [notice, setNotice] = useState('');

  const handleAdd = (product) => {
    addToCart(product);
    setNotice(`Đã thêm "${product.name}" vào giỏ hàng.`);
  };

  return (
    <div className="panel">
      <div className="header">
        <h1 className="title" style={{ color: TITLE_COLOR }}>
          Danh sách sản phẩm
        </h1>
        <span className="badge">Product | React | {VERSION}</span>
      </div>

      {notice && (
        <div className="notice">
          <span>{notice}</span>
          <button
            type="button"
            className="link-btn"
            onClick={() => navigate?.('/cart')}
          >
            Xem giỏ hàng
          </button>
        </div>
      )}

      <div className="grid">
        {SAMPLE_PRODUCTS.map((product) => (
          <div key={product.id} className="card">
            <h2 className="name">{product.name}</h2>
            <p className="price">{formatVnd(product.price)}</p>
            <button
              type="button"
              className="btn"
              onClick={() => handleAdd(product)}
            >
              Thêm vào giỏ
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
