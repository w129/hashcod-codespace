import React from 'react';

// Icon for the Toolbook's Anatomy tool: an isometric cube, echoing the kit's own camera (azimuth 45°,
// elevation 30°) since the upstream project (wheresryan22/anatomy) ships no logo of its own.
export default function AnatomyIcon() {
  return <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false" fill="currentColor" stroke="none">
    <path d="M16 2 28 9 28 23 16 30 4 23 4 9 Z M16 4.3 6 10.1 16 15.9 26 10.1 Z" fillOpacity="0" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M16 15.9 26 10.1 26 21.9 16 27.7 Z" fillOpacity=".92" />
    <path d="M6 10.1 16 15.9 16 27.7 6 21.9 Z" fillOpacity=".55" />
    <path d="M16 4.3 26 10.1 16 15.9 6 10.1 Z" fillOpacity=".78" />
  </svg>;
}
