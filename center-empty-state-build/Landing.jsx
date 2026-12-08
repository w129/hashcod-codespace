import React, { useEffect, useState } from 'react';
import './landing.css';

// Public visitor-only introduction (second screen after #hashcodPlatformIntro).
// The authenticated platform is not changed.
const DISMISSED_KEY = 'hashcodLandingDone';
export const START_MODE_KEY = 'hashcodAuthStartMode';
export const START_PLAN_KEY = 'hashcodAuthRentalPlan';

const HERO_ART_SRC = '/assets/landing/hashcod-neoclassical-hero.webp?v=2';

function isPlatformIntroActive() {
  if (typeof document === 'undefined') return false;
  const intro = document.getElementById('hashcodPlatformIntro');
  return Boolean(intro && !intro.classList.contains('is-leaving'));
}

function go(mode, plan = null) {
  try {
    sessionStorage.setItem(DISMISSED_KEY, '1');
    sessionStorage.setItem(START_MODE_KEY, mode);
    if (plan) sessionStorage.setItem(START_PLAN_KEY, plan);
    else sessionStorage.removeItem(START_PLAN_KEY);
  } catch (_) {
    // Storage can be disabled; still open the existing authentication flow.
  }
  window.dispatchEvent(new CustomEvent('hashcod:landing-done', { detail: { mode, plan } }));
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

/** NIST-style connected geometric wordmark for DIKTATCART. */
function DiktatcartWordmark({ className = 'hlp-eyebrow-wordmark' }) {
  return (
    <svg className={className} viewBox="0 0 1244 164" fill="currentColor" role="img" aria-label="DIKTATCART" xmlns="http://www.w3.org/2000/svg">
      <path fillRule="evenodd" d="M0 2H64C108 2 134 32 134 82C134 132 108 162 64 162H0V2ZM34 34V130H62C87 130 100 112 100 82C100 52 87 34 62 34H34Z" />
      <path d="M154 2H188V162H154V2Z" />
      <path d="M210 2H244V68L302 2H434V34H385V162H351V34H318L272 85L330 162H288L244 102V162H210V2Z" />
      <path fillRule="evenodd" d="M478 2H508L568 162H532L520 128H466L454 162H418L478 2ZM493 44L476 96H510L493 44Z" />
      <path d="M562 2H816V34H704C684 34 674 46 674 64V100C674 118 684 130 704 130H816V162H698C660 162 640 138 640 100V64C640 49 644 40 650 34H622V162H588V34H562V2Z" />
      <path fillRule="evenodd" d="M886 2H916L976 162H940L928 128H874L862 162H826L886 2ZM901 44L884 96H918L901 44Z" />
      <path fillRule="evenodd" d="M992 2H1244V34H1192V162H1158V34H1114C1122 42 1126 53 1126 66C1126 89 1112 106 1090 112L1130 162H1090L1054 116H1026V162H992V2ZM1026 34V84H1072C1086 84 1094 76 1094 60C1094 44 1086 34 1072 34H1026Z" />
    </svg>
  );
}

/** Authentic / logo-style emblems for each cryptographic standard in the custody strip. */
function StandardIcon({ kind }) {
  switch (kind) {
    case 'mldsa':
      /* Post-quantum lattice crystal emblem (ML-DSA-87 / CRYSTALS-Dilithium) */
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 1.5L21 7.2V16.8L12 22.5L3 16.8V7.2L12 1.5ZM12 4.35L6.1 8.1L12 11.85L17.9 8.1L12 4.35ZM5.2 10.15V15.55L10.9 19.15V13.75L5.2 10.15ZM18.8 10.15L13.1 13.75V19.15L18.8 15.55V10.15Z" />
        </svg>
      );
    case 'sha':
      /* Cryptographic hash digest emblem (SHA-512) */
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M5.5 2H18.5C20.433 2 22 3.567 22 5.5V18.5C22 20.433 20.433 22 18.5 22H5.5C3.567 22 2 20.433 2 18.5V5.5C2 3.567 3.567 2 5.5 2ZM9.4 6.2L8.9 9.2H6.4V11H8.6L8.1 13.8H5.8V15.6H7.8L7.3 18.2H9.2L9.7 15.6H12.9L12.4 18.2H14.3L14.8 15.6H17.3V13.8H15.1L15.6 11H17.9V9.2H15.9L16.4 6.2H14.5L14 9.2H10.8L11.3 6.2H9.4ZM10.5 11H13.7L13.2 13.8H10L10.5 11Z" />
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

/** Official monochrome brand icons (Simple Icons) for authorized employee-rental companies. */
function CompanyIcon({ id }) {
  switch (id) {
    case 'anthropic':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z" />
        </svg>
      );
    case 'openai':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
        </svg>
      );
    case 'deepseek':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M23.748 4.651c-.254-.124-.364.113-.512.233-.051.04-.094.09-.137.137-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.155-.708-.311-.955-.65-.172-.24-.219-.509-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.094.172.187.129.323-.082.28-.18.553-.266.833-.055.179-.137.218-.328.14a5.5 5.5 0 0 1-1.737-1.179c-.857-.828-1.631-1.743-2.597-2.46a12 12 0 0 0-.689-.47c-.985-.957.13-1.743.387-1.836.27-.098.094-.433-.778-.428-.872.003-1.67.295-2.687.685a3 3 0 0 1-.465.136 9.6 9.6 0 0 0-2.883-.101c-1.885.21-3.39 1.1-4.497 2.622C.082 8.776-.231 10.854.152 13.02c.403 2.284 1.568 4.175 3.36 5.653 1.857 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.132-.284 4.994-1.86.47.234.962.328 1.78.398.629.058 1.235-.031 1.705-.129.735-.155.684-.836.418-.961-2.155-1.004-1.682-.595-2.112-.926 1.095-1.295 2.768-3.598 3.284-6.733.05-.346.115-.834.108-1.114-.004-.171.035-.238.23-.257a4.2 4.2 0 0 0 1.545-.475c1.397-.763 1.96-2.016 2.093-3.517.02-.23-.004-.467-.247-.588M11.58 18.168c-2.088-1.642-3.101-2.183-3.52-2.16-.39.024-.32.472-.234.763.09.288.207.487.371.74.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.168-1.361-.801-2.5-1.86-3.301-3.306-.775-1.393-1.225-2.888-1.299-4.482-.02-.385.094-.522.477-.592a4.7 4.7 0 0 1 1.53-.038c2.131.311 3.946 1.264 5.467 2.774.868.86 1.525 1.887 2.202 2.89.72 1.066 1.494 2.082 2.48 2.915.348.291.626.513.892.677-.802.09-2.14.109-3.055-.615zm1.001-6.44a.306.306 0 0 1 .415-.287.3.3 0 0 1 .113.074.3.3 0 0 1 .086.214c0 .17-.136.307-.308.307a.303.303 0 0 1-.306-.307m3.11 1.596c-.2.081-.4.151-.591.16a1.25 1.25 0 0 1-.798-.254c-.274-.23-.47-.358-.551-.758a1.7 1.7 0 0 1 .015-.588c.07-.327-.007-.537-.238-.727-.188-.156-.426-.199-.689-.199a.6.6 0 0 1-.254-.078.253.253 0 0 1-.114-.358 1 1 0 0 1 .192-.21c.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.392.451.462.576.685.915.176.264.336.536.446.848.066.194-.02.353-.25.45" />
        </svg>
      );
    case 'google':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
        </svg>
      );
    case 'amazon':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M.045 18.02c.072-.116.187-.124.348-.022 3.636 2.11 7.594 3.166 11.87 3.166 2.852 0 5.668-.533 8.447-1.595l.315-.14c.138-.06.234-.1.293-.13.226-.088.39-.046.525.13.12.174.09.336-.12.48-.256.19-.6.41-1.006.654-1.244.743-2.64 1.316-4.185 1.726a17.617 17.617 0 01-10.951-.577 17.88 17.88 0 01-5.43-3.35c-.1-.074-.151-.15-.151-.22 0-.047.021-.09.051-.13zm6.565-6.218c0-1.005.247-1.863.743-2.577.495-.71 1.17-1.25 2.04-1.615.796-.335 1.756-.575 2.912-.72.39-.046 1.033-.103 1.92-.174v-.37c0-.93-.105-1.558-.3-1.875-.302-.43-.78-.65-1.44-.65h-.182c-.48.046-.896.196-1.246.46-.35.27-.575.63-.675 1.096-.06.3-.206.465-.435.51l-2.52-.315c-.248-.06-.372-.18-.372-.39 0-.046.007-.09.022-.15.247-1.29.855-2.25 1.82-2.88.976-.616 2.1-.975 3.39-1.05h.54c1.65 0 2.957.434 3.888 1.29.135.15.27.3.405.48.12.165.224.314.283.45.075.134.15.33.195.57.06.254.105.42.135.51.03.104.062.3.076.615.01.313.02.493.02.553v5.28c0 .376.06.72.165 1.036.105.313.21.54.315.674l.51.674c.09.136.136.256.136.36 0 .12-.06.226-.18.314-1.2 1.05-1.86 1.62-1.963 1.71-.165.135-.375.15-.63.045a6.062 6.062 0 01-.526-.496l-.31-.347a9.391 9.391 0 01-.317-.42l-.3-.435c-.81.886-1.603 1.44-2.4 1.665-.494.15-1.093.227-1.83.227-1.11 0-2.04-.343-2.76-1.034-.72-.69-1.08-1.665-1.08-2.94l-.05-.076zm3.753-.438c0 .566.14 1.02.425 1.364.285.34.675.512 1.155.512.045 0 .106-.007.195-.02.09-.016.134-.023.166-.023.614-.16 1.08-.553 1.424-1.178.165-.28.285-.58.36-.91.09-.32.12-.59.135-.8.015-.195.015-.54.015-1.005v-.54c-.84 0-1.484.06-1.92.18-1.275.36-1.92 1.17-1.92 2.43l-.035-.02zm9.162 7.027c.03-.06.075-.11.132-.17.362-.243.714-.41 1.05-.5a8.094 8.094 0 011.612-.24c.14-.012.28 0 .41.03.65.06 1.05.168 1.172.33.063.09.099.228.099.39v.15c0 .51-.149 1.11-.424 1.8-.278.69-.664 1.248-1.156 1.68-.073.06-.14.09-.197.09-.03 0-.06 0-.09-.012-.09-.044-.107-.12-.064-.24.54-1.26.806-2.143.806-2.64 0-.15-.03-.27-.087-.344-.145-.166-.55-.257-1.224-.257-.243 0-.533.016-.87.046-.363.045-.7.09-1 .135-.09 0-.148-.014-.18-.044-.03-.03-.036-.047-.02-.077 0-.017.006-.03.02-.063v-.06z" />
        </svg>
      );
    case 'databricks':
      return (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M.95 14.184L12 20.403l9.919-5.55v2.21L12 22.662l-10.484-5.96-.565.308v.77L12 24l11.05-6.218v-4.317l-.515-.309L12 19.118l-9.867-5.653v-2.21L12 16.805l11.05-6.218V6.32l-.515-.308L12 11.974 2.647 6.681 12 1.388l7.76 4.368.668-.411v-.566L12 0 .95 6.27v.72L12 13.207l9.919-5.55v2.26L12 15.52 1.516 9.56l-.565.308Z" />
        </svg>
      );
    default:
      return (
        <svg
          className="hlp-company-icon--spacex"
          viewBox="0 7.2 24 9.6"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M24 7.417C8.882 8.287 1.89 14.75.321 16.28L0 16.583h2.797C10.356 9.005 21.222 7.663 24 7.417zm-17.046 6.35c-.472.321-.945.68-1.398 1.02l2.457 1.796h2.778zM2.948 10.8H.189l3.25 2.381c.473-.321 1.02-.661 1.512-.945Z" />
        </svg>
      );
  }
}

const RENTAL_COMPANIES = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'google', label: 'Google' },
  { id: 'amazon', label: 'Amazon' },
  { id: 'databricks', label: 'Databricks' },
  { id: 'spacex', label: 'SpaceX' },
];

const RENTAL_PLANS = [
  {
    id: '5h',
    duration: '5h',
    tag: '5 HOURS',
    label: 'Short Sprint',
    price: '117',
    currency: 'US$',
    featured: false,
    desc: 'Focused workspace rental for rapid validation, audit seals, and token custody.',
    perks: [
      'Full Hashcod Codespace access',
      'SHA-512 Merkle & ML-DSA-87 seals',
      'Isolated employee session',
    ],
  },
  {
    id: '15h',
    duration: '15h',
    tag: '15 HOURS',
    label: 'Recommended',
    price: '322',
    currency: 'US$',
    featured: true,
    desc: 'Extended multi-session access for deep AI platform verification and release signing.',
    perks: [
      'Full Hashcod Codespace access',
      'Priority post-quantum seal engine',
      'Multi-artifact custody & export',
    ],
  },
  {
    id: '24h',
    duration: '24h',
    tag: '24 HOURS',
    label: 'Full Day',
    price: '467',
    currency: 'US$',
    featured: false,
    desc: 'Continuous 24-hour sovereign workspace for end-to-end engineering and certification.',
    perks: [
      'Uninterrupted 24h platform access',
      'Complete deterministic audit trail',
      'Verified employee-only custody',
    ],
  },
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
              aria-label="Hashcod Codespace"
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
                  <DiktatcartWordmark className="hlp-eyebrow-wordmark" />
                </span>
                <span>QSL-81328 | V1</span>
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

          {/* Authorized Employee-Rental Companies Strip */}
          <section className="hlp-standards hlp-standards--companies" aria-label="Authorized rental companies">
            <p className="hlp-standards-caption">
              Companies to which we only allow the platform to be rented for their employees
            </p>
            <ul className="hlp-standards-row">
              {RENTAL_COMPANIES.map((company) => (
                <li key={company.id} className="hlp-standard-item">
                  <CompanyIcon id={company.id} />
                  <span>{company.label}</span>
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

          {/* Platform Rental Pricing Section */}
          <section id="hlp-pricing" className="hlp-pricing" aria-labelledby="hlp-pricing-title">
            <div className="hlp-section-pill">
              <HashcodMark className="hlp-pill-mark" />
              <span>Platform Rental</span>
            </div>

            <h2 id="hlp-pricing-title" className="hlp-h2">
              <span className="hlp-h2-dark">Flexible access</span>{' '}
              <span className="hlp-h2-muted">for</span>
              <br />
              <span className="hlp-h2-muted">verified enterprise teams.</span>
            </h2>

            <div className="hlp-pricing-grid">
              {RENTAL_PLANS.map((plan) => (
                <article
                  key={plan.id}
                  className={`hlp-plan${plan.featured ? ' is-featured' : ''}`}
                >
                  <div className="hlp-plan-top">
                    <span className="hlp-plan-tag">{plan.tag}</span>
                    <span className="hlp-plan-badge">{plan.label}</span>
                  </div>

                  <div className="hlp-plan-price">
                    <strong className="hlp-plan-amount">{plan.price}</strong>
                    <span className="hlp-plan-currency">{plan.currency}</span>
                    <span className="hlp-plan-period">/ {plan.duration}</span>
                  </div>

                  <p className="hlp-plan-desc">{plan.desc}</p>

                  <ul className="hlp-plan-perks">
                    {plan.perks.map((perk) => (
                      <li key={perk}>
                        <span className="hlp-plan-check" aria-hidden="true">✓</span>
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>

                  <button
                    type="button"
                    className={`hlp-plan-cta${plan.featured ? ' is-featured' : ''}`}
                    onClick={() => go('signup', plan.id)}
                  >
                    <span aria-hidden="true">→</span>
                    <span>Rent {plan.duration}</span>
                  </button>
                </article>
              ))}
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
