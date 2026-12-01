import React from 'react';
// Provisional monochrome HFM/graph symbol, matching the existing joined toolbar composition.
export default function MarkdownGraphifyIcon({width=29,height=15}){
 return <svg width={width} height={height} viewBox="0 0 38 17" fill="currentColor" aria-hidden="true" focusable="false">
 <path fillRule="evenodd" d="M3 1h20a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H3a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3Zm1 11h2V7.5l2.7 3L11.4 7v5h2V4.8h-2L8.7 8 6 4.8H4V12Zm15-7.2h-2v5h-2l3 3.2 3-3.2h-2v-5Z"/>
 <path d="M26 3h7l4 4v7a2 2 0 0 1-2 2h-9" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>
 <path d="M33 3v4h4M28 8h5v2h-3v2h3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
 </svg>;
}
