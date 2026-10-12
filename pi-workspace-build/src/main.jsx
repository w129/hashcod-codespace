import React from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import App from './app/App';
import { boot } from './store';

// Same boot contract as PI-Desktop's renderer (main.tsx): dark theme, platform marker, then the shell.
document.documentElement.dataset.theme = 'dark';
document.documentElement.dataset.platform = 'linux';   // controls are drawn by the host page (the Toolbook frame), not by the window
boot();
createRoot(document.getElementById('root')).render(<App />);
