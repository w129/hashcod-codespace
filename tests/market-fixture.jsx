import React from 'react';
import { createRoot } from 'react-dom/client';
import MarketWindow from '../center-empty-state-build/market/MarketWindow';

createRoot(document.getElementById('market-test')).render(<main style={{maxWidth: 390, margin: 'auto'}}><MarketWindow /></main>);
