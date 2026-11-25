import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AFFILIATE_PARTNERS, cedulaChecksumOk, checkoutOrder, formatCedula, formatUsd, SEPARATE_EXTRAS, partnerDiscount, PLAN_PRICES, RAAS_RATE } from './checkout-data';
import JupyterIcon from './JupyterIcon';
import WordcraftIcon from './WordcraftIcon';
import PsotIcon from './PsotIcon';
import CodecPreview from './CodecPreview';
import CheckoutFaq from './CheckoutFaq';
import HashcodLogo from './HashcodLogo';
import './entry-checkout.css';

const EXTRA_ICON = { psot: PsotIcon, jupyter: () => <JupyterIcon size={20} />, craft: WordcraftIcon };

function Brand() {
  return <div className="hco-brand"><HashcodLogo className="hco-brand-logo" /></div>;
}
function WhatsappIcon() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 004.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0012.04 2zm0 18.15h-.01a8.2 8.2 0 01-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 01-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 012.41 5.83c0 4.54-3.7 8.23-8.23 8.23zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.28z" /></svg>;
}
function DominicanFlag() {
  return <svg width="24" height="16" viewBox="0 0 24 16" aria-hidden="true"><rect width="24" height="16" fill="#fff" /><rect width="10" height="6.5" fill="#002D62" /><rect x="14" width="10" height="6.5" fill="#CE1126" /><rect y="9.5" width="10" height="6.5" fill="#CE1126" /><rect x="14" y="9.5" width="10" height="6.5" fill="#002D62" /></svg>;
}
// Official Railway mark (simpleicons.org); the referral link earns Hashcod a commission but never changes the price or the account above it.
function RailwayIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false"><path d="M.113 10.27A13.026 13.026 0 000 11.48h18.23c-.064-.125-.15-.237-.235-.347-3.117-4.027-4.793-3.677-7.19-3.78-.8-.034-1.34-.048-4.524-.048-1.704 0-3.555.005-5.358.01-.234.63-.459 1.24-.567 1.737h9.342v1.216H.113v.002zm18.26 2.426H.009c.02.326.05.645.094.961h16.955c.754 0 1.179-.429 1.315-.96zm-17.318 4.28s2.81 6.902 10.93 7.024c4.855 0 9.027-2.883 10.92-7.024H1.056zM11.988 0C7.5 0 3.593 2.466 1.531 6.108l4.75-.005v-.002c3.71 0 3.849.016 4.573.047l.448.016c1.563.052 3.485.22 4.996 1.364.82.621 2.007 1.99 2.712 2.965.654.902.842 1.94.396 2.934-.408.914-1.289 1.458-2.353 1.458H.391s.099.42.249.886h22.748A12.026 12.026 0 0024 12.005C24 5.377 18.621 0 11.988 0z" /></svg>;
}
// Official ElevenLabs wordmark (logo the owner supplied). It already spells the name, so the button shows no separate text label next to it.
// Same rule as Railway: the link only may earn a commission; it never changes the price or the account above it.
function ElevenLabsIcon() {
  return <svg viewBox="0 0 694 90" fill="currentColor" aria-hidden="true" focusable="false"><path d="M248.261 22.1901H230.466L251.968 88.5124H271.123L292.625 22.1901H274.83L261.365 72.1488L248.261 22.1901Z" /><path d="M0 0H18.413V88.5124H0V0Z" /><path d="M36.5788 0H54.9917V88.5124H36.5788V0Z" /><path d="M73.1551 0H127.652V14.7521H91.568V35.8264H125.181V50.5785H91.568V73.7603H127.652V88.5124H73.1551V0Z" /><path d="M138.896 0H156.32V88.5124H138.896V0Z" /><path d="M166.824 55.2893C166.824 31.1157 178.811 20.7025 197.471 20.7025C216.131 20.7025 226.759 30.9917 226.759 55.5372V59.5041H184.001C184.619 73.8843 188.944 78.719 197.224 78.719C203.773 78.719 207.851 74.876 208.593 68.1818H226.017C224.905 82.8099 212.795 90 197.224 90C177.452 90 166.824 79.4628 166.824 55.2893ZM209.582 47.9752C208.717 35.8264 204.515 31.8595 197.224 31.8595C189.933 31.8595 185.36 35.9504 184.125 47.9752H209.582Z" /><path d="M295.962 55.2893C295.962 31.1157 307.949 20.7025 326.609 20.7025C345.269 20.7025 355.897 30.9917 355.897 55.5372V59.5041H313.139C313.757 73.8843 318.082 78.719 326.362 78.719C332.911 78.719 336.989 74.876 337.731 68.1818H355.155C354.043 82.8099 341.932 90 326.362 90C306.589 90 295.962 79.4628 295.962 55.2893ZM338.719 47.9752C337.854 35.8264 333.653 31.8595 326.362 31.8595C319.071 31.8595 314.498 35.9504 313.263 47.9752H338.719Z" /><path d="M438.443 0H456.856V73.7603H491.457V88.5124H438.443V0Z" /><path fillRule="evenodd" clipRule="evenodd" d="M495.783 55.2893C495.783 30 507.399 20.7025 522.352 20.7025C529.766 20.7025 536.563 24.9174 539.282 29.3802V22.1901H557.077V88.5124H539.776V80.7025C537.181 85.9091 529.89 90 521.857 90C506.04 90 495.783 79.8347 495.783 55.2893ZM526.924 33.719C535.574 33.719 540.27 40.2893 540.27 55.2893C540.27 70.2893 535.574 76.9835 526.924 76.9835C518.274 76.9835 513.331 70.2893 513.331 55.2893C513.331 40.2893 518.274 33.719 526.924 33.719Z" /><path fillRule="evenodd" clipRule="evenodd" d="M587.847 80.7025V88.5124H570.547V0H587.971V29.3802C590.937 24.7934 597.857 20.7025 605.272 20.7025C619.854 20.7025 631.47 30 631.47 55.2893C631.47 80.5785 620.101 90 604.901 90C596.869 90 590.319 85.9091 587.847 80.7025ZM600.329 33.843C608.979 33.843 613.922 40.2893 613.922 55.2893C613.922 70.2893 608.979 76.9835 600.329 76.9835C591.678 76.9835 586.982 70.2893 586.982 55.2893C586.982 40.2893 591.678 33.843 600.329 33.843Z" /><path d="M638.638 68.8017H656.062C656.309 75.7438 660.016 79.0909 666.566 79.0909C673.115 79.0909 676.823 76.1157 676.823 70.9091C676.823 66.1983 673.981 64.4628 667.802 62.9752L662.488 61.6116C647.412 57.7686 639.873 53.6777 639.873 41.157C639.873 28.6364 651.49 20.7025 666.319 20.7025C681.148 20.7025 692.394 26.5289 692.888 40.2893H675.463C675.093 34.2149 671.385 31.6116 666.072 31.6116C660.758 31.6116 657.05 34.2149 657.05 39.1736C657.05 43.7603 660.016 45.4959 665.207 46.7355L670.644 48.0992C684.979 51.6942 694 55.2893 694 68.6777C694 82.0661 682.137 90 666.072 90C648.647 90 639.008 83.4297 638.638 68.8017Z" /><path d="M384.072 49.4628C384.072 39.0496 389.015 33.3471 396.677 33.3471C402.979 33.3471 406.563 37.314 406.563 45.8678V88.5124H423.987V43.1405C423.987 27.7686 415.337 20.7025 402.732 20.7025C394.205 20.7025 387.162 25.0413 384.072 30.7438V22.1901H366.401V88.5124H384.072V49.4628Z" /></svg>;
}
// Official monday.com wordmark (logo the owner supplied, colors kept as given). It already spells the name, so no separate text label.
// Same rule as the others: the link only may earn a commission; it never changes the price or the account above it.
function MondayIcon() {
  return <svg viewBox="0 0 154 29" fill="none" aria-hidden="true" focusable="false"><path d="M3.16448 20.6798C2.05998 20.6788 1.04303 20.1037 0.508471 19.1777C-0.026087 18.2517 0.00595076 17.1207 0.592146 16.2238L6.06161 7.85793C6.62339 6.947 7.65683 6.39984 8.76078 6.42883C9.86473 6.45783 10.8653 7.05842 11.3742 7.99747C11.883 8.93653 11.82 10.0662 11.2095 10.9479L5.74331 19.3138C5.18734 20.165 4.21254 20.6813 3.16448 20.6798Z" fill="#FB275D" /><path d="M12.4837 20.6798C11.381 20.6788 10.3658 20.105 9.83207 19.1812C9.29839 18.2574 9.33037 17.1291 9.91561 16.2344L15.3745 7.88839C15.9275 6.96417 16.9645 6.40391 18.0768 6.42851C19.189 6.45312 20.1979 7.05864 20.7057 8.00632C21.2135 8.95401 21.1387 10.0918 20.5108 10.971L15.0519 19.317C14.498 20.1643 13.5278 20.6792 12.4837 20.6798Z" fill="#FFCC00" /><path d="M21.5696 20.697C23.24 20.697 24.5942 19.3451 24.5942 17.6776C24.5942 16.01 23.24 14.6582 21.5696 14.6582C19.8991 14.6582 18.5449 16.01 18.5449 17.6776C18.5449 19.3451 19.8991 20.697 21.5696 20.697Z" fill="#00CA72" /><path d="M46.6181 7.14625C48.2761 7.14625 49.5913 7.64843 50.5638 8.65279C51.5522 9.65715 52.0464 11.0521 52.0464 12.8376V20.6334H47.9812V13.3876C47.9812 12.5268 47.75 11.8651 47.2877 11.4028C46.8413 10.9246 46.2195 10.6854 45.4224 10.6854C44.6253 10.6854 43.9956 10.9246 43.5333 11.4028C43.0869 11.8651 42.8637 12.5268 42.8637 13.3876V20.6334H38.7984V13.3876C38.7984 12.5268 38.5673 11.8651 38.1049 11.4028C37.6586 10.9246 37.0368 10.6854 36.2397 10.6854C35.4426 10.6854 34.8129 10.9246 34.3506 11.4028C33.9042 11.8651 33.681 12.5268 33.681 13.3876V20.6334H29.5918V7.28973H33.681V8.96366C34.0955 8.40568 34.6375 7.96727 35.3071 7.64843C35.9767 7.31364 36.7339 7.14625 37.5789 7.14625C38.5832 7.14625 39.476 7.36147 40.2571 7.79191C41.0543 8.22235 41.676 8.83612 42.1224 9.63324C42.5847 8.89989 43.2144 8.30206 44.0115 7.83973C44.8087 7.37741 45.6775 7.14625 46.6181 7.14625Z" fill="currentColor" /><path d="M60.2629 20.8247C58.9556 20.8247 57.7759 20.5457 56.7237 19.9877C55.6875 19.4297 54.8665 18.6326 54.2607 17.5964C53.6708 16.5601 53.3759 15.3485 53.3759 13.9616C53.3759 12.5905 53.6788 11.3869 54.2846 10.3506C54.8904 9.29845 55.7194 8.49337 56.7716 7.93539C57.8237 7.37741 59.0035 7.09842 60.3107 7.09842C61.618 7.09842 62.7977 7.37741 63.8499 7.93539C64.9021 8.49337 65.7311 9.29845 66.3369 10.3506C66.9427 11.3869 67.2456 12.5905 67.2456 13.9616C67.2456 15.3326 66.9347 16.5442 66.313 17.5964C65.7072 18.6326 64.8702 19.4297 63.8021 19.9877C62.7499 20.5457 61.5702 20.8247 60.2629 20.8247ZM60.2629 17.2855C61.0441 17.2855 61.7057 16.9985 62.2477 16.4246C62.8057 15.8507 63.0847 15.0297 63.0847 13.9616C63.0847 12.8934 62.8137 12.0724 62.2716 11.4985C61.7455 10.9246 61.0919 10.6376 60.3107 10.6376C59.5136 10.6376 58.852 10.9246 58.3259 11.4985C57.7998 12.0565 57.5368 12.8775 57.5368 13.9616C57.5368 15.0297 57.7919 15.8507 58.302 16.4246C58.8281 16.9985 59.4817 17.2855 60.2629 17.2855Z" fill="currentColor" /><path d="M76.8281 7.14625C78.3905 7.14625 79.634 7.6564 80.5586 8.6767C81.4992 9.68106 81.9695 11.068 81.9695 12.8376V20.6334H77.9042V13.3876C77.9042 12.4949 77.6731 11.8014 77.2107 11.3072C76.7484 10.813 76.1267 10.5659 75.3455 10.5659C74.5643 10.5659 73.9426 10.813 73.4803 11.3072C73.0179 11.8014 72.7868 12.4949 72.7868 13.3876V20.6334H68.6976V7.28973H72.7868V9.05932C73.2013 8.46945 73.7592 8.00713 74.4607 7.67234C75.1622 7.32161 75.9513 7.14625 76.8281 7.14625Z" fill="currentColor" /><path d="M83.2806 13.9376C83.2806 12.5666 83.5357 11.363 84.0458 10.3267C84.5719 9.29048 85.2814 8.49337 86.1741 7.93539C87.0669 7.37741 88.0633 7.09842 89.1633 7.09842C90.0401 7.09842 90.8372 7.28176 91.5546 7.64843C92.288 8.0151 92.8619 8.50931 93.2764 9.13105V2.9375H97.3656V20.6334H93.2764V18.7203C92.8938 19.358 92.3438 19.8681 91.6264 20.2508C90.9249 20.6334 90.1039 20.8247 89.1633 20.8247C88.0633 20.8247 87.0669 20.5457 86.1741 19.9877C85.2814 19.4138 84.5719 18.6087 84.0458 17.5725C83.5357 16.5203 83.2806 15.3087 83.2806 13.9376ZM93.2764 13.9616C93.2764 12.9412 92.9894 12.1362 92.4155 11.5463C91.8575 10.9564 91.172 10.6615 90.359 10.6615C89.5459 10.6615 88.8524 10.9564 88.2785 11.5463C87.7205 12.1202 87.4415 12.9173 87.4415 13.9376C87.4415 14.9579 87.7205 15.771 88.2785 16.3768C88.8524 16.9667 89.5459 17.2616 90.359 17.2616C91.172 17.2616 91.8575 16.9667 92.4155 16.3768C92.9894 15.7869 93.2764 14.9819 93.2764 13.9616Z" fill="currentColor" /><path d="M98.7935 13.9376C98.7935 12.5666 99.0485 11.363 99.5587 10.3267C100.085 9.29048 100.794 8.49337 101.687 7.93539C102.58 7.37741 103.576 7.09842 104.676 7.09842C105.617 7.09842 106.438 7.28973 107.139 7.67234C107.857 8.05496 108.407 8.55714 108.789 9.17888V7.28973H112.878V20.6334H108.789V18.7442C108.391 19.366 107.833 19.8681 107.115 20.2508C106.414 20.6334 105.593 20.8247 104.652 20.8247C103.568 20.8247 102.58 20.5457 101.687 19.9877C100.794 19.4138 100.085 18.6087 99.5587 17.5725C99.0485 16.5203 98.7935 15.3087 98.7935 13.9376ZM108.789 13.9616C108.789 12.9412 108.502 12.1362 107.928 11.5463C107.37 10.9564 106.685 10.6615 105.872 10.6615C105.059 10.6615 104.365 10.9564 103.791 11.5463C103.233 12.1202 102.954 12.9173 102.954 13.9376C102.954 14.9579 103.233 15.771 103.791 16.3768C104.365 16.9667 105.059 17.2616 105.872 17.2616C106.685 17.2616 107.37 16.9667 107.928 16.3768C108.502 15.7869 108.789 14.9819 108.789 13.9616Z" fill="currentColor" /><path d="M128.75 7.28973L120.38 26.9704H115.98L119.041 20.179L113.613 7.28973H118.18L121.265 15.6355L124.326 7.28973H128.75Z" fill="currentColor" /><path d="M130.301 17.7235C130.301 17.1047 130.425 16.5659 130.672 16.1072C130.92 15.6412 131.262 15.2808 131.699 15.026C132.143 14.7711 132.649 14.6437 133.217 14.6437C133.952 14.6437 134.556 14.8221 135.03 15.1789C135.51 15.5356 135.827 16.0307 135.98 16.6642H134.91C134.808 16.3001 134.607 16.0125 134.309 15.8014C134.018 15.5902 133.654 15.4847 133.217 15.4847C132.649 15.4847 132.19 15.6813 131.841 16.0744C131.491 16.4603 131.316 17.01 131.316 17.7235C131.316 18.4444 131.491 19.0013 131.841 19.3945C132.19 19.7877 132.649 19.9843 133.217 19.9843C133.654 19.9843 134.018 19.8823 134.309 19.6785C134.6 19.4746 134.8 19.1834 134.91 18.8048H135.98C135.82 19.4164 135.499 19.9078 135.019 20.2791C134.538 20.6432 133.938 20.8252 133.217 20.8252C132.649 20.8252 132.143 20.6978 131.699 20.443C131.262 20.1881 130.92 19.8277 130.672 19.3617C130.425 18.8958 130.301 18.3497 130.301 17.7235Z" fill="currentColor" /><path d="M151.028 14.6328C151.494 14.6328 151.909 14.7311 152.273 14.9277C152.637 15.117 152.925 15.4046 153.136 15.7905C153.347 16.1764 153.452 16.646 153.452 17.1993V20.7269H152.469V17.3413C152.469 16.7443 152.32 16.2892 152.022 15.9761C151.73 15.6558 151.334 15.4956 150.831 15.4956C150.314 15.4956 149.903 15.6631 149.597 15.998C149.291 16.3256 149.138 16.8025 149.138 17.4287V20.7269H148.156V17.3413C148.156 16.7443 148.006 16.2892 147.708 15.9761C147.417 15.6558 147.02 15.4956 146.517 15.4956C146 15.4956 145.589 15.6631 145.283 15.998C144.977 16.3256 144.825 16.8025 144.825 17.4287V20.7269H143.831V14.742H144.825V15.6048C145.021 15.2917 145.283 15.0515 145.611 14.884C145.946 14.7165 146.313 14.6328 146.714 14.6328C147.216 14.6328 147.66 14.7457 148.046 14.9714C148.432 15.1971 148.72 15.5284 148.909 15.9652C149.077 15.5429 149.353 15.2153 149.739 14.9823C150.125 14.7493 150.555 14.6328 151.028 14.6328Z" fill="currentColor" /><path d="M139.756 20.8252C139.195 20.8252 138.685 20.6978 138.227 20.443C137.775 20.1881 137.418 19.8277 137.156 19.3617C136.901 18.8885 136.774 18.3424 136.774 17.7235C136.774 17.112 136.905 16.5732 137.167 16.1072C137.437 15.6339 137.801 15.2735 138.259 15.026C138.718 14.7712 139.231 14.6437 139.799 14.6437C140.367 14.6437 140.88 14.7712 141.339 15.026C141.798 15.2735 142.158 15.6303 142.42 16.0963C142.69 16.5622 142.824 17.1047 142.824 17.7235C142.824 18.3424 142.686 18.8885 142.409 19.3617C142.14 19.8277 141.772 20.1881 141.306 20.443C140.84 20.6978 140.323 20.8252 139.756 20.8252ZM139.756 19.9515C140.112 19.9515 140.447 19.8678 140.76 19.7003C141.073 19.5328 141.325 19.2817 141.514 18.9467C141.71 18.6118 141.809 18.2041 141.809 17.7235C141.809 17.243 141.714 16.8353 141.525 16.5004C141.335 16.1654 141.088 15.9179 140.782 15.7577C140.476 15.5902 140.145 15.5065 139.788 15.5065C139.424 15.5065 139.089 15.5902 138.784 15.7577C138.485 15.9179 138.245 16.1654 138.063 16.5004C137.881 16.8353 137.79 17.243 137.79 17.7235C137.79 18.2114 137.877 18.6227 138.052 18.9577C138.234 19.2926 138.474 19.5438 138.773 19.7112C139.071 19.8714 139.399 19.9515 139.756 19.9515Z" fill="currentColor" /><path d="M127.838 20.7784C127.563 20.7784 127.335 20.6951 127.153 20.5284C126.98 20.3545 126.893 20.1408 126.893 19.8872C126.893 19.6337 126.98 19.4236 127.153 19.2569C127.335 19.083 127.563 18.9961 127.838 18.9961C128.106 18.9961 128.327 19.083 128.501 19.2569C128.675 19.4236 128.762 19.6337 128.762 19.8872C128.762 20.1408 128.675 20.3545 128.501 20.5284C128.327 20.6951 128.106 20.7784 127.838 20.7784Z" fill="currentColor" /></svg>;
}
// Official Higgsfield mark, traced from the owner's own app-icon image (potrace on the real pixels, not redrawn from memory). It's a mark only
// (no wordmark), so the button still shows the "Higgsfield AI" text label next to it, same as Railway.
function HiggsfieldIcon() {
  return <svg width="18" height="18" viewBox="0 0 1000 1000" fill="currentColor" aria-hidden="true" focusable="false"><g transform="translate(0,1000) scale(0.1,-0.1)"><path d="M3755 8294c-256-35-492-123-698-257-92-60-100-66-252-202-191-172-370-322-452-379-101-70-246-140-349-167-158-42-364-35-568 17-48 13-60 13-67 2-5-7-9-183-9-390l0-378 37-16c42-18 90-33 208-65 66-18 109-21 250-22 107-1 188 4 220 12 28 7 68 17 90 23 324 84 674 312 950 618 214 237 331 337 483 413 49 25 123 53 165 63 73 17 78 17 144-1 58-16 76-26 120-71 141-145 132-361-25-579-140-194-306-333-783-659-450-308-761-576-964-831-83-104-145-189-145-199 0-3-14-28-31-56-124-201-185-480-161-728 20-201 53-320 142-502 85-176 247-366 390-458 263-168 600-245 872-197 345 60 666 282 1042 720 150 175 182 216 486 620 284 378 327 432 496 630 323 378 607 577 934 656 74 18 329 18 395 0 176-48 256-91 372-203 146-140 251-390 241-573-4-69 16-58-188-105-237-55-376-104-583-206-109-54-291-157-307-174-3-3-36-28-75-55-542-379-999-1033-1100-1574-86-464 180-972 624-1192 181-90 325-123 531-123 300 0 531 72 809 252 265 173 513 469 676 807 113 234 166 382 235 655 27 107 36 152 74 373 14 77 46 364 46 407 0 19 9 20 298 22l297 3 0 415 0 415-296 3-296 2-17 133c-26 197-92 461-146 582-9 22-21 51-25 65-13 43-131 273-178 347-191 298-435 502-727 608-287 103-669 97-935-15-276-116-512-286-785-566-197-202-355-390-665-794-252-328-238-310-339-435-106-130-224-260-333-368-240-237-495-347-676-292-233 70-361 273-327 516 15 102 25 135 69 217 90 166 294 345 766 673 352 245 489 355 665 536 413 421 550 695 550 1096 0 287-73 487-241 661-118 123-271 206-464 252-58 14-404 27-470 18zm3505-4071c0-25-21-197-30-245-5-32-15-86-21-120-94-523-355-1000-660-1204-179-119-325-142-464-73-106 53-172 130-199 236-21 80-20 93 9 208 65 256 272 569 520 784 107 93 214 169 273 195 23 11 47 25 53 33 25 30 250 125 384 163 44 12 85 24 90 25 20 6 45 5 45-2z" /></g></svg>;
}
// Official NordVPN mark + wordmark (traced from the owner's own logo image via potrace on the real pixels,
// not redrawn from memory -- same discipline as Higgsfield's mark). It already spells the name, so the
// button shows no separate text label, same as monday/ElevenLabs. Colors kept as sampled from the source
// image (#4580FF mountain, #2C3038 wordmark), not currentColor, since this is a fixed two-tone brand mark.
function NordVpnIcon() {
  return <svg viewBox="17 131 703 151" fill="none" aria-hidden="true" focusable="false">
    <g transform="translate(0.000000,414.000000) scale(0.100000,-0.100000)">
      <path fill="#4580FF" d="M967 2815 c-575 -109 -923 -678 -751 -1228 27 -86 90 -214 125 -257 11 -14 18 -20 15 -13 -3 6 -2 13 3 15 5 1 104 158 221 348 117 190 218 353 225 362 10 15 22 -2 89 -118 43 -73 79 -134 81 -134 1 0 -6 37 -17 83 -11 45 -18 93 -16 107 4 26 178 330 189 330 3 0 73 -115 155 -255 81 -139 150 -253 151 -251 2 2 -5 43 -16 92 l-20 89 20 32 c12 18 24 33 27 33 4 0 108 -164 232 -365 124 -201 230 -364 235 -362 19 6 126 232 147 312 31 116 31 356 0 469 -97 353 -358 611 -704 697 -111 27 -288 33 -391 14z" />
      <path fill="#2C3038" d="M2650 2028 l0 -368 70 0 70 0 0 250 c0 138 4 250 8 250 5 0 84 -113 176 -250 l167 -251 72 3 72 3 3 363 2 362 -75 0 -76 0 1 -231 c1 -127 0 -233 -3 -235 -2 -2 -74 101 -160 230 l-156 235 -86 3 -85 3 0 -367z M4788 2393 l-68 -4 0 -139 c0 -129 -6 -160 -26 -129 -11 19 -87 49 -123 49 -134 1 -241 -115 -241 -260 1 -105 48 -188 134 -232 67 -35 190 -23 231 22 21 24 35 17 35 -16 0 -23 3 -24 65 -24 l65 0 0 370 c0 204 -1 369 -2 368 -2 -1 -33 -3 -70 -5z m-103 -387 c57 -61 53 -140 -11 -195 -40 -35 -86 -41 -135 -16 -64 34 -89 129 -50 189 27 41 57 55 115 56 43 0 53 -4 81 -34z M4920 2388 c0 -7 226 -637 252 -701 11 -28 11 -28 96 -25 l86 3 133 365 c73 201 133 365 133 365 0 0 -36 -1 -79 -3 -63 -3 -81 -7 -86 -20 -4 -9 -45 -129 -92 -267 -47 -137 -89 -253 -92 -258 -4 -4 -50 117 -102 269 l-94 276 -78 1 c-42 1 -77 -1 -77 -5z M6393 2392 l-83 -3 0 -364 0 -365 70 0 70 0 2 258 3 257 173 -257 172 -258 75 0 75 0 0 368 0 367 -75 -3 -75 -4 0 -236 0 -237 -156 235 c-86 129 -159 237 -163 240 -3 3 -43 4 -88 2z M5690 2025 l0 -365 75 0 74 0 3 133 3 132 90 2 c110 2 162 16 210 56 52 42 75 97 75 180 0 104 -38 164 -130 206 -40 18 -65 21 -222 21 l-178 0 0 -365z m325 221 c39 -17 55 -42 55 -86 0 -72 -44 -100 -155 -100 l-75 0 0 100 0 100 70 0 c39 0 86 -6 105 -14z M7065 2370 c-27 -30 -25 -88 4 -111 13 -11 28 -19 33 -19 6 0 -1 9 -16 21 -18 14 -26 30 -26 52 0 37 7 49 35 65 15 9 16 11 4 12 -9 0 -24 -9 -34 -20z M7164 2369 c19 -15 26 -30 26 -54 0 -24 -7 -39 -26 -54 -15 -12 -22 -21 -16 -21 27 0 56 39 56 75 0 36 -29 75 -56 75 -6 0 1 -9 16 -21z M7090 2321 c0 -22 5 -43 10 -46 6 -3 10 3 10 14 0 27 17 27 25 1 11 -33 20 -23 20 23 0 40 -1 42 -32 45 -32 3 -33 2 -33 -37z m50 14 c0 -8 -7 -15 -15 -15 -8 0 -15 7 -15 15 0 8 7 15 15 15 8 0 15 -7 15 -15z M3554 2160 c-156 -48 -231 -227 -156 -370 108 -209 447 -168 502 61 28 118 -26 235 -135 291 -45 24 -161 33 -211 18z m123 -120 c25 0 73 -53 83 -91 15 -53 -1 -99 -46 -139 -106 -92 -258 48 -186 172 19 35 87 71 117 63 11 -3 25 -5 32 -5z M4223 2159 c-37 -7 -83 -35 -83 -49 0 -6 -4 -10 -10 -10 -5 0 -10 14 -10 30 l0 30 -65 0 -65 0 0 -250 0 -250 64 0 64 0 4 138 c2 114 6 142 23 169 23 39 76 67 116 61 l29 -5 0 68 c0 74 -7 81 -67 68z" />
    </g>
  </svg>;
}
const PARTNER_ICON = { railway: RailwayIcon, monday: MondayIcon, elevenlabs: ElevenLabsIcon, higgsfield: HiggsfieldIcon, nordvpn: NordVpnIcon };
const PARTNER_WORDMARK = { monday: true, elevenlabs: true, nordvpn: true };   // true: the icon already spells the name, so the button shows no separate text label

export default function EntryCheckout({ onEnter, reference = '', busy = false, error = '' }) {
  // 'monthly' | 'yearly' | 'raas' (pay per real Toolbook action, US$0.67 each — see checkout-data.js).
  const [plan, setPlan] = useState('monthly'), [rd, setRd] = useState(true);
  const [cedula, setCedula] = useState(''), [fiscal, setFiscal] = useState(false), [partners, setPartners] = useState({});
  const [raas, setRaas] = useState(null);
  // Verificación de la cédula dominicana en el servidor (dígito verificador + registro de la DGII, /api/pro/cedula).
  const [check, setCheck] = useState({ state: 'idle' });
  const yearly = plan === 'yearly', isRaas = plan === 'raas';
  const root = useRef(null), back = useRef(null), identity = useRef(null);
  useEffect(() => {
    let live = true;
    const read = () => fetch('/api/platform-raas', { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then(r => r.json()).then(d => { if (live && d?.ok) setRaas(d); }).catch(() => {});
    read();
    const poll = setInterval(read, 30000);
    return () => { live = false; clearInterval(poll); };
  }, []);
  const cedulaDigits = cedula.replace(/\D/g, '');
  useEffect(() => {
    if (!rd || cedulaDigits.length !== 11) { setCheck({ state: 'idle' }); return; }
    const abort = new AbortController();
    setCheck({ state: 'checking', cedula });
    const timer = setTimeout(() => {
      fetch('/api/pro/cedula', { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: abort.signal,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ cedula: cedulaDigits }) })
        .then(async r => { const d = await r.json().catch(() => null); if (!r.ok || !d?.ok) throw new Error(d?.error || 'No se pudo verificar ahora.'); return d; })
        .then(d => setCheck({ state: 'done', result: d }))
        .catch(e => { if (!abort.signal.aborted) setCheck({ state: 'error', error: e.message }); });
    }, 350);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [rd, cedulaDigits]);
  const verification = check.state === 'done' ? check.result : null;
  const order = checkoutOrder({ yearly, raas: isRaas ? (raas || { month: '', rate: RAAS_RATE, items: [], totalClicks: 0, totalUsd: 0 }) : null, rd, cedula, fiscal, reference, partners, verification });
  const localOk = cedulaChecksumOk(cedulaDigits);
  const cedulaStatus = !rd || cedulaDigits.length !== 11 ? null
    : check.state === 'checking' ? { tone: 'info', text: 'Verificando cédula en la DGII…' }
    : check.state === 'error' ? (localOk ? { tone: 'ok', text: `Cédula dominicana válida (dígito verificador correcto). ${check.error}` } : { tone: 'bad', text: 'El dígito verificador no corresponde a una cédula dominicana. Revisa el número.' })
    : verification?.dgii?.status === 'found' ? { tone: 'ok', text: `Cédula dominicana verificada en la DGII: ${verification.dgii.name || 'contribuyente inscrito'}${verification.dgii.state ? ` · ${verification.dgii.state.toLowerCase()}` : ''}` }
    : verification?.valid && verification?.dgii?.status === 'not_found' ? { tone: 'ok', text: 'Cédula dominicana válida. No está inscrita como contribuyente en la DGII; puedes pagar igual.' }
    : verification?.valid ? { tone: 'ok', text: 'Cédula dominicana válida (dígito verificador correcto). La DGII no respondió ahora.' }
    : verification ? { tone: 'bad', text: 'Este número no es una cédula dominicana válida: el dígito verificador no coincide y no figura en la DGII.' }
    : null;
  const setPartner = (key, value) => setPartners(ps => ({ ...ps, [key]: value }));
  const discounted = !isRaas && Object.keys(order.partners).length > 0;
  const promo = order.promo;
  // Cuenta atrás de la promoción: se actualiza cada minuto y la franja desaparece sola al terminar.
  const [, tick] = useState(0);
  useEffect(() => { if (!promo) return; const t = setInterval(() => tick(n => n + 1), 60000); return () => clearInterval(t); }, [promo]);
  const promoLeft = promo ? Math.max(0, promo.endsAt - Date.now()) : 0;
  const promoDays = Math.floor(promoLeft / 86400000), promoHours = Math.floor(promoLeft % 86400000 / 3600000), promoMinutes = Math.floor(promoLeft % 3600000 / 60000);
  useLayoutEffect(() => {
    const oldFocus = document.activeElement;
    const targets = [...document.querySelectorAll('body > main, body > footer, .code-access-root')];
    const prior = targets.map(n => n.inert);
    targets.forEach(n => { n.inert = true; });
    document.body.classList.add('hco-open'); back.current?.focus();
    return () => {
      document.body.classList.remove('hco-open');
      targets.forEach((n, i) => { n.inert = prior[i]; });
      oldFocus?.focus?.();
    };
  }, []);
  const keyDown = event => {
    if (event.key === 'Escape') { event.preventDefault(); if (!busy) onEnter(); return; }
    if (event.key !== 'Tab') return;
    const nodes = [...root.current.querySelectorAll('button,input,a[href]')].filter(n => !n.disabled && n.offsetParent !== null);
    if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes.at(-1)?.focus(); }
    else if (!event.shiftKey && document.activeElement === nodes.at(-1)) { event.preventDefault(); nodes[0]?.focus(); }
  };
  return createPortal(<div id="hashcodEntryCheckout" className="hco-backdrop">
    <section ref={root} className="hco-checkout" role="dialog" aria-modal="true" aria-labelledby="hco-title" onKeyDown={keyDown}>
      <aside className="hco-summary" aria-label="Resumen de la suscripción">
        <div className="hco-header"><button ref={back} type="button" aria-label="Volver" className="hco-back" onClick={onEnter} disabled={busy}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        </button><Brand /></div>
        <div className="hco-pricing">
          {promo && <div className="hco-promo" role="note" aria-label={`${promo.label}: ${promo.rate * 100}% de descuento hasta el ${promo.until}`}>
            <span className="hco-promo-badge">{promo.label}</span>
            <strong>−{promo.rate * 100}% en Hashcod Pro</strong>
            <span className="hco-promo-time">Termina en {promoDays > 0 ? `${promoDays} d ` : ''}{promoHours} h {String(promoMinutes).padStart(2, '0')} min · hasta el {promo.until}</span>
          </div>}
          <div className="hco-pricing-head"><span>Suscribirse a Hashcod Pro</span>
            <div className="hco-partner-links">{AFFILIATE_PARTNERS.map(p => { const Icon = PARTNER_ICON[p.key]; return <a key={p.key} className="hco-railway" href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`${p.label} (enlace de Hashcod)`} title={p.label}><Icon />{!PARTNER_WORDMARK[p.key] && <span>{p.label}</span>}</a>; })}</div>
          </div>
          <div>{(discounted || (promo && order.total > 0)) && <s className="hco-price-was">{order.planAmount}</s>}<strong>{order.amount}</strong><span>{isRaas ? `US$${RAAS_RATE.toFixed(2)} / acción` : yearly ? 'por año' : 'por mes'}</span></div>
          {isRaas
            ? <p className="hco-first-payment">{raas ? `${raas.totalClicks} acción${raas.totalClicks === 1 ? '' : 'es'} de herramientas este mes (${raas.month})` : 'Cargando tu consumo de este mes…'}</p>
            : <p className="hco-first-payment">Incluye la primera tokenización</p>}
          {!isRaas && AFFILIATE_PARTNERS.filter(p => p.plans || p.discount > 0).map(p => p.plans
            ? <div key={p.key} className="hco-railway-plan"><label htmlFor={`hco-plan-${p.key}`}>Ya me suscribí a {p.label}: ¿con qué plan?</label>
                <select id={`hco-plan-${p.key}`} value={partners[p.key] || ''} onChange={e => setPartner(p.key, e.target.value || undefined)}>
                  <option value="">No me he suscrito</option>
                  {p.plans.map(pl => <option key={pl.key} value={pl.key}>{pl.label} (−{pl.discount * 100}%)</option>)}
                </select></div>
            : <label key={p.key} className="hco-railway-discount"><input type="checkbox" checked={!!partners[p.key]} onChange={e => setPartner(p.key, e.target.checked || undefined)} />
                Ya me suscribí a {p.label} con este enlace (−{p.discount * 100}%)</label>)}
          {discounted && <p className="hco-railway-note">El asesor comprueba tu registro en el panel correspondiente antes de confirmar el precio con descuento.</p>}
        </div>
        <div className="hco-billing" role="group" aria-label="Facturación">
          <button type="button" aria-pressed={plan === 'monthly'} onClick={() => setPlan('monthly')}>Mensual</button>
          <button type="button" aria-pressed={plan === 'yearly'} onClick={() => setPlan('yearly')}>Anual · −20%</button>
          <button type="button" aria-pressed={isRaas} onClick={() => setPlan('raas')}>RaaS · por uso</button>
        </div>
        {isRaas
          ? <div className="hco-totals">
              {order.raasItems.length === 0
                ? <div><span><strong>Sin acciones registradas este mes</strong><small>El total sube a medida que usas herramientas del Toolbook</small></span><span>{formatUsd(0, 2)}</span></div>
                : order.raasItems.map(item => <div key={item.key}><span><strong>{item.label}</strong><small>{item.count} × US${RAAS_RATE.toFixed(2)}</small></span><span>{formatUsd(item.usd, 2)}</span></div>)}
              {promo && order.raasItems.length > 0 && <div className="hco-promo-line"><span><strong>{promo.label}</strong><small>Hasta el {promo.until}</small></span><span>−{promo.rate * 100}%</span></div>}
              <div><strong>Total a pagar este mes</strong><strong>{order.amount}</strong></div>
            </div>
          : <div className="hco-totals"><div><span><strong>Hashcod Pro</strong><small>Acceso completo a la plataforma, IA y almacenamiento en la nube</small></span><span>{order.planAmount}</span></div>
              {promo && <div className="hco-promo-line"><span><strong>{promo.label}</strong><small>Hasta el {promo.until}</small></span><span>−{promo.rate * 100}%</span></div>}
              <div><span><strong>Primera tokenización</strong><small>Incluida en Hashcod Pro</small></span><span>Incluida</span></div>
              {AFFILIATE_PARTNERS.filter(p => order.partners[p.key]).map(p => <div key={p.key}><span><strong>Descuento {p.label}</strong><small>El asesor lo confirma antes de emitir el código</small></span><span>−{partnerDiscount(p, order.partners[p.key]) * 100}%</span></div>)}
              <div><strong>Total a pagar hoy</strong><strong>{order.amount}</strong></div></div>}
        {!isRaas && <section className="hco-extras" aria-labelledby="hco-extras-title">
          <h2 id="hco-extras-title">Se contratan aparte</h2>
          <p>No están incluidos en Hashcod Pro ni en el total. Pídelos al asesor por WhatsApp.</p>
          {SEPARATE_EXTRAS.map(x => { const Icon = EXTRA_ICON[x.key]; return <div key={x.key} className="hco-extra" data-extra={x.key}>
            <span className={`hco-extra-icon hco-extra-icon--${x.key}`}><Icon /></span>
            <span className="hco-extra-name"><strong>{x.label}</strong><small>{x.detail}</small></span>
            <span className="hco-extra-price">{x.price}{x.priceNote && <small>{x.priceNote}</small>}</span></div>; })}
        </section>}
        {isRaas
          ? <div className="hco-benefits"><strong>Cómo funciona</strong><ul><li>US${RAAS_RATE.toFixed(2)} por cada acción real de herramienta (abrir Cuaderno de IA, Diagramas, Backend, etc.)</li><li>Se acumula durante el mes; nada de navegación o clics de interfaz se cuenta</li><li>Al cerrar el mes, pides el total acumulado por WhatsApp como cualquier otro plan</li></ul></div>
          : <div className="hco-benefits"><strong>Qué incluye</strong><ul><li>Acceso a la Toolbook</li><li>Permiso de IA</li><li>Uso de las Herramientas</li><li>+20 solicitudes /mes <small>(25 solicitudes al mes)</small></li></ul></div>}
        <CodecPreview />
        <CheckoutFaq />
        <div className="hco-summary-footer"><span>Cancela cuando quieras</span><span aria-hidden="true">·</span><span>Confirmación directa por WhatsApp</span></div>
      </aside>
      <div className="hco-form"><div className="hco-form-inner">
        <h1 id="hco-title">Pagar por WhatsApp</h1>
        <div className="hco-field"><label htmlFor="hco-cedula">Número de cédula</label>
          <input ref={identity} id="hco-cedula" inputMode="numeric" autoComplete="off" maxLength={13} placeholder="000-0000000-0" value={cedula} aria-describedby="hco-cedula-hint" aria-invalid={rd && cedula.length > 0 && !order.valid} onChange={e => setCedula(formatCedula(e.target.value))} />
          {cedulaStatus ? <p id="hco-cedula-hint" className="hco-cedula-status" data-tone={cedulaStatus.tone} role="status" aria-live="polite">{cedulaStatus.tone === 'info' ? <span className="hco-cedula-spin" aria-hidden="true" /> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{cedulaStatus.tone === 'ok' ? <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></> : <><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></>}</svg>}<span>{cedulaStatus.text}</span></p>
            : <small id="hco-cedula-hint">{rd ? 'Requerida para facturar en RD: 11 dígitos. Se verifica con la DGII.' : 'No se requiere para otro país; no se incluye en el mensaje.'}</small>}
        </div>
        <div className="hco-field" role="group" aria-label="País de facturación"><span>País de facturación</span><div className="hco-choice">
          <button type="button" aria-pressed={rd} onClick={() => setRd(true)}><DominicanFlag />República Dominicana</button>
          <button type="button" aria-pressed={!rd} onClick={() => setRd(false)}>Otro país</button>
        </div></div>
        <ol className="hco-steps">{[
          'Pulsa el botón: se abre WhatsApp con tu pedido ya escrito (plan, período, país y total).',
          'Envía el mensaje. Un asesor de Hashcod te responde con las instrucciones de pago.',
          'Al confirmar tu pago, el asesor te envía un código. Valídalo aquí para activar tu suscripción.',
        ].map((text, i) => <li key={text}><span>{i + 1}</span><p>{text}</p></li>)}</ol>
        <a className="hco-pay" href={reference ? order.href : undefined} aria-disabled={!order.valid || !reference} target="_blank" rel="noopener noreferrer" onClick={e => { if (!order.valid || !reference) { e.preventDefault(); identity.current?.focus(); } }}><WhatsappIcon />Pagar {order.amount} por WhatsApp</a>
        <p className="hco-verification">Después de confirmar el pago, el administrador activará Hashcod Pro en tu cuenta.</p>
        <div className="hco-field hco-fiscal" role="group" aria-label="Comprobante fiscal"><span>¿Quieres comprobante fiscal?</span><div className="hco-choice">
          <button type="button" aria-pressed={fiscal} onClick={() => setFiscal(true)}>Sí</button>
          <button type="button" aria-pressed={!fiscal} onClick={() => setFiscal(false)}>No</button>
        </div><small>{fiscal ? 'Se solicitará con tu pedido. El asesor te pedirá por WhatsApp los datos para emitirlo.' : 'Se emitirá solo el recibo de pago, sin comprobante fiscal.'}</small></div>
        <div className="hco-divider"><span />o<span /></div>
        <button type="button" className="hco-free" onClick={onEnter} disabled={busy}>{busy ? 'Entrando…' : 'Entrar Gratis'}</button>
        <p className="hco-free-note">El acceso gratuito permite explorar la presentación y los planes. Toolbook, herramientas, nube y PSOT requieren un código de pago válido.</p>
        {error && <p className="hco-error" role="alert">{error}</p>}
        <p className="hco-knowledge">¿No tienes dinero para pagar? ¡Paga con tu conocimiento en el área de software!</p>
        <p className="hco-privacy">La cédula se pide para la coordinación de facturación y solo se incluye en el mensaje de WhatsApp si seleccionas República Dominicana. Para verificarla, nuestro servidor la busca en el listado oficial de contribuyentes de la DGII cargado en la plataforma y, si no está disponible, en el registro público a través del servicio de MegaPlus (rnc.megaplus.com.do); la cédula que escribes no se guarda. No pedimos datos de tarjeta y nunca compartas contraseñas por WhatsApp.</p>
        <a className="hco-policy" href="/privacy" target="_blank" rel="noopener noreferrer">Use and Privacy Policy</a>
        <div className="hco-domain"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>hashcodcodespace.dev</div>
        <div className="hco-business"><span>RNC: <strong>402-0936929-3</strong></span><span>Registro Mercantil: <strong>3323LV-PF</strong></span></div>
      </div></div>
    </section>
  </div>, document.body);
}

