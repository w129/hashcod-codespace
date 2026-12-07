import React, { useEffect, useState } from 'react';
import './landing.css';

// Public visitor-only introduction (second screen after #hashcodPlatformIntro).
// The authenticated platform is not changed.
const DISMISSED_KEY = 'hashcodLandingDone';
export const START_MODE_KEY = 'hashcodAuthStartMode';

const HERO_ART_SRC = '/assets/landing/hashcod-neoclassical-hero.webp';

function isPlatformIntroActive() {
  if (typeof document === 'undefined') return false;
  const intro = document.getElementById('hashcodPlatformIntro');
  return Boolean(intro && !intro.classList.contains('is-leaving'));
}

function go(mode) {
  try {
    sessionStorage.setItem(DISMISSED_KEY, '1');
    sessionStorage.setItem(START_MODE_KEY, mode);
  } catch (_) {
    // Storage can be disabled; still open the existing authentication flow.
  }
  window.dispatchEvent(new CustomEvent('hashcod:landing-done', { detail: { mode } }));
}

function scrollToSection(id) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Monochrome Hashcod Codespace geometric mark (adapted from favicon.svg). */
function HashcodMark({ className = 'hlp-brand-mark' }) {
  return (
    <svg className={className} viewBox="0 0 512 512" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M128 344H80C60.118 344 44 327.882 44 308V104C44 84.118 60.118 68 80 68H432C451.882 68 468 84.118 468 104V308C468 327.882 451.882 344 432 344H384"
        stroke="currentColor"
        strokeWidth="38"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M247.5 278.5C251.2 272.1 260.8 272.1 264.5 278.5L380.5 448.2C384.5 454.9 379.7 460 372 460H140C132.3 460 127.5 454.9 131.5 448.2L247.5 278.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Official NIST wordmark (public domain, US Federal Government / Wikimedia Commons). */
function NistLogo({ className = 'hlp-nist-logo' }) {
  return (
    <svg className={className} viewBox="0 0 646 170.3" fill="currentColor" role="img" aria-label="NIST" xmlns="http://www.w3.org/2000/svg">
      <path d="M45 0C20 0 0 20 0 45v125h40V45c0-4 5-6 8.5-3.5l104.9 115.1c29 29 77 8 77-31V-.4h-40v126c0 4-5 6-8.3 3.5L77.6 14.1c-10-10-18-14-32.5-14M250.2 0v125a45 45 0 0 0 45 45H463a52.5 52.5 0 0 0 0-105H357.8a12.5 12.5 0 0 1 0-25h177.5v130h40V40h70V0H357.8a52.5 52.5 0 0 0 0 105h105a12.5 12.5 0 0 1 0 25H295.3a5 5 0 0 1-5-5V0z" />
    </svg>
  );
}

/** Authentic official / canonical icons for each standard in the custody strip. */
function StandardIcon({ kind }) {
  switch (kind) {
    case 'mldsa':
      return <NistLogo className="hlp-std-nist" />;
    case 'sha':
      /* Official OpenSSL logo (Simple Icons), tightly framed viewBox */
      return (
        <svg className="hlp-std-openssl" viewBox="0 8.8 24 5.5" fill="currentColor" aria-hidden="true">
          <path d="M1.961,13.532c-0.303,0-0.575-0.052-0.818-0.157c-0.243-0.105-0.448-0.25-0.616-0.437 c-0.168-0.187-0.298-0.408-0.389-0.664C0.046,12.018,0,11.741,0,11.442c0-0.299,0.046-0.576,0.137-0.832 c0.091-0.256,0.221-0.477,0.389-0.664C0.695,9.759,0.9,9.613,1.143,9.508c0.243-0.105,0.516-0.157,0.818-0.157 c0.303,0,0.575,0.052,0.818,0.157c0.243,0.105,0.448,0.25,0.616,0.437c0.168,0.187,0.298,0.408,0.389,0.664 c0.091,0.256,0.137,0.533,0.137,0.832c0,0.299-0.046,0.576-0.137,0.832c-0.092,0.256-0.221,0.477-0.389,0.664 c-0.168,0.187-0.374,0.333-0.616,0.437C2.536,13.479,2.264,13.532,1.961,13.532z M1.961,13.089c0.235,0,0.443-0.042,0.622-0.126 s0.331-0.199,0.454-0.345c0.123-0.146,0.216-0.319,0.277-0.521c0.062-0.202,0.092-0.42,0.092-0.656 c0-0.235-0.031-0.454-0.092-0.656c-0.062-0.202-0.154-0.376-0.277-0.524c-0.123-0.148-0.275-0.263-0.454-0.347 S2.197,9.789,1.961,9.789c-0.235,0-0.443,0.042-0.622,0.126c-0.179,0.084-0.331,0.2-0.454,0.347 c-0.123,0.148-0.216,0.322-0.277,0.524c-0.062,0.202-0.092,0.42-0.092,0.656c0,0.235,0.031,0.454,0.092,0.656 c0.062,0.202,0.154,0.375,0.277,0.521c0.123,0.146,0.275,0.261,0.454,0.345C1.519,13.047,1.726,13.089,1.961,13.089z M4.455,10.551 h0.454v0.409H4.92c0.108-0.149,0.237-0.266,0.387-0.35c0.149-0.084,0.331-0.126,0.544-0.126c0.183,0,0.351,0.035,0.504,0.104 c0.153,0.069,0.284,0.168,0.392,0.297c0.108,0.129,0.193,0.289,0.255,0.479c0.062,0.191,0.092,0.405,0.092,0.644 c0,0.232-0.029,0.442-0.087,0.63c-0.058,0.189-0.141,0.349-0.249,0.482c-0.108,0.133-0.241,0.234-0.398,0.305 c-0.157,0.071-0.333,0.106-0.527,0.106c-0.198,0-0.37-0.032-0.516-0.095c-0.146-0.063-0.278-0.174-0.398-0.331H4.909v1.557H4.455 V10.551z M5.8,13.151c0.138,0,0.26-0.029,0.364-0.087c0.105-0.058,0.191-0.137,0.261-0.238c0.069-0.101,0.12-0.22,0.154-0.359 c0.034-0.138,0.05-0.289,0.05-0.454c0-0.161-0.017-0.311-0.05-0.451c-0.034-0.14-0.085-0.261-0.154-0.364 c-0.069-0.103-0.155-0.183-0.258-0.241c-0.103-0.058-0.223-0.087-0.361-0.087c-0.157,0-0.294,0.03-0.412,0.09 c-0.118,0.06-0.214,0.142-0.289,0.247c-0.075,0.105-0.131,0.226-0.168,0.364c-0.037,0.138-0.056,0.286-0.056,0.443 c0,0.157,0.017,0.305,0.05,0.443c0.034,0.138,0.087,0.259,0.16,0.361c0.073,0.103,0.167,0.184,0.283,0.244 C5.49,13.121,5.632,13.151,5.8,13.151z M8.837,13.526c-0.22,0-0.417-0.04-0.591-0.12c-0.174-0.08-0.32-0.19-0.44-0.328 c-0.12-0.138-0.211-0.3-0.275-0.485c-0.064-0.185-0.095-0.382-0.095-0.591c0-0.209,0.033-0.406,0.098-0.591 c0.065-0.185,0.159-0.346,0.28-0.485c0.121-0.138,0.266-0.247,0.434-0.328c0.168-0.08,0.355-0.12,0.56-0.12 c0.217,0,0.408,0.04,0.574,0.12c0.166,0.08,0.305,0.192,0.417,0.336c0.112,0.144,0.197,0.316,0.255,0.516 c0.058,0.2,0.087,0.419,0.087,0.658H7.901c0.007,0.146,0.034,0.282,0.078,0.409c0.045,0.127,0.106,0.237,0.185,0.331 c0.078,0.093,0.174,0.166,0.286,0.219c0.112,0.052,0.241,0.078,0.387,0.078c0.213,0,0.387-0.049,0.521-0.148 c0.134-0.099,0.228-0.247,0.28-0.445h0.443c-0.067,0.314-0.209,0.555-0.426,0.723C9.438,13.442,9.165,13.526,8.837,13.526z M8.809,10.837c-0.134,0-0.254,0.023-0.359,0.07c-0.105,0.047-0.193,0.112-0.266,0.196c-0.073,0.084-0.133,0.183-0.179,0.297 c-0.047,0.114-0.078,0.236-0.092,0.367h1.743c-0.015-0.291-0.094-0.519-0.238-0.684C9.273,10.919,9.07,10.837,8.809,10.837z M11.12,10.932h0.011c0.105-0.138,0.231-0.247,0.378-0.328c0.148-0.08,0.328-0.12,0.541-0.12c0.303,0,0.541,0.079,0.714,0.238 c0.174,0.159,0.261,0.389,0.261,0.692v2.034h-0.454v-1.995c0-0.191-0.058-0.336-0.174-0.437c-0.116-0.101-0.276-0.151-0.482-0.151 c-0.116,0-0.222,0.02-0.319,0.059c-0.097,0.039-0.181,0.093-0.252,0.163c-0.071,0.069-0.126,0.153-0.165,0.252 c-0.039,0.099-0.059,0.208-0.059,0.328v1.782h-0.454v-2.897h0.454V10.932z M15.409,13.53c-0.549,0-0.972-0.116-1.271-0.347 c-0.299-0.231-0.456-0.561-0.47-0.989h0.8c0.03,0.244,0.116,0.418,0.259,0.521c0.143,0.103,0.359,0.155,0.648,0.155 c0.105,0,0.205-0.009,0.299-0.028c0.094-0.019,0.177-0.049,0.248-0.09c0.071-0.041,0.129-0.095,0.172-0.161 c0.043-0.066,0.065-0.146,0.065-0.24c0-0.098-0.024-0.178-0.07-0.242c-0.047-0.064-0.114-0.117-0.2-0.161 c-0.086-0.043-0.191-0.081-0.313-0.113c-0.122-0.032-0.26-0.065-0.414-0.099c-0.18-0.041-0.354-0.087-0.521-0.138 c-0.167-0.051-0.314-0.119-0.44-0.206c-0.126-0.086-0.227-0.197-0.304-0.332c-0.077-0.135-0.116-0.308-0.116-0.518 c0-0.199,0.038-0.374,0.116-0.524c0.077-0.15,0.184-0.276,0.321-0.378c0.137-0.101,0.3-0.178,0.487-0.228 c0.188-0.051,0.394-0.076,0.62-0.076c0.454,0,0.82,0.107,1.096,0.321c0.276,0.214,0.429,0.526,0.459,0.935h-0.783 c-0.023-0.203-0.105-0.355-0.248-0.456c-0.143-0.101-0.319-0.152-0.53-0.152c-0.222,0-0.398,0.043-0.53,0.13 c-0.132,0.086-0.197,0.201-0.197,0.344c0,0.083,0.018,0.151,0.054,0.206c0.036,0.055,0.09,0.102,0.163,0.144 c0.073,0.041,0.164,0.077,0.273,0.107c0.109,0.03,0.238,0.062,0.389,0.096c0.207,0.045,0.401,0.095,0.583,0.149 c0.182,0.055,0.342,0.127,0.479,0.217c0.137,0.09,0.245,0.205,0.324,0.344c0.079,0.139,0.118,0.318,0.118,0.535 c0,0.203-0.039,0.384-0.118,0.544c-0.079,0.16-0.188,0.293-0.327,0.4c-0.139,0.107-0.304,0.189-0.496,0.245 C15.843,13.501,15.635,13.53,15.409,13.53z M19.168,13.53c-0.549,0-0.972-0.116-1.271-0.347s-0.456-0.561-0.47-0.989h0.8 c0.03,0.244,0.116,0.418,0.259,0.521c0.143,0.103,0.359,0.155,0.648,0.155c0.105,0,0.205-0.009,0.299-0.028 c0.094-0.019,0.177-0.049,0.248-0.09c0.071-0.041,0.129-0.095,0.172-0.161c0.043-0.066,0.065-0.146,0.065-0.24 c0-0.098-0.024-0.178-0.07-0.242c-0.047-0.064-0.114-0.117-0.2-0.161c-0.086-0.043-0.191-0.081-0.313-0.113 c-0.122-0.032-0.26-0.065-0.414-0.099c-0.18-0.041-0.354-0.087-0.521-0.138c-0.167-0.051-0.314-0.119-0.44-0.206 c-0.126-0.086-0.227-0.197-0.304-0.332c-0.077-0.135-0.116-0.308-0.116-0.518c0-0.199,0.038-0.374,0.116-0.524 c0.077-0.15,0.184-0.276,0.321-0.378c0.137-0.101,0.3-0.178,0.487-0.228c0.188-0.051,0.394-0.076,0.62-0.076 c0.454,0,0.82,0.107,1.096,0.321c0.276,0.214,0.429,0.526,0.459,0.935h-0.783c-0.023-0.203-0.105-0.355-0.248-0.456 c-0.143-0.101-0.319-0.152-0.53-0.152c-0.222,0-0.398,0.043-0.53,0.13c-0.132,0.086-0.197,0.201-0.197,0.344 c0,0.083,0.018,0.151,0.054,0.206c0.036,0.055,0.09,0.102,0.163,0.144c0.073,0.041,0.164,0.077,0.273,0.107 c0.109,0.03,0.238,0.062,0.389,0.096c0.207,0.045,0.401,0.095,0.583,0.149c0.182,0.055,0.342,0.127,0.479,0.217 c0.137,0.09,0.245,0.205,0.324,0.344c0.079,0.139,0.118,0.318,0.118,0.535c0,0.203-0.039,0.384-0.118,0.544 c-0.079,0.16-0.188,0.293-0.327,0.4c-0.139,0.107-0.304,0.189-0.496,0.245C19.602,13.501,19.393,13.53,19.168,13.53z M21.29,9.41 h0.817v3.347H24v0.682h-2.71V9.41z" />
        </svg>
      );
    case 'aes':
      /* Canonical OpencriptG mark (Hashcod AES-GCM engine) */
      return (
        <img
          src="/assets/brand/opencriptg-mark.png"
          width="18"
          height="18"
          alt=""
          aria-hidden="true"
          className="hlp-std-img"
        />
      );
    case 'merkle':
      /* Canonical Hashcod SealIcon (center-empty-state-build/SealIcon.jsx) */
      return (
        <svg viewBox="0 0 50 50" fill="currentColor" aria-hidden="true">
          <path d="M 32.955078 1.5703125 C 32.108453 1.5616875 31.311891 1.7199219 30.587891 2.0449219 C 29.115891 2.7059219 27.969437 4.0524531 27.273438 5.9394531 C 27.081437 6.4574531 26.994938 7.0706094 26.960938 7.7246094 C 27.012937 8.3986094 27.138766 9.1791562 27.259766 9.9101562 C 27.545766 11.646156 27.816906 13.286703 27.378906 14.470703 L 25.320312 20.050781 C 25.257313 20.200781 25.243594 20.301078 25.308594 20.455078 C 25.553594 21.023078 26.602922 21.73175 27.919922 22.21875 C 27.935922 22.22475 27.946891 22.237141 27.962891 22.244141 C 29.875891 22.986141 31.957547 22.971109 32.185547 22.412109 L 34.373047 16.474609 C 34.838047 15.291609 35.985703 14.322766 37.095703 13.384766 C 37.602703 12.955766 38.116391 12.518703 38.525391 12.095703 C 38.921391 11.544703 39.262844 10.992313 39.464844 10.445312 C 40.161844 8.5593125 40.166516 6.7900781 39.478516 5.3300781 C 38.801516 3.8960781 37.469047 2.7777031 35.623047 2.0957031 C 34.698547 1.7542031 33.801703 1.5789375 32.955078 1.5703125 z M 12.550781 7.3554688 C 12.177609 7.3662969 11.827266 7.5853125 11.666016 7.9453125 L 6.1171875 20.326172 L 46.181641 35.132812 L 50.017578 22.117188 C 50.166578 21.613187 49.897297 21.081437 49.404297 20.898438 L 36.888672 16.273438 C 36.591672 16.590438 36.358141 16.897547 36.244141 17.185547 L 34.050781 23.134766 C 33.541781 24.382766 32.242734 24.820313 30.802734 24.820312 C 29.570734 24.820312 28.233172 24.500703 27.201172 24.095703 C 27.184172 24.088703 27.174203 24.073406 27.158203 24.066406 C 26.025203 23.640406 24.111656 22.727141 23.472656 21.244141 C 23.199656 20.607141 23.195891 19.9405 23.462891 19.3125 L 25.501953 13.777344 C 25.639953 13.403344 25.628688 12.784984 25.554688 12.083984 L 12.925781 7.4179688 C 12.802281 7.3727187 12.675172 7.3518594 12.550781 7.3554688 z M 5.7480469 22.322266 L 6.1503906 25.972656 C 6.1923906 26.349656 6.441875 26.670734 6.796875 26.802734 L 41.453125 39.609375 C 41.566125 39.650375 41.683781 39.671875 41.800781 39.671875 C 42.050781 39.671875 42.295375 39.577391 42.484375 39.400391 L 45.162109 36.890625 L 5.7480469 22.322266 z M 1 30 L 1 32 L 3 32 L 3 30 L 1 30 z M 5 30 L 5 32 L 7 32 L 7 30 L 5 30 z M 9 30 L 9 32 L 11 32 L 11 30 L 9 30 z M 1 34 L 1 36 L 3 36 L 3 34 L 1 34 z M 1 38 L 1 40 L 3 40 L 3 38 L 1 38 z M 1 42 L 1 44 L 3 44 L 3 42 L 1 42 z M 5 42 L 5 44 L 7 44 L 7 42 L 5 42 z M 9 42 L 9 44 L 11 44 L 11 42 L 9 42 z M 13 42 L 13 44 L 15 44 L 15 42 L 13 42 z M 17 42 L 17 44 L 19 44 L 19 42 L 17 42 z M 21 42 L 21 44 L 23 44 L 23 42 L 21 42 z M 25 42 L 25 44 L 27 44 L 27 42 L 25 42 z M 29 42 L 29 44 L 31 44 L 31 42 L 29 42 z M 33 42 L 33 44 L 35 44 L 35 42 L 33 42 z M 37 42 L 37 44 L 39 44 L 39 42 L 37 42 z" />
        </svg>
      );
    case 'webauthn':
      /* Official W3C WebAuthn logo (Simple Icons) */
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M15.2872 3.641a8.407 8.407 0 00-8.05 7.593h.55a7.805 7.805 0 012.24-4.713 5.825 5.825 0 00.923.695c-.608 1.177-.98 2.556-1.082 4.018h.135c.105-1.467.485-2.819 1.065-3.947.745.434 1.623.754 2.577.94a27.83 27.83 0 00-.25 3.763h-.847v.135h.847c.003 1.334.09 2.617.25 3.764-.954.185-1.832.506-2.577.94a9.997 9.997 0 01-.978-3.137h-.137c.164 1.16.502 2.25.997 3.208a5.825 5.825 0 00-.924.695 7.805 7.805 0 01-2.255-4.875h-.55a8.407 8.407 0 0016.779-.675 8.398 8.398 0 00-.689-3.333 8.407 8.407 0 00-8.025-5.072zm.315.546c.155 0 .31.005.464.014.365.34.708 1.07.983 2.114a16.518 16.518 0 01.357 1.79 10.173 10.173 0 01-1.804.16 10.173 10.173 0 01-1.805-.16 16.519 16.519 0 01.357-1.79c.275-1.045.618-1.775.983-2.114a7.97 7.97 0 01.465-.014zm-.665.028c-.345.392-.658 1.093-.913 2.065a16.639 16.639 0 00-.36 1.8c-.939-.183-1.802-.498-2.533-.926.686-1.283 1.635-2.264 2.73-2.775a7.874 7.874 0 011.076-.164zm1.33 0a7.856 7.856 0 011.084.168c1.092.513 2.037 1.492 2.721 2.771-.73.428-1.594.743-2.533.927a16.64 16.64 0 00-.36-1.8c-.255-.972-.568-1.673-.912-2.066zm-2.972.314c-.655.407-1.257.989-1.776 1.73a8.166 8.166 0 00-.506.825 5.69 5.69 0 01-.89-.67 7.814 7.814 0 013.172-1.885zm4.624.006a7.862 7.862 0 013.164 1.877 5.692 5.692 0 01-.893.672 8.166 8.166 0 00-.506-.825c-.516-.738-1.115-1.318-1.765-1.724zm3.26 1.985a7.858 7.858 0 011.638 2.419 7.802 7.802 0 01.642 3.051h-2.095c-.01-1.74-.398-3.396-1.11-4.774a5.823 5.823 0 00.925-.696zm-1.044.767c.68 1.32 1.084 2.945 1.094 4.703h-3.42a27.863 27.863 0 00-.25-3.763c.953-.186 1.832-.506 2.576-.94zm-6.357.965a10.299 10.299 0 001.824.16 10.299 10.299 0 001.823-.16c.16 1.138.246 2.413.25 3.738h-1.179a1.03 1.03 0 01-.093.135h1.27a27.71 27.71 0 01-.248 3.739 10.397 10.397 0 00-3.647 0 27.733 27.733 0 01-.248-3.739h1.294a.99.99 0 01-.09-.135h-1.204c.003-1.325.088-2.6.248-3.738zm-11.22 1.129a2.585 2.585 0 00-2.547 2.35c-.142 1.541 1.064 2.842 2.566 2.842 1.26 0 2.312-.917 2.533-2.124h4.44v.972h.946v-.972h.837v1.431h.945v-2.376h-7.168a2.586 2.586 0 00-2.552-2.123zm-.058.965a1.639 1.639 0 011.707 1.637 1.64 1.64 0 01-1.639 1.638 1.639 1.639 0 01-.068-3.275zm13.09.388a.75.75 0 00-.345 1.404l-.383 1.958h1.5l-.383-1.958a.75.75 0 00.384-.654.75.75 0 00-.773-.75zm2.218 1.391h3.421c-.01 1.758-.415 3.384-1.094 4.704-.744-.434-1.623-.755-2.577-.94a27.81 27.81 0 00.25-3.764zm3.556 0h2.095a7.805 7.805 0 01-2.28 5.47 5.825 5.825 0 00-.925-.696c.712-1.378 1.1-3.033 1.11-4.774zm-5.52 3.703a10.284 10.284 0 011.562.156 16.518 16.518 0 01-.357 1.791c-.275 1.045-.618 1.774-.982 2.114a7.972 7.972 0 01-.93 0c-.365-.34-.708-1.07-.983-2.114a16.519 16.519 0 01-.357-1.79 10.284 10.284 0 012.048-.157zm1.695.181c.94.184 1.803.5 2.533.926-.686 1.284-1.635 2.265-2.73 2.776a7.874 7.874 0 01-1.075.164c.344-.393.657-1.094.913-2.065a16.64 16.64 0 00.36-1.8zm-3.874 0a16.648 16.648 0 00.36 1.8c.254.973.567 1.674.912 2.066a7.873 7.873 0 01-1.075-.164c-1.096-.511-2.045-1.492-2.73-2.775.73-.428 1.593-.743 2.533-.927zm-2.652.997a8.16 8.16 0 00.506.825c.52.741 1.121 1.323 1.776 1.73a7.814 7.814 0 01-3.174-1.884 5.694 5.694 0 01.892-.67zm9.178 0a5.694 5.694 0 01.891.67 7.814 7.814 0 01-3.173 1.885c.654-.407 1.256-.989 1.775-1.73a8.16 8.16 0 00.507-.825z" />
        </svg>
      );
    case 'vault':
      /* Canonical Hashcod TokenizationIcon (center-empty-state-build/TokenizationTool.jsx) */
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M 12 1.1894531 L 11.341797 1.5976562 L 9.3476562 2.8339844 L 6.2324219 3.0625 L 5.0546875 5.953125 L 2.6679688 7.96875 L 3.4140625 11 L 2.6679688 14.03125 L 3.5 14.732422 L 0 18.232422 L 0 19.714844 L 3.2539062 20.746094 L 4.2851562 24 L 5.7675781 24 L 10.121094 19.646484 L 12 20.810547 L 13.878906 19.646484 L 18.232422 24 L 19.714844 24 L 20.746094 20.746094 L 24 19.714844 L 24 18.232422 L 20.5 14.732422 L 21.332031 14.03125 L 20.585938 11 L 21.332031 7.96875 L 18.945312 5.953125 L 17.767578 3.0625 L 14.652344 2.8339844 L 12 1.1894531 z M 12 4.1308594 L 13.857422 5.2832031 L 16.037109 5.4414062 L 16.863281 7.4667969 L 18.533203 8.8769531 L 18.009766 11 L 18.533203 13.123047 L 16.863281 14.533203 L 16.037109 16.558594 L 13.857422 16.716797 L 12 17.869141 L 10.142578 16.716797 L 7.9628906 16.558594 L 7.1367188 14.533203 L 5.4667969 13.123047 L 5.9902344 11 L 5.4667969 8.8769531 L 7.1367188 7.4667969 L 7.9628906 5.4414062 L 10.142578 5.2832031 L 12 4.1308594 z M 12 7 C 10.770834 7 9.6913304 7.5059445 9.0039062 8.2792969 C 8.3164822 9.0526493 8 10.034722 8 11 C 8 11.965278 8.3164822 12.947351 9.0039062 13.720703 C 9.6913304 14.494056 10.770834 15 12 15 C 13.229166 15 14.30867 14.494056 14.996094 13.720703 C 15.683518 12.947351 16 11.965278 16 11 C 16 10.034722 15.683518 9.0526493 14.996094 8.2792969 C 14.30867 7.5059445 13.229166 7 12 7 z M 12 9.5 C 12.604166 9.5 12.899664 9.6815555 13.128906 9.9394531 C 13.358148 10.197351 13.5 10.590278 13.5 11 C 13.5 11.409722 13.358148 11.802649 13.128906 12.060547 C 12.899664 12.318444 12.604166 12.5 12 12.5 C 11.395834 12.5 11.100336 12.318444 10.871094 12.060547 C 10.641852 11.802649 10.5 11.409722 10.5 11 C 10.5 10.590278 10.641852 10.197351 10.871094 9.9394531 C 11.100336 9.6815555 11.395834 9.5 12 9.5 z M 5.2480469 16.519531 L 6.2324219 18.9375 L 7.2226562 19.009766 L 5.7832031 20.449219 L 5.2460938 18.753906 L 3.5507812 18.216797 L 5.2480469 16.519531 z M 18.751953 16.519531 L 20.449219 18.216797 L 18.753906 18.753906 L 18.216797 20.449219 L 16.777344 19.009766 L 17.767578 18.9375 L 18.751953 16.519531 z" />
        </svg>
      );
    default:
      /* Official Cloudflare logo (Simple Icons) for Zero-Trust */
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M16.5088 16.8447c.1475-.5068.0908-.9707-.1553-1.3154-.2246-.3164-.6045-.499-1.0615-.5205l-8.6592-.1123a.1559.1559 0 0 1-.1333-.0713c-.0283-.042-.0351-.0986-.021-.1553.0278-.084.1123-.1484.2036-.1562l8.7359-.1123c1.0351-.0489 2.1601-.8868 2.5537-1.9136l.499-1.3013c.0215-.0561.0293-.1128.0147-.168-.5625-2.5463-2.835-4.4453-5.5499-4.4453-2.5039 0-4.6284 1.6177-5.3876 3.8614-.4927-.3658-1.1187-.5625-1.794-.499-1.2026.119-2.1665 1.083-2.2861 2.2856-.0283.31-.0069.6128.0635.894C1.5683 13.171 0 14.7754 0 16.752c0 .1748.0142.3515.0352.5273.0141.083.0844.1475.1689.1475h15.9814c.0909 0 .1758-.0645.2032-.1553l.12-.4268zm2.7568-5.5634c-.0771 0-.1611 0-.2383.0112-.0566 0-.1054.0415-.127.0976l-.3378 1.1744c-.1475.5068-.0918.9707.1543 1.3164.2256.3164.6055.498 1.0625.5195l1.8437.1133c.0557 0 .1055.0263.1329.0703.0283.043.0351.1074.0214.1562-.0283.084-.1132.1485-.204.1553l-1.921.1123c-1.041.0488-2.1582.8867-2.5527 1.914l-.1406.3585c-.0283.0713.0215.1416.0986.1416h6.5977c.0771 0 .1474-.0489.169-.126.1122-.4082.1757-.837.1757-1.2803 0-2.6025-2.125-4.727-4.7344-4.727" />
        </svg>
      );
  }
}

const STANDARDS = [
  { id: 'mldsa', label: 'ML-DSA-87', faded: true },
  { id: 'sha', label: 'SHA-512', faded: false },
  { id: 'aes', label: 'AES-GCM', faded: false },
  { id: 'merkle', label: 'Merkle Seal', faded: false },
  { id: 'webauthn', label: 'WebAuthn', faded: false },
  { id: 'vault', label: 'Token Vault', faded: false },
  { id: 'zerotrust', label: 'Zero-Trust', faded: true },
];

// Segmented vertical bars for Card 1 ("Tokenization Coverage").
const COVERAGE_BARS = [
  ...Array.from({ length: 7 }, (_, i) => ({ key: `d-${i}`, group: 'draft' })),
  ...Array.from({ length: 9 }, (_, i) => ({ key: `h-${i}`, group: 'hash' })),
  ...Array.from({ length: 4 }, (_, i) => ({ key: `a-${i}`, group: 'audit' })),
  ...Array.from({ length: 8 }, (_, i) => ({ key: `t-${i}`, group: 'token' })),
];

export default function Landing({ onDone }) {
  useEffect(() => {
    const prevOverflow = document.getElementById('hashcodPlatformIntro') ? '' : document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.classList.add('hlp-open');
    const done = () => onDone?.();
    window.addEventListener('hashcod:landing-done', done);
    return () => {
      document.documentElement.style.overflow = prevOverflow;
      document.documentElement.classList.remove('hlp-open');
      window.removeEventListener('hashcod:landing-done', done);
    };
  }, [onDone]);

  return (
    <div
      className="hlp hdf-landing"
      role="region"
      aria-label="Hashcod Codespace introduction"
      tabIndex={-1}
    >
      {/* ── HERO BAND: Deep oxblood → crimson → fiery vermilion → warm peach ── */}
      <section className="hlp-hero-band">
        <div className="hlp-ascii-layer" aria-hidden="true" />

        <div className="hlp-frame hlp-frame--hero">
          {/* Top Navigation Bar */}
          <header className="hlp-nav">
            <a
              href="#hlp-top"
              className="hlp-brand"
              aria-label="Hashcod Codespace — PSOT Registro de comprobación"
              onClick={(e) => { e.preventDefault(); }}
            >
              <img
                src="/assets/brand/hashcod-codespace-logo.png"
                width="519"
                height="142"
                alt="Hashcod Codespace"
                className="hlp-brand-logo"
                decoding="async"
              />
              <span className="hlp-brand-psot-lockup" aria-hidden="true">
                <span className="hlp-brand-psot-badge">PSOT</span>
                <span className="hlp-brand-psot-label">Registro de comprobación</span>
              </span>
            </a>

            <nav className="hlp-nav-links" aria-label="Primary">
              <button type="button" className="hlp-nav-link" onClick={() => scrollToSection('hlp-overview')}>
                Platform
              </button>
              <button type="button" className="hlp-nav-link" onClick={() => scrollToSection('hlp-tokenization')}>
                Tokenization
              </button>
              <button type="button" className="hlp-nav-link" onClick={() => scrollToSection('hlp-security')}>
                Security
              </button>
              <a className="hlp-nav-link" href="/docs">
                Docs
              </a>
              <button type="button" className="hlp-nav-cta" onClick={() => go('signup')}>
                <span aria-hidden="true">→</span> Start free
              </button>
            </nav>
          </header>

          {/* Hero Split Stage */}
          <main id="hlp-top" className="hlp-hero-stage">
            <div className="hlp-hero-art" aria-hidden="true">
              <img
                src={HERO_ART_SRC}
                alt=""
                loading="eager"
                decoding="async"
                className="hlp-hero-sculpture"
              />
            </div>

            <div className="hlp-hero-copy">
              <div className="hlp-eyebrow">
                <span>Secured by</span>
                <span className="hlp-eyebrow-badge">
                  <NistLogo className="hlp-nist-logo" />
                </span>
                <span>ML-DSA-87 · SHA-512</span>
              </div>

              <h1 className="hlp-h1">
                <span className="hlp-h1-bright">Ensure quality &amp; tokenization</span>{' '}
                <span className="hlp-h1-muted">in what you create with AI.</span>
              </h1>

              <p className="hlp-subtitle">
                Hashcod Codespace validates, seals, and tokenizes AI-built platforms with post-quantum cryptography and deterministic custody.
              </p>

              <div className="hlp-actions">
                <button
                  type="button"
                  className="hlp-btn hlp-btn--ghost"
                  onClick={() => go('login')}
                >
                  <span className="hlp-btn-arrow" aria-hidden="true">→</span>
                  <span>Sign in</span>
                </button>
                <button
                  type="button"
                  className="hlp-btn hlp-btn--solid"
                  onClick={() => go('signup')}
                >
                  <span className="hlp-btn-arrow" aria-hidden="true">→</span>
                  <span>Create account</span>
                </button>
              </div>
            </div>
          </main>
        </div>
      </section>

      {/* ── LOWER EDITORIAL BAND: Warm pale peach canvas ── */}
      <div className="hlp-lower-band">
        <div className="hlp-frame hlp-frame--lower">
          {/* Cryptographic & Architecture Standards Strip */}
          <section className="hlp-standards" aria-label="Cryptographic standards">
            <p className="hlp-standards-caption">
              Built on deterministic custody &amp; post-quantum standards
            </p>
            <ul className="hlp-standards-row">
              {STANDARDS.map((item) => (
                <li
                  key={item.id}
                  className={`hlp-standard-item${item.faded ? ' is-faded' : ''}`}
                >
                  <StandardIcon kind={item.id} />
                  <span>{item.label}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Platform Overview Section */}
          <section id="hlp-overview" className="hlp-overview" aria-labelledby="hlp-overview-title">
            <div className="hlp-section-pill">
              <HashcodMark className="hlp-pill-mark" />
              <span>Platform Overview</span>
            </div>

            <h2 id="hlp-overview-title" className="hlp-h2">
              <span className="hlp-h2-dark">Everything you need</span>{' '}
              <span className="hlp-h2-muted">to</span>
              <br />
              <span className="hlp-h2-muted">validate &amp; tokenize AI work.</span>
            </h2>

            <div className="hlp-cards-grid">
              {/* Card 1: AI Tokenization & Seal */}
              <article id="hlp-tokenization" className="hlp-card">
                <div className="hlp-card-stage" aria-hidden="true">
                  <div className="hlp-mock-chart">
                    <div className="hlp-mock-top">
                      <span className="hlp-mock-title">Tokenization Coverage</span>
                      <span className="hlp-mock-dots">···</span>
                    </div>

                    <div className="hlp-chart-markers">
                      <span className="hlp-pill-stat" style={{ left: '4%' }}>
                        <i className="hlp-dot hlp-dot--white" /> 26%
                      </span>
                      <span className="hlp-pill-stat" style={{ left: '29%' }}>
                        <i className="hlp-dot hlp-dot--peach" /> 33%
                      </span>
                      <span className="hlp-pill-stat" style={{ left: '61%' }}>
                        <i className="hlp-dot hlp-dot--fire" /> 13%
                      </span>
                      <span className="hlp-pill-stat" style={{ left: '78%' }}>
                        <i className="hlp-dot hlp-dot--rose" /> 28%
                      </span>
                    </div>

                    <div className="hlp-chart-bars">
                      {COVERAGE_BARS.map((bar) => (
                        <span key={bar.key} className={`hlp-bar hlp-bar--${bar.group}`} />
                      ))}
                    </div>

                    <div className="hlp-chart-legend">
                      <span><i className="hlp-swatch hlp-dot--white" /> Drafted</span>
                      <span><i className="hlp-swatch hlp-dot--peach" /> Hashing</span>
                      <span><i className="hlp-swatch hlp-dot--fire" /> Audited</span>
                      <span><i className="hlp-swatch hlp-dot--rose" /> Tokenized</span>
                    </div>
                  </div>
                </div>
                <h3 className="hlp-card-title">AI Tokenization &amp; Seal</h3>
                <p className="hlp-card-desc">
                  Seal every AI-generated platform with deterministic SHA-512 Merkle roots and verifiable token custody.
                </p>
              </article>

              {/* Card 2: Post-Quantum Verification */}
              <article id="hlp-security" className="hlp-card">
                <div className="hlp-card-stage" aria-hidden="true">
                  <div className="hlp-mock-kanban">
                    <div className="hlp-kb-header">
                      <span className="hlp-kb-count">87</span>
                      <span className="hlp-kb-label">ML-DSA-87 Active</span>
                      <span className="hlp-kb-plus">+</span>
                    </div>

                    <div className="hlp-kb-card">
                      <div className="hlp-kb-meta">
                        <span>Verified: SHA-512</span>
                        <span>···</span>
                      </div>
                      <div className="hlp-kb-name">
                        <span className="hlp-kb-flag" />
                        <strong>Deterministic Audit</strong>
                      </div>
                      <div className="hlp-kb-sub">Hashcod Seal Engine</div>
                      <div className="hlp-kb-prog-row">
                        <span>Integrity</span>
                        <strong>98%</strong>
                      </div>
                      <div className="hlp-kb-bar">
                        <span style={{ width: '98%' }} />
                      </div>
                      <div className="hlp-kb-foot">
                        <span className="hlp-kb-seal-badge">
                          <HashcodMark className="hlp-kb-seal-mark" />
                        </span>
                        <span className="hlp-kb-stats">12 files · 4 seals</span>
                      </div>
                    </div>

                    <div className="hlp-kb-card hlp-kb-card--peek">
                      <div className="hlp-kb-meta">
                        <span>Custody: AES-256-GCM</span>
                        <span>···</span>
                      </div>
                    </div>
                  </div>
                </div>
                <h3 className="hlp-card-title">Post-Quantum Verification</h3>
                <p className="hlp-card-desc">
                  Protect repositories and releases with NIST ML-DSA-87 signatures, WebAuthn keys, and isolated vaults.
                </p>
              </article>

              {/* Card 3: Deterministic Custody */}
              <article className="hlp-card">
                <div className="hlp-card-stage" aria-hidden="true">
                  <div className="hlp-mock-timeline">
                    <div className="hlp-tl-head">Custody Timeline</div>
                    <div className="hlp-tl-cols">
                      <span>S1</span>
                      <span>S2</span>
                      <span>S3</span>
                      <span>S4</span>
                      <span className="is-active">S5</span>
                    </div>

                    <div className="hlp-tl-rows">
                      <div className="hlp-tl-item" style={{ left: '4%', width: '62%' }}>
                        <span className="hlp-tl-tag">S1</span>
                        <span>Source Snapshot</span>
                      </div>
                      <div className="hlp-tl-item" style={{ left: '34%', width: '64%' }}>
                        <span className="hlp-tl-tag is-dark">S3</span>
                        <span>SHA-512 Merkle Tree</span>
                      </div>
                      <div className="hlp-tl-item" style={{ left: '28%', width: '58%' }}>
                        <span className="hlp-tl-tag is-soft">S3</span>
                        <span>ML-DSA-87 Sign</span>
                      </div>
                      <div className="hlp-tl-item" style={{ left: '14%', width: '74%' }}>
                        <span className="hlp-tl-tag is-dark">S5</span>
                        <span>Tokenized Release</span>
                      </div>
                    </div>
                  </div>
                </div>
                <h3 className="hlp-card-title">Deterministic Custody</h3>
                <p className="hlp-card-desc">
                  Store, inspect, and audit all project artifacts in one sovereign workspace. Access verified builds anytime.
                </p>
              </article>
            </div>
          </section>

          {/* Subtle Editorial Footer */}
          <footer className="hlp-footer">
            <span className="hlp-footer-brand">
              Hashcod Codespace® · Deterministic Custody &amp; AI Tokenization
            </span>
            <div className="hlp-footer-links">
              <a
                href="#entrar"
                onClick={(e) => { e.preventDefault(); go('login'); }}
              >
                Access workspace
              </a>
              <span aria-hidden="true">·</span>
              <a
                href="#crear-cuenta"
                onClick={(e) => { e.preventDefault(); go('signup'); }}
              >
                Register account
              </a>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

/** Display only to visitors after the first-page welcome button is pressed, before entering the account / policy flow. */
export function LandingRoot() {
  const [show, setShow] = useState(() => {
    try {
      return sessionStorage.getItem(DISMISSED_KEY) !== '1' && !/^#(entrar|crear-cuenta)$/.test(window.location.hash);
    } catch (_) {
      return true;
    }
  });
  const [introActive, setIntroActive] = useState(isPlatformIntroActive);
  const [visitor, setVisitor] = useState(null);

  useEffect(() => {
    if (!introActive) return undefined;
    const release = () => setIntroActive(false);
    if (!isPlatformIntroActive()) {
      release();
      return undefined;
    }
    window.addEventListener('hashcod:platform-intro-enter', release, { once: true });
    window.addEventListener('hashcod:platform-intro-done', release, { once: true });
    return () => {
      window.removeEventListener('hashcod:platform-intro-enter', release);
      window.removeEventListener('hashcod:platform-intro-done', release);
    };
  }, [introActive]);

  useEffect(() => {
    if (!show) return undefined;
    let live = true;
    fetch('/api/platform-auth?action=session', { credentials: 'same-origin', cache: 'no-store' })
      .then(r => r.json())
      .then(d => { if (live) setVisitor(!!(d?.ok && d.required && !d.signedIn && !(d.guest?.active))); })
      .catch(() => { if (live) setVisitor(false); });
    return () => { live = false; };
  }, [show]);

  if (!show || !visitor || introActive) return null;
  return <Landing onDone={() => setShow(false)} />;
}
