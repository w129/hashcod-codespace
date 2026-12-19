import React from 'react';
import { createRoot } from 'react-dom/client';
import AdminApp from './admin/AdminApp';

createRoot(document.getElementById('hashcodAdminRoot')).render(<AdminApp />);
