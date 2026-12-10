/** Popup entry point */

import React from 'react';
import { createRoot } from 'react-dom/client';
import { PopupApp } from './App';
import './styles.css';

// Initialize React root
const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <PopupApp />
    </React.StrictMode>
  );
}