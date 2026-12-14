import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

// Expose React reference for debug verification of shared singleton with Product remote
window.__SHOPLITE_DEBUG__ = {
  shellReact: React,
};

const rootEl = document.getElementById('root');
createRoot(rootEl).render(<App />);
