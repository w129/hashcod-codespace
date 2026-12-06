import { MODERN_LANGUAGES } from './hatch-modern-languages.js';
import useModernLanguageDrafts from './useModernLanguageDrafts';
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import EmptyState from "./EmptyState";
import "./entry.css";
import FilesExplorer from "./FilesExplorer";
import CodeToFilesButton from "./CodeToFilesButton";
import FilePreview from "./FilePreview";
import PlatformPeriod from "./PlatformPeriod";
import { useSubscriptionAccess } from "./subscription-state";
import { useAddons } from "./addons-state";
import ToolbookPanel from "./ToolbookPanel";
import HashcodCommandPane from './HashcodCommandPane';
import useConDatImport from './useConDatImport';
import ConDatConfirmation from './ConDatConfirmation';
import { commandNavigationTarget } from './hashcod-command';
import RequestFlowchart from "./RequestFlowchart";
import HabitPlanner from "./habit/HabitPlanner";   // «Tu hora en Hashcod», en el sitio del Mercado (docs/HABIT_PLANNER.md)
import PolicyConsent from "./PolicyConsent";
import RaasDebtGate from "./RaasDebtGate";
import { LandingRoot } from "./Landing";
import TokenizationTool, { TokenizationIcon } from "./TokenizationTool";
import LocationTool from "./location/LocationTool";
import NodesTool from "./nodes/NodesTool";
import AlephIcon from "./location/AlephIcon";
import PdfExtractTool, { PdfExtractIcon } from './PdfExtractTool';
import HinFactoryTool from './HinFactoryTool';
import HinFactoryIcon from './HinFactoryIcon';
import AnalysisLibrary from './AnalysisLibrary';
import AnalysisIcon from './AnalysisIcon';
import ToolIconPager from './ToolIconPager';
import MarkdownLibrary from './MarkdownLibrary';
import WebMCPStatus from './WebMCPStatus';
import SessionAlert from './SessionAlert';
import HashcodCloudTool from './HashcodCloudTool';
import CloudServicesTool from './CloudServicesTool';
import CloudServicesIcon from './CloudServicesIcon';
import NotebookTool from './NotebookTool';
import FormsTool from './FormsTool';
import FormsIcon from './FormsIcon';
import ManualTool from './ManualTool';
import ManualIcon from './ManualIcon';
import CloudroomTool from './CloudroomTool';
import CloudroomIcon from './CloudroomIcon';
import UbuntuTool from './UbuntuTool';
import JupyterTool from './JupyterTool';
import JupyterIcon from './JupyterIcon';
import UbuntuIcon from './UbuntuIcon';
import MailflareTool from './MailflareTool';
import MailflareIcon from './MailflareIcon';
import SherlockTool from './SherlockTool';
import SherlockIcon from './SherlockIcon';
import InboxTool, { inboxCall } from './InboxTool';
import InboxIcon from './InboxIcon';
import SealTool from './SealTool';
import DiagramTool from './DiagramTool';
import AnatomyTool from './AnatomyTool';
import OpenCodeTool from './OpenCodeTool';
import OpenDesignTool from './OpenDesignTool';
import TwinDeskTool from './TwinDeskTool';
import AppInstallerTool from './AppInstallerTool';
import DesignSystemTool from './DesignSystemTool';
import OpenFilmTool from './OpenFilmTool';
import HashcodSendTool, { SEND_LINK_PARAM } from './HashcodSendTool';
import BackendTool from './BackendTool';
import DrawdbTool from './DrawdbTool';
import PackTool from './PackTool';
import PiTool from './PiTool';
import BashTool from './BashTool';
import BuilderTool from './BuilderTool';
import OcrTool from './OcrTool';
import WordcraftTool, { warmWordcraft } from './WordcraftTool';
import PdfcraftTool from './PdfcraftTool';
import StorageQuota from './StorageQuota';
import SealIcon from './SealIcon';
import SkillChat from './SkillChat';
import SkillEditorIcon from './skill-chat/SkillEditorIcon';
import { CodeBlockCommand } from './CodeBlockCommand';
import { convertNpmCommand } from './lib/convert-npm-command';
import ExtraLanguageTablets from './ExtraLanguageTablets';
import { TustProvider } from './TustContext';
import TustSelectButton from './TustSelectButton';
import TustTray from './TustTray';
import FileCommandCards from './FileCommandCards';
import FilesTerminal from './FilesTerminal';
import { recordToolUse } from './raas-client.js';
import { publishFiles } from './file-command-store.js';
import HatchShareDialog, { SparkleMark } from './HatchShareDialog';
import { registerPane, unregisterPane } from './hatch-pane-registry';
import { pushRunCommand, getRunCommand, getRunToken, subscribeRun } from './hatch-run-bus';
import { buildRunCommand } from './hatch-run-command';
import EXTRA_LANGUAGE_TABLETS from './hatch-extra-languages-data';
import { Separator } from './animate-ui/separator-radix';
import { ComponentIcon } from 'lucide-react';

const HATCH_STORAGE_KEY = "hashcod:hatch-code:v1";
const JAVA_HATCH_STORAGE_KEY = "hashcod:hatch-java-code:v1";
const JAVASCRIPT_HATCH_STORAGE_KEY = "hashcod:hatch-javascript-code:v1";
const HTML_HATCH_STORAGE_KEY = "hashcod:hatch-html-code:v1";
const CSS_HATCH_STORAGE_KEY = "hashcod:hatch-css-code:v1";
const CSS_HTML_LINK_STORAGE_KEY = "hashcod:hatch-css-html-linked:v1";
const PYTHON_HATCH_STORAGE_KEY = "hashcod:hatch-python-code:v1";

const DEFAULT_HATCH_CODE = `'use client';

import * as React from 'react';

type MyComponentProps = {
  myProps: string;
} & React.ComponentProps<'div'>;

function MyComponent(props: MyComponentProps) {
  return (
    <div {...props}>
      <p>My Component</p>
    </div>
  );
}

export { MyComponent, type MyComponentProps };`;

const DEFAULT_JAVA_HATCH_CODE = `public class Main {
  public static void main(String[] args) {
    System.out.println("Hello from Hashcod Hatch");
  }
}`;

const DEFAULT_JAVASCRIPT_HATCH_CODE = `const hatch = {
  name: 'Hashcod Hatch',
  language: 'JavaScript',
};

function openHatch() {
  console.log(\`Welcome to \${hatch.name}\`);
}

openHatch();`;

const DEFAULT_HTML_HATCH_CODE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Hashcod Hatch</title>
  </head>
  <body>
    <main>
      <h1>Hello from Hashcod Hatch</h1>
    </main>
  </body>
</html>`;

const DEFAULT_PYTHON_HATCH_CODE = `def main():
    message = "Hello from Hashcod Hatch"
    print(message)


if __name__ == "__main__":
    main()
`;

const DEFAULT_CSS_HATCH_CODE = `:root {
  font-family: Inter, system-ui, sans-serif;
  color: #111827;
  background: #ffffff;
}

body {
  margin: 0;
  min-height: 100vh;
}

h1 {
  font-size: 2rem;
  line-height: 1.1;
}`;

function CcCardTitleIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 48 48"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M 27.607422 6.9980469 C 26.352666 7.0120547 25.059761 7.1042075 23.738281 7.2792969 C 18.452417 7.9796473 13.66972 9.8778977 10.091797 12.498047 C 6.5138736 15.118196 4 18.560747 4 22.443359 C 4 25.85995 6.1160513 28.694861 9.1464844 30.501953 C 9.0602377 30.848045 9 31.200556 9 31.558594 C 9 33.415574 10.09709 34.975782 11.380859 35.818359 C 12.664629 36.660937 14.125108 37 15.535156 37 C 15.551086 37 15.568034 36.994241 15.583984 36.994141 C 15.1831 39.346618 14.640625 41.265625 14.640625 41.265625 A 2.0002 2.0002 0 1 0 18.359375 42.734375 C 18.359375 42.734375 19.295328 39.756034 19.697266 36.126953 C 20.298327 35.898565 20.915525 35.718174 21.476562 35.384766 C 22.451394 34.805473 23.37214 33.990454 24.03125 32.984375 C 29.260547 32.640915 34.095712 30.998162 37.751953 28.386719 C 41.438969 25.753294 44 21.995709 44 17.675781 C 44 13.793169 41.28539 10.66032 37.574219 8.9257812 C 35.718633 8.0585122 33.580715 7.4720066 31.246094 7.1894531 C 30.078783 7.0481764 28.862177 6.9840391 27.607422 6.9980469 z M 27.646484 11.003906 C 30.911701 10.977549 33.777988 11.567951 35.880859 12.550781 C 38.684688 13.861243 40 15.595394 40 17.675781 C 40 20.418853 38.384468 23.019034 35.427734 25.130859 C 32.737896 27.052057 28.993177 28.439813 24.884766 28.888672 C 24.699104 28.076557 24.287687 27.365461 23.695312 26.699219 C 22.879189 25.781326 21.573503 25 20 25 C 17.463873 25 16.217585 26.353088 15.496094 27.371094 C 14.859603 27.182483 14.214947 27 13.53125 27 C 12.885786 27 12.284894 27.13869 11.744141 27.376953 C 9.1984811 26.080168 8 24.426333 8 22.443359 C 8 20.362972 9.5180014 17.87546 12.455078 15.724609 C 15.392155 13.573758 19.607583 11.86079 24.261719 11.244141 C 25.425239 11.08998 26.558079 11.012692 27.646484 11.003906 z M 20 29 C 20.296497 29 20.490655 29.114064 20.707031 29.357422 C 20.923407 29.60078 21 30.030702 21 29.853516 C 21 30.561866 20.547645 31.16549 19.660156 31.757812 C 19.452809 30.964871 19.104901 30.265386 18.650391 29.623047 C 18.881122 29.321539 19.255982 29 20 29 z M 13.53125 31 C 14.411069 31 14.929853 31.252778 15.3125 31.658203 C 15.545513 31.905086 15.606501 32.49711 15.730469 32.972656 C 15.669824 32.974585 15.593918 33 15.535156 33 C 14.841204 33 14.033903 32.775032 13.576172 32.474609 C 13.118441 32.174187 13 32.013613 13 31.558594 C 13 31.276563 13.085528 31 13.53125 31 z" />
    </svg>
  );
}

function PythonIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 48 48"
      className="hatch-code-python-icon"
      aria-hidden="true"
      focusable="false"
    >
      <path fill="#0277BD" d="M24.047,5c-1.555,0.005-2.633,0.142-3.936,0.367c-3.848,0.67-4.549,2.077-4.549,4.67V14h9v2H15.22h-4.35c-2.636,0-4.943,1.242-5.674,4.219c-0.826,3.417-0.863,5.557,0,9.125C5.851,32.005,7.294,34,9.931,34h3.632v-5.104c0-2.966,2.686-5.896,5.764-5.896h7.236c2.523,0,5-1.862,5-4.377v-8.586c0-2.439-1.759-4.263-4.218-4.672C27.406,5.359,25.589,4.994,24.047,5z M19.063,9c0.821,0,1.5,0.677,1.5,1.502c0,0.833-0.679,1.498-1.5,1.498c-0.837,0-1.5-0.664-1.5-1.498C17.563,9.68,18.226,9,19.063,9z" />
      <path fill="#FFC107" d="M23.078,43c1.555-0.005,2.633-0.142,3.936-0.367c3.848-0.67,4.549-2.077,4.549-4.67V34h-9v-2h9.343h4.35c2.636,0,4.943-1.242,5.674-4.219c0.826-3.417,0.863-5.557,0-9.125C41.274,15.995,39.831,14,37.194,14h-3.632v5.104c0,2.966-2.686,5.896-5.764,5.896h-7.236c-2.523,0-5,1.862-5,4.377v8.586c0,2.439,1.759,4.263,4.218,4.672C19.719,42.641,21.536,43.006,23.078,43z M28.063,39c-0.821,0-1.5-0.677-1.5-1.502c0-0.833,0.679-1.498,1.5-1.498c0.837,0,1.5,0.664,1.5,1.498C29.563,38.32,28.899,39,28.063,39z" />
    </svg>
  );
}

function JavaIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 50 50"
      className="hatch-code-java-icon"
      aria-hidden="true"
      focusable="false"
      fill="currentColor"
    >
      <path d="M 28.1875 0 C 30.9375 6.363281 18.328125 10.292969 17.15625 15.59375 C 16.082031 20.464844 24.648438 26.125 24.65625 26.125 C 23.355469 24.109375 22.398438 22.449219 21.09375 19.3125 C 18.886719 14.007813 34.535156 9.207031 28.1875 0 Z M 36.5625 8.8125 C 36.5625 8.8125 25.5 9.523438 24.9375 16.59375 C 24.6875 19.742188 27.847656 21.398438 27.9375 23.6875 C 28.011719 25.558594 26.0625 27.125 26.0625 27.125 C 26.0625 27.125 29.609375 26.449219 30.71875 23.59375 C 31.949219 20.425781 28.320313 18.285156 28.6875 15.75 C 29.039063 13.324219 36.5625 8.8125 36.5625 8.8125 Z M 19.1875 25.15625 C 19.1875 25.15625 9.0625 25.011719 9.0625 27.875 C 9.0625 30.867188 22.316406 31.089844 31.78125 29.25 C 31.78125 29.25 34.296875 27.519531 34.96875 26.875 C 28.765625 28.140625 14.625 28.28125 14.625 27.1875 C 14.625 26.179688 19.1875 25.15625 19.1875 25.15625 Z M 38.65625 25.15625 C 37.664063 25.234375 36.59375 25.617188 35.625 26.3125 C 37.90625 25.820313 39.84375 27.234375 39.84375 28.84375 C 39.84375 32.46875 34.59375 35.875 34.59375 35.875 C 34.59375 35.875 42.71875 34.953125 42.71875 29 C 42.71875 26.296875 40.839844 24.984375 38.65625 25.15625 Z M 16.75 30.71875 C 15.195313 30.71875 12.875 31.9375 12.875 33.09375 C 12.875 35.417969 24.5625 37.207031 33.21875 33.8125 L 30.21875 31.96875 C 24.351563 33.847656 13.546875 33.234375 16.75 30.71875 Z M 18.1875 35.9375 C 16.058594 35.9375 14.65625 37.222656 14.65625 38.1875 C 14.65625 41.171875 27.371094 41.472656 32.40625 38.4375 L 29.21875 36.40625 C 25.457031 37.996094 16.015625 38.238281 18.1875 35.9375 Z M 11.09375 38.625 C 7.625 38.554688 5.375 40.113281 5.375 41.40625 C 5.375 48.28125 40.875 47.964844 40.875 40.9375 C 40.875 39.769531 39.527344 39.203125 39.03125 38.9375 C 41.933594 45.65625 9.96875 45.121094 9.96875 41.15625 C 9.96875 40.253906 12.320313 39.390625 14.5 39.8125 L 12.65625 38.75 C 12.113281 38.667969 11.589844 38.636719 11.09375 38.625 Z M 44.625 43.25 C 39.226563 48.367188 25.546875 50.222656 11.78125 47.0625 C 25.542969 52.695313 44.558594 49.535156 44.625 43.25 Z" />
    </svg>
  );
}

function JavaScriptIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 48 48"
      className="hatch-code-javascript-icon"
      aria-hidden="true"
      focusable="false"
    >
      <path fill="#f7df1e" d="M6,42V6h36v36H6z" />
      <path
        fill="#000001"
        d="M29.538,32.947c0.692,1.124,1.444,2.201,3.037,2.201c1.338,0,2.04-0.665,2.04-1.585 c0-1.101-0.726-1.492-2.198-2.133l-0.807-0.344c-2.329-0.988-3.878-2.226-3.878-4.841c0-2.41,1.845-4.244,4.728-4.244 c2.053,0,3.528,0.711,4.592,2.573l-2.514,1.607c-0.553-0.988-1.151-1.377-2.078-1.377c-0.946,0-1.545,0.597-1.545,1.377 c0,0.964,0.6,1.354,1.985,1.951l0.807,0.344C36.452,29.645,38,30.839,38,33.523C38,36.415,35.716,38,32.65,38 c-2.999,0-4.702-1.505-5.65-3.368L29.538,32.947z M17.952,33.029c0.506,0.906,1.275,1.603,2.381,1.603 c1.058,0,1.667-0.418,1.667-2.043V22h3.333v11.101c0,3.367-1.953,4.899-4.805,4.899c-2.577,0-4.437-1.746-5.195-3.368 L17.952,33.029z"
      />
    </svg>
  );
}

function CssIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 256 256"
      className="hatch-code-css-icon"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient x1="8.89439" y1="12.3151" x2="8.89439" y2="7.17663" gradientUnits="userSpaceOnUse" id="color-1_4d9YPiN04osD_gr1">
          <stop offset="0.387" stopColor="#d1d3d4" stopOpacity="0" />
          <stop offset="1" stopColor="#d1d3d4" />
        </linearGradient>
        <linearGradient x1="15.31865" y1="9.75283" x2="15.31865" y2="4.41012" gradientUnits="userSpaceOnUse" id="color-2_4d9YPiN04osD_gr2">
          <stop offset="0.387" stopColor="#d1d3d4" stopOpacity="0" />
          <stop offset="1" stopColor="#d1d3d4" />
        </linearGradient>
        <linearGradient x1="5.80296" y1="14.60815" x2="18.15014" y2="14.60815" gradientUnits="userSpaceOnUse" id="color-3_4d9YPiN04osD_gr3">
          <stop offset="0" stopColor="#e8e7e5" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
        <linearGradient x1="5.23201" y1="5.71446" x2="18.63753" y2="5.71446" gradientUnits="userSpaceOnUse" id="color-4_4d9YPiN04osD_gr4">
          <stop offset="0" stopColor="#e8e7e5" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
      </defs>
      <g
        fill="none"
        fillRule="nonzero"
        stroke="none"
        strokeWidth="1"
        strokeLinecap="butt"
        strokeLinejoin="miter"
        strokeMiterlimit="10"
        strokeDasharray=""
        strokeDashoffset="0"
        fontFamily="none"
        fontWeight="none"
        fontSize="none"
        textAnchor="none"
        style={{ mixBlendMode: "normal" }}
      >
        <g transform="scale(10.66667,10.66667)">
          <path d="M20.667,21.666l-8.667,2.334l-8.667,-2.334l-2,-21.666h21.333z" fill="#2062af" />
          <path d="M12,1.755v20.384l0.02,0.005l7.013,-1.889l1.619,-18.501l-8.652,0.001z" fill="#3c9cd7" />
          <path d="M11.992,7.172l-6.203,2.584l0.206,2.558l5.997,-2.564l6.38,-2.728l0.264,-2.616l-6.644,2.766z" fill="#ffffff" />
          <path d="M5.789,9.756l0.206,2.558l5.997,-2.564v-2.578z" fill="url(#color-1_4d9YPiN04osD_gr1)" />
          <path d="M18.636,4.405l-6.644,2.767v2.577l6.38,-2.728z" fill="url(#color-2_4d9YPiN04osD_gr2)" />
          <path d="M5.799,9.756l0.206,2.558l9.202,0.029l-0.206,3.41l-3.028,0.852l-2.911,-0.735l-0.176,-2.117h-2.705l0.353,4.086l5.468,1.617l5.439,-1.588l0.706,-8.114h-12.348z" fill="url(#color-3_4d9YPiN04osD_gr3)" />
          <path d="M11.992,9.756h-6.203l0.206,2.558l5.997,0.019v-2.577zM11.992,16.597l-0.029,0.008l-2.91,-0.735l-0.176,-2.117h-2.706l0.353,4.086l5.468,1.617z" fill="#000000" opacity="0.05" />
          <path d="M5.231,4.405h13.406l-0.264,2.616h-12.819l-0.323,-2.616z" fill="url(#color-4_4d9YPiN04osD_gr4)" />
          <path d="M11.992,4.405h-6.761l0.323,2.616h6.438v-2.616z" fill="#000000" opacity="0.05" />
        </g>
      </g>
    </svg>
  );
}

function HtmlIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 48 48"
      className="hatch-code-html-icon"
      aria-hidden="true"
      focusable="false"
    >
      <polygon fill="#e7a42b" points="8,5 42,5 38,39 25,43 11,39" />
      <polygon fill="#f2bf22" points="38.63,8 35.25,36.71 25,39.86 25,8" />
      <polygon fill="#faf9f8" points="25,21 26,23 25,25 15.79,25 16.64,12 25,12 26,14 25,16 21.03,16 20.7,21" />
      <polygon fill="#ebebeb" points="24.9,32.57 25,32.54 26,35 25,36.72 24.94,36.74 16.61,34.36 16.05,28 20.07,28 20.35,31.27" />
      <polygon fill="#fff" points="34.07,21 32.5,34.42 25,36.72 25,32.54 28.83,31.36 29.57,25 25,25 25,21" />
      <polygon fill="#fff" points="34.92,18 30.93,18 30.67,16 25,16 25,12 34.13,12 34.3,13.26" />
    </svg>
  );
}

function ReactIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      className="hatch-code-react-icon"
    >
      <circle cx="12" cy="12" r="2.05" fill="currentColor" />
      <ellipse cx="12" cy="12" rx="9.25" ry="3.55" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <ellipse cx="12" cy="12" rx="9.25" ry="3.55" fill="none" stroke="currentColor" strokeWidth="1.25" transform="rotate(60 12 12)" />
      <ellipse cx="12" cy="12" rx="9.25" ry="3.55" fill="none" stroke="currentColor" strokeWidth="1.25" transform="rotate(120 12 12)" />
    </svg>
  );
}

function HtmlPreviewIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M 6 2 C 4.897 2 4 2.897 4 4 L 4 20 C 4 21.103 4.897 22 6 22 L 12.259766 22 C 11.837766 21.396 11.509922 20.723 11.294922 20 L 6 20 L 6 4 L 13 4 L 13 9 L 18 9 L 18 11 C 18.695 11 19.366 11.105922 20 11.294922 L 20 8 L 14 2 L 6 2 z M 18 13 C 15.2 13 13 15.2 13 18 C 13 20.8 15.2 23 18 23 C 19 23 20.000781 22.699219 20.800781 22.199219 L 22.599609 24 L 24 22.599609 L 22.199219 20.800781 C 22.699219 20.000781 23 19 23 18 C 23 15.2 20.8 13 18 13 z M 18 15 C 19.7 15 21 16.3 21 18 C 21 19.7 19.7 21 18 21 C 16.3 21 15 19.7 15 18 C 15 16.3 16.3 15 18 15 z" />
    </svg>
  );
}

function CssHtmlLinkIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M 19 3 C 17.35499 3 16 4.3549904 16 6 C 16 6.4598564 16.114225 6.8919393 16.302734 7.2832031 L 12.585938 11 L 7.8125 11 C 7.3951413 9.8426699 6.2931586 9 5 9 C 3.3549904 9 2 10.35499 2 12 C 2 13.64501 3.3549904 15 5 15 C 6.2931586 15 7.3951413 14.15733 7.8125 13 L 12.585938 13 L 16.302734 16.716797 C 16.114225 17.108061 16 17.540143 16 18 C 16 19.64501 17.35499 21 19 21 C 20.64501 21 22 19.64501 22 18 C 22 16.35499 20.64501 15 19 15 C 18.540143 15 18.108061 15.114225 17.716797 15.302734 L 14.414062 12 L 17.716797 8.6972656 C 18.108061 8.8857754 18.540143 9 19 9 C 20.64501 9 22 7.6450096 22 6 C 22 4.3549904 20.64501 3 19 3 z M 19 5 C 19.564129 5 20 5.4358706 20 6 C 20 6.5641294 19.564129 7 19 7 C 18.435871 7 18 6.5641294 18 6 C 18 5.4358706 18.435871 5 19 5 z M 5 11 C 5.5641294 11 6 11.435871 6 12 C 6 12.564129 5.5641294 13 5 13 C 4.4358706 13 4 12.564129 4 12 C 4 11.435871 4.4358706 11 5 11 z M 19 17 C 19.564129 17 20 17.435871 20 18 C 20 18.564129 19.564129 19 19 19 C 18.435871 19 18 18.564129 18 18 C 18 17.435871 18.435871 17 19 17 z" />
    </svg>
  );
}

function PythonRunIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="100"
      height="100"
      viewBox="0 0 30 30"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M 5 4 C 3.895 4 3 4.895 3 6 L 3 9 L 3 25 A 1.0001 1.0001 0 0 0 4 26 L 26 26 A 1.0001 1.0001 0 0 0 27 25 L 27 8 L 27 6 C 27 4.895 26.105 4 25 4 L 5 4 z M 5 9 L 25 9 L 25 24 L 5 24 L 5 9 z M 8.9902344 12.990234 A 1.0001 1.0001 0 0 0 8.2929688 14.707031 L 10.585938 17 L 8.2929688 19.292969 A 1.0001 1.0001 0 1 0 9.7070312 20.707031 L 12.707031 17.707031 A 1.0001 1.0001 0 0 0 12.707031 16.292969 L 9.7070312 13.292969 A 1.0001 1.0001 0 0 0 8.9902344 12.990234 z M 15 19 A 1.0001 1.0001 0 1 0 15 21 L 21 21 A 1.0001 1.0001 0 1 0 21 19 L 15 19 z" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true">
      <path d="m344.284 0h-248.284c-33.084 0-60 26.916-60 60v392c0 33.084 26.916 60 60 60h320c33.084 0 60-26.916 60-60v-320.284zm11.716 68.284 51.716 51.716h-31.716c-11.028 0-20-8.972-20-20zm60 403.716h-320c-11.028 0-20-8.972-20-20v-392c0-11.028 8.972-20 20-20h220v60c0 33.084 26.916 60 60 60h60v292c0 11.028-8.972 20-20 20z" />
      <path d="m350.142 270.142-28.284-28.284-45.858 45.858v-131.716h-40v131.716l-45.858-45.858-28.284 28.284 94.142 94.142z" />
      <path d="m156 396h200v40h-200z" />
    </svg>
  );
}

function CopyIcon({ checked }) {
  if (checked) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m5 12 4 4L19 6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="8" y="8" width="10" height="10" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

function RunIcon() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect x="2" y="2" width="28" height="28" rx="7" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M12.5 10.5v11l9-5.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function pushTokens(code, pattern, classify) {
  const parts = [];
  let last = 0;
  let match;
  let key = 0;

  while ((match = pattern.exec(code)) !== null) {
    if (match.index > last) {
      parts.push(<span key={key++}>{code.slice(last, match.index)}</span>);
    }
    parts.push(
      <span className={classify(match[0])} key={key++}>
        {match[0]}
      </span>,
    );
    last = pattern.lastIndex;
  }

  if (last < code.length) parts.push(<span key={key++}>{code.slice(last)}</span>);
  return parts;
}

function tokenizeTsx(code) {
  const pattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b(?:import|from|as|type|function|return|export|const|let|var|interface|extends|new|if|else|true|false|null|undefined)\b|\b(?:React|ComponentProps|MyComponentProps|MyComponent|string)\b|<\/?[A-Za-z][^>]*>|\b\d+(?:\.\d+)?\b)/g;
  return pushTokens(code, pattern, (token) => {
    if (token.startsWith("//") || token.startsWith("/*")) return "hatch-token-comment";
    if (token.startsWith("'") || token.startsWith('"')) return "hatch-token-string";
    if (token.startsWith("<")) return "hatch-token-tag";
    if (/^\d/.test(token)) return "hatch-token-number";
    if (/^(React|ComponentProps|MyComponentProps|MyComponent|string)$/.test(token)) return "hatch-token-type";
    return "hatch-token-keyword";
  });
}

function tokenizeJava(code) {
  const pattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|\b(?:public|private|protected|class|static|void|int|long|double|float|boolean|char|byte|short|new|return|if|else|for|while|do|switch|case|break|continue|package|import|extends|implements|try|catch|finally|throw|throws|final|this|super|null|true|false)\b|\b(?:String|System|Main|Object|Integer|Double|Boolean|Exception|RuntimeException)\b|\b\d+(?:\.\d+)?\b)/g;
  return pushTokens(code, pattern, (token) => {
    if (token.startsWith("//") || token.startsWith("/*")) return "hatch-token-comment";
    if (token.startsWith('"') || token.startsWith("'")) return "hatch-token-string";
    if (/^\d/.test(token)) return "hatch-token-number";
    if (/^(String|System|Main|Object|Integer|Double|Boolean|Exception|RuntimeException)$/.test(token)) return "hatch-token-type";
    return "hatch-token-keyword";
  });
}

function tokenizeJavaScript(code) {
  const pattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\`(?:\\.|[^\`\\])*\`|\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|export|from|async|await|try|catch|finally|throw|typeof|instanceof|true|false|null|undefined)\b|\b(?:console|Math|Array|Object|String|Number|Boolean|Promise|Date|JSON)\b|\b\d+(?:\.\d+)?\b)/g;
  return pushTokens(code, pattern, (token) => {
    if (token.startsWith("//") || token.startsWith("/*")) return "hatch-token-comment";
    if (token.startsWith("'") || token.startsWith('"') || token.startsWith("`")) return "hatch-token-string";
    if (/^\d/.test(token)) return "hatch-token-number";
    if (/^(console|Math|Array|Object|String|Number|Boolean|Promise|Date|JSON)$/.test(token)) return "hatch-token-type";
    return "hatch-token-keyword";
  });
}

function tokenizePython(code) {
  const pattern = /(#[^\n]*|'''[\s\S]*?'''|"""[\s\S]*?"""|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b(?:def|class|return|if|elif|else|for|while|in|import|from|as|try|except|finally|raise|with|lambda|yield|async|await|pass|break|continue|and|or|not|is|None|True|False)\b|\b(?:print|len|range|str|int|float|list|dict|set|tuple|bool|main)\b|\b\d+(?:\.\d+)?\b)/g;
  return pushTokens(code, pattern, (token) => {
    if (token.startsWith("#")) return "hatch-token-comment";
    if (token.startsWith("'") || token.startsWith('"')) return "hatch-token-string";
    if (/^\d/.test(token)) return "hatch-token-number";
    if (/^(print|len|range|str|int|float|list|dict|set|tuple|bool|main)$/.test(token)) return "hatch-token-type";
    return "hatch-token-keyword";
  });
}

function tokenizeCss(code) {
  const pattern = /(\/\*[\s\S]*?\*\/|#[0-9a-fA-F]{3,8}\b|\b(?:px|rem|em|vh|vw|%|s|ms|deg)\b|\b(?:display|position|width|height|margin|padding|color|background|font|font-size|font-family|line-height|border|border-radius|gap|grid|grid-template-columns|grid-template-rows|align-items|justify-content|min-height|max-width|overflow|opacity|transform|transition)\b|:[a-zA-Z-]+|\.[a-zA-Z_-][\w-]*|#[a-zA-Z_-][\w-]*|\b\d+(?:\.\d+)?\b)/g;
  return pushTokens(code, pattern, (token) => {
    if (token.startsWith("/*")) return "hatch-token-comment";
    if (token.startsWith(".") || (token.startsWith("#") && !/^#[0-9a-fA-F]{3,8}$/.test(token))) return "hatch-token-tag";
    if (/^#[0-9a-fA-F]{3,8}$/.test(token)) return "hatch-token-string";
    if (/^\d/.test(token)) return "hatch-token-number";
    if (token.startsWith(":")) return "hatch-token-type";
    return "hatch-token-keyword";
  });
}

function tokenizeHtml(code) {
  const pattern = /(<!--[\s\S]*?-->|<!doctype[^>]*>|<\/?[A-Za-z][^>]*>|\b(?:class|id|href|src|alt|title|name|content|charset|lang|type|rel|value|placeholder)\b|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/gi;
  return pushTokens(code, pattern, (token) => {
    if (token.startsWith("<!--")) return "hatch-token-comment";
    if (token.startsWith("<")) return "hatch-token-tag";
    if (token.startsWith('"') || token.startsWith("'")) return "hatch-token-string";
    return "hatch-token-type";
  });
}

function usePersistentCode(storageKey, initialValue) {
  const [code, setCode] = useState(() => {
    try {
      return window.localStorage.getItem(storageKey) ?? initialValue;
    } catch (_) {
      return initialValue;
    }
  });

  const update = (next) => {
    setCode(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch (_) {
      // The editor remains writable if storage is unavailable.
    }
  };

  return [code, update];
}

function usePersistentBoolean(storageKey, initialValue = false) {
  const [value, setValue] = useState(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      return saved === null ? initialValue : saved === "true";
    } catch (_) {
      return initialValue;
    }
  });

  const update = (nextValue) => {
    const resolved =
      typeof nextValue === "function" ? nextValue(value) : Boolean(nextValue);
    setValue(resolved);
    try {
      window.localStorage.setItem(storageKey, String(resolved));
    } catch (_) {
      // The connection toggle remains functional when storage is unavailable.
    }
  };

  return [value, update];
}

function attachCssToHtml(html, css) {
  const nonce = document.querySelector('script[nonce]')?.nonce || '';
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const styleTag = `<style nonce="${nonce}" data-hashcod-hatch-css>\n${safeCss}\n</style>`;
  if (/<\/head\s*>/i.test(html)) {
    return html.replace(/<\/head\s*>/i, `${styleTag}\n</head>`);
  }
  return `${styleTag}\n${html}`;
}

const PYODIDE_INDEX_URL = "https://cdn.jsdelivr.net/pyodide/v0.28.3/full/";
const PYTHON_RUN_TIMEOUT_MS = 10000;

function createPythonRun(code, onChunk) {
  const workerSource = `
self.onmessage = async (event) => {
  const { code, indexURL } = event.data;
  try {
    importScripts(indexURL + "pyodide.js");
    const pyodide = await loadPyodide({ indexURL });
    pyodide.setStdout({
      batched: (text) => self.postMessage({ type: "stdout", text })
    });
    pyodide.setStderr({
      batched: (text) => self.postMessage({ type: "stderr", text })
    });
    const result = await pyodide.runPythonAsync(code);
    if (result !== undefined && result !== null && String(result) !== "None") {
      self.postMessage({ type: "result", text: String(result) });
    }
    self.postMessage({ type: "done" });
  } catch (error) {
    self.postMessage({
      type: "error",
      text: error && error.message ? error.message : String(error)
    });
  }
};
`;

  const blobUrl = URL.createObjectURL(
    new Blob([workerSource], { type: "text/javascript" }),
  );
  const worker = new Worker(blobUrl);
  let settled = false;
  let resolvePromise;

  const finish = (status) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timeout);
    worker.terminate();
    URL.revokeObjectURL(blobUrl);
    resolvePromise(status);
  };

  const promise = new Promise((resolve) => {
    resolvePromise = resolve;
  });

  const timeout = window.setTimeout(() => {
    onChunk("stderr", "Execution stopped after 10 seconds.");
    finish("timeout");
  }, PYTHON_RUN_TIMEOUT_MS);

  worker.onmessage = (event) => {
    const message = event.data || {};
    if (message.type === "stdout" || message.type === "stderr" || message.type === "result") {
      onChunk(message.type, String(message.text ?? ""));
      return;
    }
    if (message.type === "done") {
      finish("success");
      return;
    }
    if (message.type === "error") {
      onChunk("stderr", String(message.text ?? "Python execution failed."));
      finish("error");
    }
  };

  worker.onerror = (event) => {
    onChunk("stderr", event.message || "Python worker failed.");
    finish("error");
  };

  worker.postMessage({ code, indexURL: PYODIDE_INDEX_URL });

  return {
    promise,
    cancel() {
      finish("cancelled");
    },
  };
}

function PythonTerminal({ output, running, onBack }) {
  return (
    <div id="d5PythonTerminal" className="hatch-python-terminal" role="region" aria-live="polite">
      <div className="hatch-python-terminal-bar">
        <span>{running ? "Running Python…" : "Python terminal"}</span>
        <button
          id="d5PythonTerminalBack"
          className="hatch-python-terminal-back"
          type="button"
          onClick={onBack}
        >
          Code
        </button>
      </div>
      <pre id="d5PythonTerminalOutput" className="hatch-python-terminal-output">
        {output.length ? output.join("\n") : "Ready."}
      </pre>
    </div>
  );
}

function CodePane({
  inputId,
  copyId,
  paneKey,
  filename,
  icon,
  code,
  originalCode,
  setCode,
  tokenize,
  inputLabel,
  autoFocus = false,
  preview = false,
  previewButtonId,
  previewFrameId,
  previewSource,
  beforeCopyAction = null,
  alternateView = null,
  showAlternate = false,
  onFilesAccepted,
  hidden = false,
}) {
  const textareaRef = useRef(null);
  const highlightRef = useRef(null);
  const copyTimerRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const highlighted = useMemo(() => tokenize(code), [code, tokenize]);

  useEffect(() => {
    registerPane({ id: paneKey, label: filename, filename, lang: paneKey, code, originalCode: originalCode ?? code, group: 'core' });
  }, [paneKey, filename, code, originalCode]);
  useEffect(() => () => unregisterPane(paneKey), [paneKey]);

  useEffect(() => {
    if (!autoFocus) return undefined;
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [autoFocus]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const handleEditorKeyDown = (event) => {
    if (event.key !== "Tab") return;
    event.preventDefault();
    const node = event.currentTarget;
    const start = node.selectionStart;
    const end = node.selectionEnd;
    const next = code.slice(0, start) + "  " + code.slice(end);
    setCode(next);
    requestAnimationFrame(() => {
      node.selectionStart = node.selectionEnd = start + 2;
    });
  };

  const syncScroll = (event) => {
    if (!highlightRef.current) return;
    highlightRef.current.scrollTop = event.currentTarget.scrollTop;
    highlightRef.current.scrollLeft = event.currentTarget.scrollLeft;
  };

  const copyCode = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(code);
      ok = true;
    } catch (_) {
      const fallback = document.createElement("textarea");
      fallback.value = code;
      fallback.setAttribute("readonly", "");
      fallback.style.position = "fixed";
      fallback.style.opacity = "0";
      document.body.appendChild(fallback);
      fallback.select();
      ok = document.execCommand("copy");
      fallback.remove();
    }
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  const downloadCode = () => {
    const blob = new Blob([code], { type: "text/plain" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const runCode = () => {
    pushRunCommand({ commands: buildRunCommand({ lang: paneKey, filename, code }), label: filename });
  };

  return (
    <section className="hatch-code-pane" data-code-pane={paneKey} hidden={hidden || undefined}>
      <div className="hatch-code-header">
        <div className="hatch-code-file">
          {icon}
          <span>{filename}</span>
        </div>
        <div className="hatch-code-header-actions">
          {beforeCopyAction}
          <TustSelectButton id={paneKey} filename={filename} />
          <CodeToFilesButton code={code} filename={filename} onAccepted={onFilesAccepted} />
          <button
            className="hatch-code-run"
            type="button"
            aria-label={`Run ${filename}`}
            title={`Run ${filename}`}
            onClick={runCode}
          >
            <RunIcon />
          </button>
          <button
            className="hatch-code-share"
            type="button"
            aria-label={`Share ${filename}`}
            title={`Share ${filename}`}
            onClick={() => setShareOpen(true)}
          >
            <SparkleMark />
          </button>
          <button
            className="hatch-code-download"
            type="button"
            aria-label={`Download ${filename}`}
            title={`Download ${filename}`}
            onClick={downloadCode}
          >
            <DownloadIcon />
          </button>
          <button
            id={copyId}
            className="hatch-code-copy"
            type="button"
            aria-label={copied ? "Copied" : `Copy ${filename}`}
            title={copied ? "Copied" : "Copy code"}
            onClick={copyCode}
          >
            <CopyIcon checked={copied} />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>

          {preview && (
            <button
              id={previewButtonId}
              className={`hatch-code-preview-toggle${showPreview ? " is-active" : ""}`}
              type="button"
              aria-label={showPreview ? "Back to HTML code" : "Preview HTML page"}
              aria-pressed={showPreview ? "true" : "false"}
              title={showPreview ? "Back to code" : "Preview page"}
              onClick={() => setShowPreview((value) => !value)}
            >
              <HtmlPreviewIcon />
            </button>
          )}
        </div>
      </div>

      <div className="hatch-code-editor-wrap">
        {preview && showPreview ? (
          <iframe
            id={previewFrameId}
            className="hatch-html-preview-frame"
            title="HTML page preview"
            srcDoc={previewSource ?? code}
            sandbox="allow-scripts"
          />
        ) : showAlternate && alternateView ? (
          alternateView
        ) : (
          <>
            <pre ref={highlightRef} className="hatch-code-highlight" aria-hidden="true">
              <code>{highlighted}</code>
            </pre>
            <textarea
              id={inputId}
              ref={textareaRef}
              className="hatch-code-input"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={handleEditorKeyDown}
              onScroll={syncScroll}
              spellCheck="false"
              autoCapitalize="off"
              autoCorrect="off"
              aria-label={inputLabel}
            />
          </>
        )}
      </div>
      {shareOpen && (
        <HatchShareDialog openId={paneKey} onClose={() => setShareOpen(false)} />
      )}
    </section>
  );
}

function HatchCodeEditor({ open, onClose }) {
  const reduce = useReducedMotion();
  const [tsxCode, setTsxCode] = usePersistentCode(HATCH_STORAGE_KEY, DEFAULT_HATCH_CODE);
  const [javaCode, setJavaCode] = usePersistentCode(
    JAVA_HATCH_STORAGE_KEY,
    DEFAULT_JAVA_HATCH_CODE,
  );
  const [javascriptCode, setJavaScriptCode] = usePersistentCode(
    JAVASCRIPT_HATCH_STORAGE_KEY,
    DEFAULT_JAVASCRIPT_HATCH_CODE,
  );
  const [htmlCode, setHtmlCode] = usePersistentCode(
    HTML_HATCH_STORAGE_KEY,
    DEFAULT_HTML_HATCH_CODE,
  );
  const [cssCode, setCssCode] = usePersistentCode(
    CSS_HATCH_STORAGE_KEY,
    DEFAULT_CSS_HATCH_CODE,
  );
  const [cssLinkedToHtml, setCssLinkedToHtml] = usePersistentBoolean(
    CSS_HTML_LINK_STORAGE_KEY,
    false,
  );
  const [pythonCode, setPythonCode] = usePersistentCode(
    PYTHON_HATCH_STORAGE_KEY,
    DEFAULT_PYTHON_HATCH_CODE,
  );
  const [pythonTerminalOpen, setPythonTerminalOpen] = useState(false);
  const [pythonRunning, setPythonRunning] = useState(false);
  const [pythonOutput, setPythonOutput] = useState([]);
  const pythonRunRef = useRef(null);
  const modernDrafts = useModernLanguageDrafts(open);
  const codeImport = useConDatImport({
    open,
    editors: {
      ...Object.fromEntries(MODERN_LANGUAGES.map(item => [item.id, { value: modernDrafts.values[item.id], set: value => modernDrafts.set(item.id, value), ready: modernDrafts.ready, original: item.code, inputId: `hatch-modern-${item.id}` }])),
      tsx: { value: tsxCode, set: setTsxCode, original: DEFAULT_HATCH_CODE, inputId: 'd5HatchCodeInput' },
      javascript: { value: javascriptCode, set: setJavaScriptCode, original: DEFAULT_JAVASCRIPT_HATCH_CODE, inputId: 'd5JavaScriptHatchCodeInput' },
      java: { value: javaCode, set: setJavaCode, original: DEFAULT_JAVA_HATCH_CODE, inputId: 'd5JavaHatchCodeInput' },
      html: { value: htmlCode, set: setHtmlCode, original: DEFAULT_HTML_HATCH_CODE, inputId: 'd5HtmlHatchCodeInput' },
      css: { value: cssCode, set: setCssCode, original: DEFAULT_CSS_HATCH_CODE, inputId: 'd5CssHatchCodeInput' },
      python: { value: pythonCode, set: setPythonCode, original: DEFAULT_PYTHON_HATCH_CODE, inputId: 'd5PythonHatchCodeInput' },
    },
    onApplied: (language, task) => {
      if (task?.batch) setAllBlocks(false);   // st-net: entorno de minired con solo sus bloques; con.dat y una copia restaurada no ocultan lo que ya se ve
      if (language === 'python') { pythonRunRef.current?.cancel(); pythonRunRef.current = null; setPythonRunning(false); setPythonTerminalOpen(false); setPythonOutput([]); }
    },
  });

  // Bloques visibles: todos («Mostrar bloques») o solo los que recibieron código (con.dat / st-net / copia restaurada).
  const [allBlocks, setAllBlocks] = useState(false);
  useEffect(() => { if (!open) setAllBlocks(false); }, [open]);
  const blocksShown = allBlocks || Boolean(codeImport.activeLanguages);
  const blockVisible = id => allBlocks || Boolean(codeImport.activeLanguages?.includes(id));
  const closeBlocks = () => { setAllBlocks(false); codeImport.closeBlocks(); };
  const showBlocks = codeImport.showBlocks;
  useEffect(() => {
    const reveal = event => { const id = event.detail?.id; if (typeof id === 'string' && id.length <= 40) showBlocks([id]); };
    window.addEventListener('hashcod:reveal-block', reveal);
    return () => window.removeEventListener('hashcod:reveal-block', reveal);
  }, [showBlocks]);

  const [runEntry, setRunEntry] = useState(() => getRunCommand());
  const [runToken, setRunToken] = useState(() => getRunToken());
  useEffect(() => subscribeRun(() => {
    setRunEntry(getRunCommand());
    setRunToken(getRunToken());
  }), []);

  const htmlPreviewSource = useMemo(
    () => (cssLinkedToHtml ? attachCssToHtml(htmlCode, cssCode) : htmlCode),
    [htmlCode, cssCode, cssLinkedToHtml],
  );

  useEffect(
    () => () => {
      pythonRunRef.current?.cancel();
      pythonRunRef.current = null;
    },
    [],
  );

  const runPython = () => {
    if (pythonRunning) return;

    pythonRunRef.current?.cancel();
    setPythonTerminalOpen(true);
    setPythonRunning(true);
    setPythonOutput(["$ python main.py"]);

    const run = createPythonRun(pythonCode, (type, chunk) => {
      const prefix = type === "stderr" ? "[stderr] " : type === "result" ? "=> " : "";
      setPythonOutput((current) => [...current, `${prefix}${chunk}`]);
    });
    pythonRunRef.current = run;

    run.promise.finally(() => {
      if (pythonRunRef.current === run) {
        pythonRunRef.current = null;
        setPythonRunning(false);
      }
    });
  };

  useEffect(() => {
    if (!open) return undefined;
    document.body.classList.add("hashcod-hatch-open");
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("hashcod-hatch-open");
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const navigateCommand = action => {
    const target = commandNavigationTarget(action);
    if (!target) throw new Error('Esta herramienta no está disponible.');
    const button = target.slot ? document.querySelector(`button[data-slot="${target.slot}"]`) : null;
    if (target.slot && (!(button instanceof HTMLButtonElement) || button.disabled)) throw new Error('Abre el Toolbook antes de ejecutar este comando.');
    onClose();
    requestAnimationFrame(() => {
      if (target.slot) { if (button.isConnected) button.click(); }
      else window.dispatchEvent(new CustomEvent(target.event));
    });
  };

  return createPortal(
    <TustProvider><AnimatePresence>
      <motion.div
        id="d5HatchBackdrop"
        className="hatch-modal-backdrop"
        role="presentation"
        initial={reduce ? { opacity: 1 } : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduce ? 0 : 0.2 }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <motion.div
          id="d5HatchCodeEditor"
          className="hatch-code-shell hatch-code-shell-dual"
          role="dialog"
          aria-modal="true"
          aria-label="Hatch code editor"
          initial={reduce ? { opacity: 1 } : { opacity: 0, y: 16, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.985 }}
          transition={
            reduce
              ? { duration: 0 }
              : { type: "spring", stiffness: 390, damping: 30, mass: 0.72 }
          }
        >
          <button
            id="d5HatchClose"
            className="hatch-code-close"
            type="button"
            aria-label="Close Hatch editor"
            onClick={onClose}
          >
            ×
          </button>

          <div id="d5HatchCommandBar" className="hatch-command-bar">
            <span className="hatch-command-bar-icons">
              <span className="hatch-command-bar-icon hatch-command-bar-icon--badge" aria-label="Next.js" title="Next.js">
                <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Next.js</title><path fill="#FFFFFF" d="M18.665 21.978C16.758 23.255 14.465 24 12 24 5.377 24 0 18.623 0 12S5.377 0 12 0s12 5.377 12 12c0 3.583-1.574 6.801-4.067 9.001L9.219 7.2H7.2v9.596h1.615V9.251l9.85 12.727Zm-3.332-8.533 1.6 2.061V7.2h-1.6v6.245Z"></path></svg>
              </span>
              <span className="hatch-command-bar-icon" aria-label="Cloudflare" title="Cloudflare">
                <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Cloudflare</title><path fill="#F38020" d="M16.5088 16.8447c.1475-.5068.0908-.9707-.1553-1.3154-.2246-.3164-.6045-.499-1.0615-.5205l-8.6592-.1123a.1559.1559 0 0 1-.1333-.0713c-.0283-.042-.0351-.0986-.021-.1553.0278-.084.1123-.1484.2036-.1562l8.7359-.1123c1.0351-.0489 2.1601-.8868 2.5537-1.9136l.499-1.3013c.0215-.0561.0293-.1128.0147-.168-.5625-2.5463-2.835-4.4453-5.5499-4.4453-2.5039 0-4.6284 1.6177-5.3876 3.8614-.4927-.3658-1.1187-.5625-1.794-.499-1.2026.119-2.1665 1.083-2.2861 2.2856-.0283.31-.0069.6128.0635.894C1.5683 13.171 0 14.7754 0 16.752c0 .1748.0142.3515.0352.5273.0141.083.0844.1475.1689.1475h15.9814c.0909 0 .1758-.0645.2032-.1553l.12-.4268zm2.7568-5.5634c-.0771 0-.1611 0-.2383.0112-.0566 0-.1054.0415-.127.0976l-.3378 1.1744c-.1475.5068-.0918.9707.1543 1.3164.2256.3164.6055.498 1.0625.5195l1.8437.1133c.0557 0 .1055.0263.1329.0703.0283.043.0351.1074.0214.1562-.0283.084-.1132.1485-.204.1553l-1.921.1123c-1.041.0488-2.1582.8867-2.5527 1.914l-.1406.3585c-.0283.0713.0215.1416.0986.1416h6.5977c.0771 0 .1474-.0489.169-.126.1122-.4082.1757-.837.1757-1.2803 0-2.6025-2.125-4.727-4.7344-4.727"></path></svg>
              </span>
              <span className="hatch-command-bar-icon" aria-label="GitHub" title="GitHub">
                <svg role="img" viewBox="0 0 97.6 96" xmlns="http://www.w3.org/2000/svg"><title>GitHub Invertocat</title><path fill="currentColor" d="M48.9,0C21.8,0,0,22,0,49.2C0,71,14,89.4,33.4,95.9c2.4,0.5,3.3-1.1,3.3-2.4c0-1.1-0.1-5.1-0.1-9.1  c-13.6,2.9-16.4-5.9-16.4-5.9c-2.2-5.7-5.4-7.2-5.4-7.2c-4.4-3,0.3-3,0.3-3c4.9,0.3,7.5,5.1,7.5,5.1c4.4,7.5,11.4,5.4,14.2,4.1  c0.4-3.2,1.7-5.4,3.1-6.6c-10.8-1.1-22.2-5.4-22.2-24.3c0-5.4,1.9-9.8,5-13.2c-0.5-1.2-2.2-6.3,0.5-13c0,0,4.1-1.3,13.4,5.1  c3.9-1.1,8.1-1.6,12.2-1.6s8.3,0.6,12.2,1.6c9.3-6.4,13.4-5.1,13.4-5.1c2.7,6.8,1,11.8,0.5,13c3.2,3.4,5,7.8,5,13.2  c0,18.9-11.4,23.1-22.3,24.3c1.8,1.5,3.3,4.5,3.3,9.1c0,6.6-0.1,11.9-0.1,13.5c0,1.3,0.9,2.9,3.3,2.4C83.6,89.4,97.6,71,97.6,49.2  C97.7,22,75.8,0,48.9,0z"></path></svg>
              </span>
              <span className="hatch-command-bar-icon" aria-label="JavaScript" title="JavaScript">
                <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>JavaScript</title><rect width="24" height="24" fill="#F7DF1E"></rect><path fill="#000000" d="M22.034 18.276c-.175-1.095-.888-2.015-3.003-2.873-.736-.345-1.554-.585-1.797-1.14-.091-.33-.105-.51-.046-.705.15-.646.915-.84 1.515-.66.39.12.75.42.976.9 1.034-.676 1.034-.676 1.755-1.125-.27-.42-.404-.601-.586-.78-.63-.705-1.469-1.065-2.834-1.034l-.705.089c-.676.165-1.32.525-1.71 1.005-1.14 1.291-.811 3.541.569 4.471 1.365 1.02 3.361 1.244 3.616 2.205.24 1.17-.87 1.545-1.966 1.41-.811-.18-1.26-.586-1.755-1.336l-1.83 1.051c.21.48.45.689.81 1.109 1.74 1.756 6.09 1.666 6.871-1.004.029-.09.24-.705.074-1.65l.046.067zm-8.983-7.245h-2.248c0 1.938-.009 3.864-.009 5.805 0 1.232.063 2.363-.138 2.711-.33.689-1.18.601-1.566.48-.396-.196-.597-.466-.83-.855-.063-.105-.11-.196-.127-.196l-1.825 1.125c.305.63.75 1.172 1.324 1.517.855.51 2.004.675 3.207.405.783-.226 1.458-.691 1.811-1.411.51-.93.402-2.07.397-3.346.012-2.054 0-4.109 0-6.179l.004-.056z"></path></svg>
              </span>
              <span className="hatch-command-bar-icon" aria-label="Java" title="Java">
                <svg role="img" viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg"><title>Java</title><path fill="#0074BD" d="M47.617 98.12s-4.767 2.774 3.397 3.71c9.892 1.13 14.947.968 25.845-1.092 0 0 2.871 1.795 6.873 3.351-24.439 10.47-55.308-.607-36.115-5.969zm-2.988-13.665s-5.348 3.959 2.823 4.805c10.567 1.091 18.91 1.18 33.354-1.6 0 0 1.993 2.025 5.132 3.131-29.542 8.64-62.446.68-41.309-6.336z"></path><path fill="#EA2D2E" d="M69.802 61.271c6.025 6.935-1.58 13.17-1.58 13.17s15.289-7.891 8.269-17.777c-6.559-9.215-11.587-13.792 15.635-29.58 0 .001-42.731 10.67-22.324 34.187z"></path><path fill="#0074BD" d="M102.123 108.229s3.529 2.91-3.888 5.159c-14.102 4.272-58.706 5.56-71.094.171-4.451-1.938 3.899-4.625 6.526-5.192 2.739-.593 4.303-.485 4.303-.485-4.953-3.487-32.013 6.85-13.743 9.815 49.821 8.076 90.817-3.637 77.896-9.468zM49.912 70.294s-22.686 5.389-8.033 7.348c6.188.828 18.518.638 30.011-.326 9.39-.789 18.813-2.474 18.813-2.474s-3.308 1.419-5.704 3.053c-23.042 6.061-67.544 3.238-54.731-2.958 10.832-5.239 19.644-4.643 19.644-4.643zm40.697 22.747c23.421-12.167 12.591-23.86 5.032-22.285-1.848.385-2.677.72-2.677.72s.688-1.079 2-1.543c14.953-5.255 26.451 15.503-4.823 23.725 0-.002.359-.327.468-.617z"></path><path fill="#EA2D2E" d="M76.491 1.587S89.459 14.563 64.188 34.51c-20.266 16.006-4.621 25.13-.007 35.559-11.831-10.673-20.509-20.07-14.688-28.815C58.041 28.42 81.722 22.195 76.491 1.587z"></path><path fill="#0074BD" d="M52.214 126.021c22.476 1.437 57-.8 57.817-11.436 0 0-1.571 4.032-18.577 7.231-19.186 3.612-42.854 3.191-56.887.874 0 .001 2.875 2.381 17.647 3.331z"></path></svg>
              </span>
              <span className="hatch-command-bar-icon hatch-command-bar-icon--badge" aria-label="Bash" title="Bash">
                <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Bash</title><path fill="#FFFFFF" d="M21.038,4.9l-7.577-4.498C13.009,0.134,12.505,0,12,0c-0.505,0-1.009,0.134-1.462,0.403L2.961,4.9 C2.057,5.437,1.5,6.429,1.5,7.503v8.995c0,1.073,0.557,2.066,1.462,2.603l7.577,4.497C10.991,23.866,11.495,24,12,24 c0.505,0,1.009-0.134,1.461-0.402l7.577-4.497c0.904-0.537,1.462-1.529,1.462-2.603V7.503C22.5,6.429,21.943,5.437,21.038,4.9z M15.17,18.946l0.013,0.646c0.001,0.078-0.05,0.167-0.111,0.198l-0.383,0.22c-0.061,0.031-0.111-0.007-0.112-0.085L14.57,19.29 c-0.328,0.136-0.66,0.169-0.872,0.084c-0.04-0.016-0.057-0.075-0.041-0.142l0.139-0.584c0.011-0.046,0.036-0.092,0.069-0.121 c0.012-0.011,0.024-0.02,0.036-0.026c0.022-0.011,0.043-0.014,0.062-0.006c0.229,0.077,0.521,0.041,0.802-0.101 c0.357-0.181,0.596-0.545,0.592-0.907c-0.003-0.328-0.181-0.465-0.613-0.468c-0.55,0.001-1.064-0.107-1.072-0.917 c-0.007-0.667,0.34-1.361,0.889-1.8l-0.007-0.652c-0.001-0.08,0.048-0.168,0.111-0.2l0.37-0.236 c0.061-0.031,0.111,0.007,0.112,0.087l0.006,0.653c0.273-0.109,0.511-0.138,0.726-0.088c0.047,0.012,0.067,0.076,0.048,0.151 l-0.144,0.578c-0.011,0.044-0.036,0.088-0.065,0.116c-0.012,0.012-0.025,0.021-0.038,0.028c-0.019,0.01-0.038,0.013-0.057,0.009 c-0.098-0.022-0.332-0.073-0.699,0.113c-0.385,0.195-0.52,0.53-0.517,0.778c0.003,0.297,0.155,0.387,0.681,0.396 c0.7,0.012,1.003,0.318,1.01,1.023C16.105,17.747,15.736,18.491,15.17,18.946z M19.143,17.859c0,0.06-0.008,0.116-0.058,0.145 l-1.916,1.164c-0.05,0.029-0.09,0.004-0.09-0.056v-0.494c0-0.06,0.037-0.093,0.087-0.122l1.887-1.129 c0.05-0.029,0.09-0.004,0.09,0.056V17.859z M20.459,6.797l-7.168,4.427c-0.894,0.523-1.553,1.109-1.553,2.187v8.833 c0,0.645,0.26,1.063,0.66,1.184c-0.131,0.023-0.264,0.039-0.398,0.039c-0.42,0-0.833-0.114-1.197-0.33L3.226,18.64 c-0.741-0.44-1.201-1.261-1.201-2.142V7.503c0-0.881,0.46-1.702,1.201-2.142l7.577-4.498c0.363-0.216,0.777-0.33,1.197-0.33 c0.419,0,0.833,0.114,1.197,0.33l7.577,4.498c0.624,0.371,1.046,1.013,1.164,1.732C21.686,6.557,21.12,6.411,20.459,6.797z"></path></svg>
              </span>
              <span className="hatch-command-bar-icon" aria-label="CSS" title="CSS">
                <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>CSS</title><path fill="#1572B6" d="M0 0v20.16A3.84 3.84 0 0 0 3.84 24h16.32A3.84 3.84 0 0 0 24 20.16V3.84A3.84 3.84 0 0 0 20.16 0Zm14.256 13.08c1.56 0 2.28 1.08 2.304 2.64h-1.608c.024-.288-.048-.6-.144-.84-.096-.192-.288-.264-.552-.264-.456 0-.696.264-.696.84-.024.576.288.888.768 1.08.72.288 1.608.744 1.92 1.296q.432.648.432 1.656c0 1.608-.912 2.592-2.496 2.592-1.656 0-2.4-1.032-2.424-2.688h1.68c0 .792.264 1.176.792 1.176.264 0 .456-.072.552-.24.192-.312.24-1.176-.048-1.512-.312-.408-.912-.6-1.32-.816q-.828-.396-1.224-.936c-.24-.36-.36-.888-.36-1.536 0-1.44.936-2.472 2.424-2.448m5.4 0c1.584 0 2.304 1.08 2.328 2.64h-1.608c0-.288-.048-.6-.168-.84-.096-.192-.264-.264-.528-.264-.48 0-.72.264-.72.84s.288.888.792 1.08c.696.288 1.608.744 1.92 1.296.264.432.408.984.408 1.656.024 1.608-.888 2.592-2.472 2.592-1.68 0-2.424-1.056-2.448-2.688h1.68c0 .744.264 1.176.792 1.176.264 0 .456-.072.552-.24.216-.312.264-1.176-.048-1.512-.288-.408-.888-.6-1.32-.816-.552-.264-.96-.576-1.2-.936s-.36-.888-.36-1.536c-.024-1.44.912-2.472 2.4-2.448m-11.031.018c.711-.006 1.419.198 1.839.63.432.432.672 1.128.648 1.992H9.336c.024-.456-.096-.792-.432-.96-.312-.144-.768-.048-.888.24-.12.264-.192.576-.168.864v3.504c0 .744.264 1.128.768 1.128a.65.65 0 0 0 .552-.264c.168-.24.192-.552.168-.84h1.776c.096 1.632-.984 2.712-2.568 2.688-1.536 0-2.496-.864-2.472-2.472v-4.032c0-.816.24-1.44.696-1.848.432-.408 1.146-.624 1.857-.63"></path></svg>
              </span>
              <span className="hatch-command-bar-icon" aria-label="Docker" title="Docker">
                <svg role="img" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><title>Docker</title><path fill="#2496ED" d="M13.983 11.078h2.119a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.119a.185.185 0 00-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 00.186-.186V3.574a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 00.186-.186V6.29a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 00.184-.186V6.29a.185.185 0 00-.185-.185H8.1a.185.185 0 00-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 00.185-.186V6.29a.185.185 0 00-.185-.185H5.136a.186.186 0 00-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 00.185-.185V9.006a.185.185 0 00-.184-.186h-2.12a.186.186 0 00-.186.186v1.887c0 .102.084.185.186.185m-2.92 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.082.185.185.185M23.763 9.89c-.065-.051-.672-.51-1.954-.51-.338.001-.676.03-1.01.087-.248-1.7-1.653-2.53-1.716-2.566l-.344-.199-.226.327c-.284.438-.49.922-.612 1.43-.23.97-.09 1.882.403 2.661-.595.332-1.55.413-1.744.42H.751a.751.751 0 00-.75.748 11.376 11.376 0 00.692 4.062c.545 1.428 1.355 2.48 2.41 3.124 1.18.723 3.1 1.137 5.275 1.137.983.003 1.963-.086 2.93-.266a12.248 12.248 0 003.823-1.389c.98-.567 1.86-1.288 2.61-2.136 1.252-1.418 1.998-2.997 2.553-4.4h.221c1.372 0 2.215-.549 2.68-1.009.309-.293.55-.65.707-1.046l.098-.288Z"></path></svg>
              </span>
            </span>
            <CodeBlockCommand
              {...convertNpmCommand("npx shadcn@latest add button")}
              {...(runEntry ? {
                run: runEntry.commands.npm,
                npm: runEntry.commands.npm,
                pnpm: runEntry.commands.pnpm,
                yarn: runEntry.commands.yarn,
                bun: runEntry.commands.bun,
              } : {})}
              icons={{ run: <span className="cbc-icon" aria-hidden="true"><RunIcon /></span> }}
              show={runEntry ? ["run", "shadcn", "pnpm", "npm", "yarn", "bun"] : ["shadcn", "pnpm", "npm", "yarn", "bun"]}
              forceActive="run"
              forceActiveToken={runToken}
            />
          </div>

          <TustTray />
          <div id="d5HatchCodeGrid" className={`hatch-code-grid-scroll ${allBlocks ? 'hatch-code-grid--all' : blocksShown ? 'hatch-code-grid--minired' : 'hatch-code-grid--files'}`}>
            <HashcodCommandPane onNavigate={navigateCommand} onCodeImport={codeImport.importCode} onWorkspaceRestore={codeImport.restoreWorkspace} draftNotice={modernDrafts.ready ? modernDrafts.notice : 'Cargando borradores de lenguajes…'} />
            {/* Los bloques de código no se muestran al abrir: la consola y, debajo, una ficha de comando por archivo de Files. Siguen montados
                (ocultos) para que sus borradores, la copia del espacio de trabajo y con.dat / st-net funcionen; se ven con «Mostrar bloques»
                o al recibir código, y «Cerrar bloques» los vuelve a ocultar sin perder nada. */}
            {blocksShown ? <div className="hcc-minired-workspace" role="status"><span><strong>{allBlocks ? 'Bloques de código' : codeImport.activeLanguages.length > 1 ? 'Entorno de minired' : 'Bloque importado'}</strong>{allBlocks ? ' · todos los lenguajes' : ` · ${codeImport.activeLanguages.join(' · ')}`}<small>{allBlocks ? 'Tus borradores se guardan aunque cierres los bloques.' : 'El código se preparó sin ejecutarse. El entrenamiento y la exportación ONNX se realizan en tu software local. Al cerrar, el código se conserva.'}</small></span><button type="button" onClick={closeBlocks}>Cerrar bloques</button></div>
              : <><div className="hcc-blocks-bar"><span>Bloques de código<small>Tus borradores siguen guardados aunque no se vean.</small></span><button type="button" onClick={() => setAllBlocks(true)}>Mostrar bloques</button></div><FileCommandCards /></>}
            <>
            <CodePane
              onFilesAccepted={onClose}
              key={`tsx-${codeImport.epochs.tsx || 0}`}
              paneKey="tsx"
              hidden={!blockVisible('tsx')}
              inputId="d5HatchCodeInput"
              copyId="d5HatchCopy"
              filename="my-component.tsx"
              icon={<ReactIcon />}
              code={tsxCode}
              originalCode={DEFAULT_HATCH_CODE}
              setCode={setTsxCode}
              tokenize={tokenizeTsx}
              inputLabel="Editable TSX code"
            />
            </>

            <>
            <CodePane
              onFilesAccepted={onClose}
              key={`javascript-${codeImport.epochs.javascript || 0}`}
              paneKey="javascript"
              hidden={!blockVisible('javascript')}
              inputId="d5JavaScriptHatchCodeInput"
              copyId="d5JavaScriptHatchCopy"
              filename="script.js"
              icon={<JavaScriptIcon />}
              code={javascriptCode}
              originalCode={DEFAULT_JAVASCRIPT_HATCH_CODE}
              setCode={setJavaScriptCode}
              tokenize={tokenizeJavaScript}
              inputLabel="Editable JavaScript code"
            />
            </>

            <>
            <CodePane
              onFilesAccepted={onClose}
              key={`css-${codeImport.epochs.css || 0}`}
              paneKey="css"
              hidden={!blockVisible('css')}
              inputId="d5CssHatchCodeInput"
              copyId="d5CssHatchCopy"
              filename="styles.css"
              icon={<CssIcon />}
              code={cssCode}
              originalCode={DEFAULT_CSS_HATCH_CODE}
              setCode={setCssCode}
              tokenize={tokenizeCss}
              inputLabel="Editable CSS code"
              beforeCopyAction={
                <button
                  id="d5CssHtmlLink"
                  className={`hatch-code-link-toggle${cssLinkedToHtml ? " is-active" : ""}`}
                  type="button"
                  aria-label={cssLinkedToHtml ? "Disconnect CSS from HTML" : "Connect CSS to HTML"}
                  aria-pressed={cssLinkedToHtml ? "true" : "false"}
                  title={cssLinkedToHtml ? "CSS connected to HTML" : "Connect CSS to HTML"}
                  onClick={() => setCssLinkedToHtml((value) => !value)}
                >
                  <CssHtmlLinkIcon />
                </button>
              }
            />
            </>

            <>
            <CodePane
              onFilesAccepted={onClose}
              key={`java-${codeImport.epochs.java || 0}`}
              paneKey="java"
              hidden={!blockVisible('java')}
              inputId="d5JavaHatchCodeInput"
              copyId="d5JavaHatchCopy"
              filename="Main.java"
              icon={<JavaIcon />}
              code={javaCode}
              originalCode={DEFAULT_JAVA_HATCH_CODE}
              setCode={setJavaCode}
              tokenize={tokenizeJava}
              inputLabel="Editable Java code"
            />
            </>

            <>
            <CodePane
              onFilesAccepted={onClose}
              key={`html-${codeImport.epochs.html || 0}`}
              paneKey="html"
              hidden={!blockVisible('html')}
              inputId="d5HtmlHatchCodeInput"
              copyId="d5HtmlHatchCopy"
              filename="index.html"
              icon={<HtmlIcon />}
              code={htmlCode}
              originalCode={DEFAULT_HTML_HATCH_CODE}
              setCode={setHtmlCode}
              tokenize={tokenizeHtml}
              inputLabel="Editable HTML code"
              preview
              previewButtonId="d5HtmlHatchPreview"
              previewFrameId="d5HtmlHatchPreviewFrame"
              previewSource={htmlPreviewSource}
            />
            </>

            <>
            <CodePane
              onFilesAccepted={onClose}
              key={`python-${codeImport.epochs.python || 0}`}
              paneKey="python"
              hidden={!blockVisible('python')}
              inputId="d5PythonHatchCodeInput"
              copyId="d5PythonHatchCopy"
              filename="main.py"
              icon={<PythonIcon />}
              code={pythonCode}
              originalCode={DEFAULT_PYTHON_HATCH_CODE}
              setCode={setPythonCode}
              tokenize={tokenizePython}
              inputLabel="Editable Python code"
              beforeCopyAction={
                <button
                  id="d5PythonRun"
                  className={`hatch-code-python-run${pythonTerminalOpen ? " is-active" : ""}`}
                  type="button"
                  aria-label={pythonRunning ? "Python is running" : "Run Python code"}
                  aria-pressed={pythonTerminalOpen ? "true" : "false"}
                  title={pythonRunning ? "Running Python…" : "Run main.py"}
                  disabled={pythonRunning}
                  onClick={runPython}
                >
                  <PythonRunIcon />
                </button>
              }
              showAlternate={pythonTerminalOpen}
              alternateView={
                <PythonTerminal
                  output={pythonOutput}
                  running={pythonRunning}
                  onBack={() => setPythonTerminalOpen(false)}
                />
              }
            />
            </>
            <ExtraLanguageTablets onFilesAccepted={onClose} tablets={EXTRA_LANGUAGE_TABLETS} drafts={modernDrafts} epochs={codeImport.epochs} isVisible={blockVisible} />
          </div>
          {codeImport.confirmation && <ConDatConfirmation data={codeImport.confirmation} onConfirm={codeImport.confirm} onCancel={codeImport.cancel} />}
        </motion.div>
      </motion.div>
    </AnimatePresence></TustProvider>,
    document.body,
  );
}


function ExpandingPlaceholderIcon({ kind }) {
  if (kind === "square") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect x="6.5" y="6.5" width="11" height="11" rx="2.2" />
      </svg>
    );
  }

  if (kind === "dots") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="6" cy="12" r="1.35" fill="currentColor" stroke="none" />
        <circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" />
        <circle cx="18" cy="12" r="1.35" fill="currentColor" stroke="none" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="5.5" />
      <path d="M12 3.75v2.5M12 17.75v2.5M3.75 12h2.5M17.75 12h2.5" />
    </svg>
  );
}

const EXPANDING_BUTTON_ITEMS = Object.freeze([
  {
    id: "slot-1",
    domId: "d5ExpandingAction1",
    label: "Tokenización",
    icon: <TokenizationIcon />,
  },
  {
    // Ubicación en tiempo real (Aleph map view): captures the live position and hands the image to Files for its code.
    id: "slot-4",
    domId: "d5ExpandingAction4",
    label: "Ubicación",
    icon: <AlephIcon />,
  },
  // "Revisar solicitudes" (slot-2) moved to the admin dashboard (Negocio > Revisar solicitudes).
  {
    id: "slot-3",
    domId: "d5ExpandingAction3",
    label: "Editor de roles y skills",
    icon: <SkillEditorIcon />,
  },
]);

function ExpandingButtonGroup({
  items,
  label,
  defaultExpanded = null,
  onAction,
}) {
  const reduced = useReducedMotion() ?? false;
  const rootRef = useRef(null);
  const touchArmedRef = useRef(null);
  const firstEnabled =
    items.find((item) => !item.disabled)?.id ?? items[0]?.id ?? null;
  const restingId =
    items.some((item) => item.id === defaultExpanded)
      ? defaultExpanded
      : firstEnabled;
  const [expandedId, setExpandedId] = useState(restingId);
  const [focusedId, setFocusedId] = useState(restingId);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    setExpandedId((current) =>
      items.some((item) => item.id === current) ? current : restingId,
    );
  }, [items, restingId]);

  const activate = async (item) => {
    if (item.disabled || busyId === item.id) return;
    setExpandedId(item.id);
    onAction?.(item.id);

    try {
      const pending = item.onSelect?.();
      if (pending instanceof Promise) {
        setBusyId(item.id);
        await pending;
      }
    } finally {
      setBusyId((current) => (current === item.id ? null : current));
    }
  };

  const handlePointerDown = (item, event) => {
    if (event.pointerType === "touch" && expandedId !== item.id) {
      touchArmedRef.current = item.id;
      setExpandedId(item.id);
      return;
    }
    touchArmedRef.current = null;
  };

  const handleClick = (item) => {
    if (touchArmedRef.current === item.id) {
      touchArmedRef.current = null;
      return;
    }
    void activate(item);
  };

  const handleKeyDown = (event) => {
    const buttons = Array.from(
      rootRef.current?.querySelectorAll("[data-ebg-item]") ?? [],
    );
    const index = buttons.findIndex(
      (button) => button === document.activeElement,
    );
    if (index < 0) return;

    const last = buttons.length - 1;
    const next =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;

    if (next < 0) return;
    event.preventDefault();
    buttons[next].focus();
  };

  return (
    <div
      ref={rootRef}
      className="hashcod-expanding-button-group"
      role="toolbar"
      aria-label={label}
      aria-orientation="horizontal"
      data-hashcod-expanding-group="true"
      onKeyDown={handleKeyDown}
      onMouseLeave={() => setExpandedId(focusedId ?? restingId)}
      onBlur={(event) => {
        if (rootRef.current?.contains(event.relatedTarget)) return;
        setFocusedId(restingId);
        setExpandedId(restingId);
      }}
    >
      {items.map((item) => {
        const expanded = expandedId === item.id;
        const busy = busyId === item.id;

        return (
          <motion.button
            layout
            id={item.domId}
            key={item.id}
            type="button"
            className="hashcod-expanding-button-group__item"
            data-ebg-item=""
            data-id={item.id}
            data-expanded={expanded ? "true" : undefined}
            aria-label={item.label}
            aria-disabled={item.disabled || undefined}
            aria-busy={busy || undefined}
            tabIndex={focusedId === item.id ? 0 : -1}
            transition={
              reduced
                ? { duration: 0.1 }
                : { type: "spring", stiffness: 420, damping: 32, mass: 0.7 }
            }
            onPointerDown={(event) => handlePointerDown(item, event)}
            onMouseEnter={() => setExpandedId(item.id)}
            onFocus={(event) => {
              setFocusedId(item.id);
              try {
                if (event.currentTarget.matches(":focus-visible")) {
                  setExpandedId(item.id);
                }
              } catch {
                setExpandedId(item.id);
              }
            }}
            onClick={() => handleClick(item)}
          >
            <span
              className="hashcod-expanding-button-group__icon"
              aria-hidden="true"
            >
              {item.icon}
            </span>

            <AnimatePresence initial={false}>
              {expanded ? (
                <motion.span
                  key={item.id + "-label"}
                  className="hashcod-expanding-button-group__label"
                  aria-hidden="true"
                  initial={
                    reduced
                      ? { opacity: 0 }
                      : { opacity: 0, x: -6, filter: "blur(4px)" }
                  }
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={
                    reduced
                      ? { opacity: 0 }
                      : { opacity: 0, x: -4, filter: "blur(3px)" }
                  }
                  transition={
                    reduced
                      ? { duration: 0.1 }
                      : { duration: 0.18, ease: [0.16, 1, 0.3, 1] }
                  }
                >
                  {item.label}
                </motion.span>
              ) : null}
            </AnimatePresence>
          </motion.button>
        );
      })}
    </div>
  );
}


const FILE_VAULT_DB_NAME = "hashcod_file_vault_v1";
const FILE_VAULT_DB_VERSION = 1;
const FILE_VAULT_META_STORE = "files";
const FILE_VAULT_BLOB_STORE = "blobs";
const FILE_VAULT_SHARED = typeof document !== "undefined" && document.body?.dataset?.hashcodSharedWorkspace === "1";
const FILE_VAULT_ENDPOINT = FILE_VAULT_SHARED ? "/api/hashcod-shared-files" : "/api/hashcod-file-vault";
function hashcodPeriodReady() {
  try {
    if (window.__hashcodPeriodActive === true) return true;
    const body = document.body;
    if (!body?.dataset) return false;
    if (body.dataset.hashcodPeriodExpired === "1" || body.dataset.hashcodPeriodRequired === "1") return false;
    return Boolean(body.dataset.hashcodPeriodExpiresAt);
  } catch {
    return false;
  }
}

function fileVaultOpenDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB is unavailable."));
      return;
    }
    const request = window.indexedDB.open(
      FILE_VAULT_DB_NAME,
      FILE_VAULT_DB_VERSION,
    );
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILE_VAULT_META_STORE)) {
        db.createObjectStore(FILE_VAULT_META_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(FILE_VAULT_BLOB_STORE)) {
        db.createObjectStore(FILE_VAULT_BLOB_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open file storage."));
  });
}

async function fileVaultListLocal() {
  const db = await fileVaultOpenDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(FILE_VAULT_META_STORE, "readonly");
    const request = tx.objectStore(FILE_VAULT_META_STORE).getAll();
    request.onsuccess = () => {
      const rows = Array.isArray(request.result) ? request.result : [];
      rows.sort(
        (a, b) =>
          new Date(b.uploadedAt ?? 0).getTime() -
          new Date(a.uploadedAt ?? 0).getTime(),
      );
      resolve(rows);
    };
    request.onerror = () =>
      reject(request.error ?? new Error("Could not read local files."));
    tx.oncomplete = () => db.close();
    tx.onabort = () => db.close();
  });
}

async function fileVaultDeleteLocal(id) {
  const db = await fileVaultOpenDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [FILE_VAULT_META_STORE, FILE_VAULT_BLOB_STORE],
      "readwrite",
    );
    tx.objectStore(FILE_VAULT_META_STORE).delete(id);
    tx.objectStore(FILE_VAULT_BLOB_STORE).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error("Could not delete local file."));
    };
    tx.onabort = tx.onerror;
  });
}

function fileVaultNewId() {
  const suffix =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "")
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return "fv_" + suffix.slice(0, 40);
}

function fileVaultExt(name) {
  const clean = String(name || "");
  const dot = clean.lastIndexOf(".");
  if (dot <= 0 || dot === clean.length - 1) return "FILE";
  return clean
    .slice(dot + 1)
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 5)
    .toUpperCase() || "FILE";
}

function fileVaultFormatSize(bytes) {
  const value = Number(bytes || 0);
  if (value >= 1024 ** 3) return (value / 1024 ** 3).toFixed(2) + " GB";
  if (value >= 1024 ** 2) return (value / 1024 ** 2).toFixed(1) + " MB";
  if (value >= 1024) return Math.round(value / 1024) + " KB";
  return value + " B";
}

// A thin black rule with a centered glyph, below everything the workspace column has.
function WorkspaceDivider() {
  return (
    <div className="hashcod-workspace-divider">
      <Separator className="hashcod-workspace-divider__line" />
      <span className="hashcod-workspace-divider__mark"><ComponentIcon className="hashcod-workspace-divider__icon" /></span>
      <Separator className="hashcod-workspace-divider__line" />
    </div>
  );
}

function FileVaultPageIcon({ file, size = 40 }) {
  const ext = fileVaultExt(file?.name);
  return (
    <svg
      className="hfv-page"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <path
        className="hfv-page-line"
        d="M7.75 4A3.25 3.25 0 0 1 11 .75h16c.121 0 .238.048.323.134l10.793 10.793a.46.46 0 0 1 .134.323v24A3.25 3.25 0 0 1 35 39.25H11A3.25 3.25 0 0 1 7.75 36z"
      />
      <path className="hfv-page-line" d="M27 .5V8a4 4 0 0 0 4 4h7.5" />
      <rect width="29" height="16" x="1" y="18" rx="8" className="hfv-page-chip" />
      <text x="15.5" y="29.2" textAnchor="middle" className="hfv-page-ext">
        {ext}
      </text>
    </svg>
  );
}

function FileVaultStoreIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7.5h16v11.25A1.25 1.25 0 0 1 18.75 20H5.25A1.25 1.25 0 0 1 4 18.75z" />
      <path d="M3.5 4h17v3.5h-17zM9 11h6" />
    </svg>
  );
}

function FileVaultUploadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 16V5M8 9l4-4 4 4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

function FileVaultDownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 4v11M8 11l4 4 4-4" />
      <path d="M5 19h14" />
    </svg>
  );
}

function FileVaultTrashIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13" />
      <path d="M10 11v5M14 11v5" />
    </svg>
  );
}

function FileVaultCloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

async function fileVaultCloudList() {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  try {
  const response = await fetch(FILE_VAULT_ENDPOINT + "?action=list", {
    signal: controller.signal,
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (!response.ok) {
    const error = new Error("Cloud index unavailable.");
    error.status = response.status;
    throw error;
  }
  const payload = await response.json();
  return Array.isArray(payload.files) ? payload.files : [];
  } finally { window.clearTimeout(timer); }
}

function fileVaultCloudUpload(file, id, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", FILE_VAULT_ENDPOINT + "?action=upload", true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json");
    xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onProgress?.(Math.max(0, Math.min(100, (event.loaded / event.total) * 100)));
    };
    xhr.onerror = () => reject(new Error("Cloud upload unavailable."));
    xhr.onload = () => {
      let payload = {};
      try {
        payload = JSON.parse(xhr.responseText || "{}");
      } catch {
        payload = {};
      }
      if (xhr.status >= 200 && xhr.status < 300 && payload.ok) {
        onProgress?.(100);
        resolve(payload.file ?? {});
        return;
      }
      const error = new Error(payload.error || "Cloud upload unavailable.");
      error.status = xhr.status;
      reject(error);
    };
    const form = new FormData();
    form.append("id", id);
    form.append("file", file, file.name || "file");
    xhr.send(form);
  });
}

function fileVaultMerge(localRows, cloudRows) {
  const map = new Map();
  (cloudRows || []).forEach((row) => {
    if (!row?.id) return;
    map.set(row.id, {
      id: row.id,
      name: row.name || row.filename || "file",
      type: row.type || row.mime_type || "application/octet-stream",
      size: Number(row.size ?? row.size_bytes ?? 0),
      uploadedAt: row.uploadedAt || row.upload_date || new Date().toISOString(),
      cloud: true,
      local: false,
      totpProtected: Boolean(row.totpProtected),
      accessProtection: row.accessProtection,
      priceUsdCents: row.priceUsdCents ?? null,
    });
  });
  (localRows || []).forEach((row) => {
    if (!row?.id) return;
    const cloud = map.get(row.id);
    map.set(row.id, {
      ...(cloud || {}),
      ...row,
      cloud: Boolean(row.cloud || cloud?.cloud),
      local: true,
      accessProtection: cloud?.accessProtection || row.accessProtection,
      priceUsdCents: cloud ? cloud.priceUsdCents : row.priceUsdCents,
    });
  });
  return Array.from(map.values()).sort(
    (a, b) =>
      new Date(b.uploadedAt ?? 0).getTime() -
      new Date(a.uploadedAt ?? 0).getTime(),
  );
}

function FileVault({ actions, tokenizationOpen, onCloseTokenization }) {
  const [editorTokenization,setEditorTokenization]=useState(null);
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState([]);
  const [loadingFiles, setLoadingFiles] = useState(true);
  useEffect(() => { publishFiles(files); }, [files]);   // fichas y «hashcod ver» de Hashcod Command (file-command-store.js)
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const refreshSequence = useRef(0);
  const cloudDenied = useRef(false);
  const openToolRef = useRef(() => {});
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTransfers, setActiveTransfers] = useState([]);
  const [activeName, setActiveName] = useState("");
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState("");
  const [pdfToolOpen, setPdfToolOpen] = useState(false);
  const [formsOpen, setFormsOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [cloudroomOpen, setCloudroomOpen] = useState(false);   // several agents in one room (Cloudroom), output to Files   // the platform manual and its guided tour
  const addons = useAddons();   // tools this account has: Jupyter MFA (every account, RaaS per entry), Hashcod Craft (Premium+ or assigned)
  const [jupyterOpen, setJupyterOpen] = useState(false);   // JupyterLab in the user's browser (JupyterLite + Pyodide) at /jupyter/
  const [ubuntuOpen, setUbuntuOpen] = useState(false);   // a real Ubuntu Server VM on the user's own computer (Multipass + local agent)
  const [mailflareOpen, setMailflareOpen] = useState(false);   // the platform's mail, <usuario>@hashcodcodespace.dev (Mailflare)
  const [sherlockOpen, setSherlockOpen] = useState(false);   // Sherlock: a username across 400+ social networks
  const [sealOpen, setSealOpen] = useState(false);
  // «Novedades» dot on the seal button: only for signed-in accounts (one tiny request, privately cached 60 s);
  // «Mis constancias» keeps it in sync (hashcod:seal-unseen) when the account reads or marks its updates.
  // Buzón (docs/INBOX.md): punto rojo con los envíos sin leer, solo para cuentas con sesión; se revisa cada 2 minutos.
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inboxUnread, setInboxUnread] = useState(0);
  // RaaS: cada herramienta de esta barra (data-raas) se cobra con su precio al abrirse y queda en la bitácora diaria. La barra
  // solo existe con las herramientas activas (Pro o prueba), así que cada clic abre la herramienta de verdad.
  useEffect(() => {
    const onClick = event => { const tool = event.target instanceof Element ? event.target.closest('[data-raas]') : null; if (tool && !tool.disabled) recordToolUse(tool.dataset.raas); };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);
  useEffect(() => {
    let timer = 0, alive = true;
    const ask = () => { if (!document.hidden) inboxCall().then(d => { if (alive) setInboxUnread(d.unread || 0); }).catch(() => {}); };
    const start = () => { if (timer) return; ask(); timer = setInterval(ask, 120000); };
    if (window.__hashcodSignedIn) start();
    window.addEventListener('hashcod:signed-in', start);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('hashcod:signed-in', start); };
  }, []);
  const [sealUnseen, setSealUnseen] = useState(0);
  useEffect(() => {
    let asked = false;
    const ask = () => {
      if (asked) return; asked = true;
      fetch('/api/constancia/mine/requests/unseen', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : null)).then(d => { if (d?.ok) setSealUnseen(d.unseen || 0); }).catch(() => {});
    };
    const sync = e => setSealUnseen(Math.max(0, Number(e.detail) || 0));
    if (window.__hashcodSignedIn) ask();
    window.addEventListener('hashcod:signed-in', ask);
    window.addEventListener('hashcod:seal-unseen', sync);
    return () => { window.removeEventListener('hashcod:signed-in', ask); window.removeEventListener('hashcod:seal-unseen', sync); };
  }, []);
  // https://<dominio>/#constancias (linked from the public /constancias page) opens «Mis constancias» directly
  useEffect(() => {
    if (window.location.hash !== '#constancias') return;
    setSealOpen(true);
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [diagramsOpen, setDiagramsOpen] = useState(false);
  const [anatomyOpen, setAnatomyOpen] = useState(false);
  const [openDesignOpen, setOpenDesignOpen] = useState(false);
  const [opencodeOpen, setOpencodeOpen] = useState(false);
  const [twindeskOpen, setTwindeskOpen] = useState(false);
  const [appInstallerOpen, setAppInstallerOpen] = useState(false);
  const [designSystemOpen, setDesignSystemOpen] = useState(false);
  const [openFilmOpen, setOpenFilmOpen] = useState(false);
  const [nodesOpen, setNodesOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(null); // null = closed, else { code, markdownOnly?, file? }
  const sendOpenRef=useRef(null);
  sendOpenRef.current=sendOpen;
  const [backendOpen, setBackendOpen] = useState(false);
  const [drawdbOpen, setDrawdbOpen] = useState(false);
  const [packOpen, setPackOpen] = useState(false);
  const [piOpen, setPiOpen] = useState(false);
  const [bashOpen, setBashOpen] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [ocrOpen, setOcrOpen] = useState(false);
  const [wcOpen, setWcOpen] = useState(false);
  const [cloudServicesOpen, setCloudServicesOpen] = useState(false);
  const [hinFactoryOpen, setHinFactoryOpen] = useState(false);
  const [analysisLibraryOpen, setAnalysisLibraryOpen] = useState(false);
  const [markdownOpen, setMarkdownOpen] = useState(false);
  const [pdfcraftOpen, setPdfcraftOpen] = useState(false);
  const [craftPagerOpen, setCraftPagerOpen] = useState(false);
  const inputRef = useRef(null);
  const latestUpload = useRef(null);
  const uploadInFlight = useRef(false);
  const reduce = useReducedMotion() ?? false;

  // The Toolbook slot 1-1 asks to open the Cuaderno de IA, which works on the files listed here.
  useEffect(() => {
    const openNotebook = () => openToolRef.current("notebook");
    const openDiagrams = () => openToolRef.current("diagrams");
    const openAnatomy = () => openToolRef.current("anatomy");
    const openDesign = () => openToolRef.current("openDesign");
    const openBackend = () => openToolRef.current("backend");
    const openDrawdb = () => openToolRef.current("drawdb");
    const openPack = () => openToolRef.current("pack");
    const openPi = () => openToolRef.current("pi");
    const openBash = () => openToolRef.current("bash");
    const openBuilder = () => openToolRef.current("builder");
    const openOcr = () => openToolRef.current("ocr");
    const openWc = () => openToolRef.current("wc");
    const openOpencode = () => openToolRef.current("opencode");
    const openFactory = () => openToolRef.current("hin");
    const openMarkdown = () => openToolRef.current("markdown");
    window.addEventListener("hashcod:factory-open", openFactory);
    window.addEventListener("hashcod:markdown-open", openMarkdown);
    const openTwindesk = () => openToolRef.current("twindesk");
    const openAppInstaller = () => openToolRef.current("appInstaller");
    const openDesignSystem = () => openToolRef.current("designSystem");
    const openOpenFilm = () => openToolRef.current("openFilm");
    window.addEventListener("hashcod:notebook-open", openNotebook);
    window.addEventListener("hashcod:diagrams-open", openDiagrams);
    window.addEventListener("hashcod:anatomy-open", openAnatomy);
    window.addEventListener("hashcod:open-design-open", openDesign);
    window.addEventListener("hashcod:backend-open", openBackend);
    window.addEventListener("hashcod:drawdb-open", openDrawdb);
    window.addEventListener("hashcod:pack-open", openPack);
    window.addEventListener("hashcod:pi-open", openPi);
    window.addEventListener("hashcod:bash-open", openBash);
    window.addEventListener("hashcod:builder-open", openBuilder);
    window.addEventListener("hashcod:ocr-open", openOcr);
    window.addEventListener("hashcod:wordcraft-open", openWc);
    window.addEventListener("hashcod:opencode-open", openOpencode);
    window.addEventListener("hashcod:twindesk-open", openTwindesk);
    window.addEventListener("hashcod:app-installer-open", openAppInstaller);
    window.addEventListener("hashcod:design-system-open", openDesignSystem);
    window.addEventListener("hashcod:openfilm-open", openOpenFilm);
    return () => { window.removeEventListener("hashcod:factory-open", openFactory); window.removeEventListener("hashcod:markdown-open", openMarkdown); window.removeEventListener("hashcod:openfilm-open", openOpenFilm); window.removeEventListener("hashcod:design-system-open", openDesignSystem); window.removeEventListener("hashcod:app-installer-open", openAppInstaller); window.removeEventListener("hashcod:twindesk-open", openTwindesk); window.removeEventListener("hashcod:open-design-open", openDesign); window.removeEventListener("hashcod:opencode-open", openOpencode); window.removeEventListener("hashcod:wordcraft-open", openWc); window.removeEventListener("hashcod:ocr-open", openOcr); window.removeEventListener("hashcod:builder-open", openBuilder); window.removeEventListener("hashcod:bash-open", openBash); window.removeEventListener("hashcod:pi-open", openPi); window.removeEventListener("hashcod:pack-open", openPack); window.removeEventListener("hashcod:drawdb-open", openDrawdb); window.removeEventListener("hashcod:notebook-open", openNotebook); window.removeEventListener("hashcod:diagrams-open", openDiagrams); window.removeEventListener("hashcod:anatomy-open", openAnatomy); window.removeEventListener("hashcod:backend-open", openBackend); };
  }, []);

  // Hashcod Send (Toolbook slot 5-2): opened from the Toolbook, or from a shared link /#hashcod-send=CODE
  // (the sender's QR), which opens straight into Recibir with that code filled in.
  useEffect(() => {
    const openSend = event => {
      const detail=event.detail;
      if(detail?.markdownOnly===true){
        if(!(detail.file instanceof File)||! /\.(md|markdown)$/i.test(detail.file.name)){detail.reason='Selecciona un documento Markdown válido.';return;}
        if(sendOpenRef.current){detail.reason='Cierra primero la ventana de envío abierta.';return;}
        const next={code:'',markdownOnly:true,file:detail.file};
        openToolRef.current("send");
        sendOpenRef.current=next;setSendOpen(next);detail.accepted=true;
        recordToolUse('5-2');
        return;
      }
      if(sendOpenRef.current)return;
      const next={code:typeof detail?.code==='string'?detail.code:''};
      openToolRef.current("send");
      sendOpenRef.current=next;setSendOpen(next);
    };
    const fromHash = () => {
      const match = new RegExp(`^#${SEND_LINK_PARAM}=([A-Za-z0-9-]{6,7})$`).exec(window.location.hash);
      if (!match) return;
      openToolRef.current("send");
      setSendOpen({ code: match[1] });
      history.replaceState(null, "", window.location.pathname + window.location.search);
    };
    window.addEventListener("hashcod:send-open", openSend);
    const openNodes = () => openToolRef.current("nodes");
    window.addEventListener("hashcod:nodes-open", openNodes);
    window.addEventListener("hashchange", fromHash);
    fromHash();
    return () => { window.removeEventListener("hashcod:send-open", openSend); window.removeEventListener("hashcod:nodes-open", openNodes); window.removeEventListener("hashchange", fromHash); };
  }, []);

  const refresh = async () => {
    const sequence = ++refreshSequence.current;
    setLoadingFiles(true);
    let localRows = null;
    let cloudRows = null;
    try {
      localRows = await fileVaultListLocal();
    } catch {
      localRows = null;
    }
    if (sequence === refreshSequence.current && localRows) setFiles(current => fileVaultMerge(localRows, current.filter(file => file.cloud)));
    if (hashcodPeriodReady() && !cloudDenied.current) {
      try {
        cloudRows = await fileVaultCloudList();
      } catch (error) {
        cloudRows = null;
        if (error && error.status === 403) cloudDenied.current = true;
      }
    }
    if (sequence === refreshSequence.current) {
      setFiles(current => fileVaultMerge(localRows ?? current.filter(file => file.local), cloudRows ?? current.filter(file => file.cloud)));
      setLoadingFiles(false);
    }
  };

  useEffect(() => {
    void refresh();
    const onSaved = (event) => {
      cloudDenied.current = false;
      setNotice(event.detail?.file?.cloud === false
        ? "Saved with code protection on this device. Cloud sync is unavailable."
        : "File stored in cloud.");
      void refresh();
    };
    window.addEventListener("hashcod:file-vault-saved", onSaved);
    window.addEventListener("focus", refresh);
    window.addEventListener("hashcod:cloud-state-restored", refresh);
    const onPeriod = () => { cloudDenied.current = false; void refresh(); };
    window.addEventListener("hashcod:platform-period-granted", onPeriod);
    const onTransfer = (event) => {
      const { id, pending } = event.detail || {};
      if (!id) return;
      setActiveTransfers(current => pending ? [...new Set([...current, id])] : current.filter(active => active !== id));
    };
    window.addEventListener("hashcod:file-vault-transfer", onTransfer);
    const poll = FILE_VAULT_SHARED ? window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refresh();
    }, 15000) : null;
    try {
      navigator.storage?.persist?.().catch(() => false);
    } catch {
      // Storage persistence is optional.
    }
    return () => {
      if (poll !== null) window.clearInterval(poll);
      ++refreshSequence.current;
      window.removeEventListener("hashcod:file-vault-saved", onSaved);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("hashcod:cloud-state-restored", refresh);
      window.removeEventListener("hashcod:platform-period-granted", onPeriod);
      window.removeEventListener("hashcod:file-vault-transfer", onTransfer);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape" && !uploading) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, uploading]);

  const saveFiles = async (incoming, tokenize = false) => {
    const queue = Array.from(incoming || []).filter(file => file && typeof file.name === "string");
    if (!queue.length || uploading || uploadInFlight.current) return false;
    const api = window.HashcodFileVaultTotp;
    const transfer = window.HashcodFileVaultFastUpload;
    if (typeof api?.requestSetup !== "function" || typeof transfer?.upload !== "function") {
      setNotice("File-code storage is not ready. Reload the page and try again.");
      return false;
    }
    let stored = 0;
    uploadInFlight.current = true;
    setUploading(true);
    setNotice("");
    try {
      for (const file of queue) {
        const setup = await api.requestSetup(file.name);
        if (!setup) continue;
        setActiveName(file.name);
        setProgress(0);
        const id=fileVaultNewId();
        const result = await transfer.upload(file, id, setup.code,
          (loaded, total) => setProgress(total > 0 ? 100 * loaded / total : 0), undefined, setup.priceUsdCents);
        setNotice(result.file?.cloud === false
          ? "Saved with code protection on this device. Cloud sync is unavailable."
          : "File stored in cloud.");
        stored += 1;
        await refresh();
        if(tokenize){
          if(result?.ok===true && result.file?.cloud===true && result.file.id===id){
            setEditorTokenization({file:result.file,code:setup.code});
          }else{setNotice('No se envió la solicitud: el archivo necesita quedar guardado en la nube.');}
        }
      }
    } catch (error) {
      setNotice(error.message || "Could not save this file. Check device storage and try again.");
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
      setActiveName("");
      setProgress(0);
      if (inputRef.current) inputRef.current.value = "";
    }
    return stored > 0;
  };
  latestUpload.current = { saveFiles, uploading, tokenizationOpen:tokenizationOpen||Boolean(editorTokenization) };

  // Other tools hand a ready file to Files (e.g. the location capture): the normal upload flow runs — platform code,
  // uploader contact, cloud upload. The sender learns synchronously whether Files took it.
  useEffect(() => {
    const onUpload = (event) => {
      const detail = event.detail || {};
      const current = latestUpload.current;
      if (!(detail.file instanceof File) || !current) return;
      if (current.uploading || uploadInFlight.current) { detail.reason = "Files está subiendo otro archivo. Espera a que termine y vuelve a intentarlo."; return; }
      if (typeof window.HashcodFileVaultTotp?.requestSetup !== "function" || typeof window.HashcodFileVaultFastUpload?.upload !== "function") { detail.reason = "Files aún no está listo. Recarga la plataforma y vuelve a intentarlo."; return; }
      if(detail.tokenize===true&&current.tokenizationOpen){detail.reason='Cierra la solicitud de tokenización que ya está abierta.';return;}
      detail.accepted = true;
      document.getElementById("d5FileVault")?.scrollIntoView({ behavior: "smooth", block: "center" });
      void current.saveFiles([detail.file],detail.tokenize===true).finally(()=>{if(typeof detail.done==='function')detail.done();});
    };
    window.addEventListener("hashcod:files-upload", onUpload);
    return () => window.removeEventListener("hashcod:files-upload", onUpload);
  }, []);

  const previewFile = async (file) => {
    if (previewBusy) return;
    setPreviewBusy(true);
    try {
      const api = window.HashcodFileVaultTotp;
      if (!api?.preview) { setNotice("File-code verification is not ready. Reload the page and try again."); return; }
      const blob = await api.preview(file);
      if (blob) setPreview({ file, blob });
    } catch { setNotice("Could not open this file. Try again."); }
    finally { setPreviewBusy(false); }
  };

  const downloadFile = async (file) => {
    setNotice("");
    try {
      const api = window.HashcodFileVaultTotp;
      if (!api || typeof api.download !== "function") {
        setNotice("File-code verification is not ready. Reload the page and try again.");
        return;
      }
      await api.download(file);
    } catch (error) {
      setNotice(error?.message || "Could not verify the file download.");
    }
  };

  const deleteFile = async (file) => {
    setNotice("");
    try {
      const api = window.HashcodFileVaultTotp;
      if (!api || typeof api.delete !== "function") {
        setNotice("File-code verification is not ready. Reload the page and try again.");
        return;
      }
      if ((await api.delete(file)) !== true) return;
      if (file.local) await fileVaultDeleteLocal(file.id);
      ++refreshSequence.current;
      setLoadingFiles(false);
      setFiles((current) => current.filter((item) => item.id !== file.id));
      setPreview(current => current?.file.id === file.id ? null : current);
    } catch (error) {
      setNotice(error?.message || "Could not delete the file.");
    }
  };

  const modal = open
    ? createPortal(
        <div
          id="d5FileVaultBackdrop"
          className="hfv-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target && !uploading) setOpen(false);
          }}
        >
          <motion.section
            id="d5FileVault"
            className="hfv-shell"
            role="dialog"
            aria-modal="true"
            aria-label="File storage"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
            transition={
              reduce
                ? { duration: 0.1 }
                : { duration: 0.2, ease: [0.16, 1, 0.3, 1] }
            }
          >
            <header className="hfv-header">
              <div>
                <span className="hfv-eyebrow">Storage</span>
                <h2>File vault</h2>
                <p>Store any file type. Files remain available after reload.</p>
                <div id="d5FileVaultMeterSlot" />
              </div>
              <button
                id="d5FileVaultClose"
                className="hfv-close"
                type="button"
                aria-label="Close storage"
                disabled={uploading}
                onClick={() => setOpen(false)}
              >
                <FileVaultCloseIcon />
              </button>
            </header>

            <div
              id="d5FileVaultDropzone"
              className="hfv-dropzone"
              data-over={dragging ? "true" : undefined}
              data-busy={uploading ? "true" : undefined}
              role="button"
              tabIndex={0}
              aria-label="Choose files or drop files here"
              onClick={() => {
                if (!uploading) inputRef.current?.click();
              }}
              onKeyDown={(event) => {
                if (
                  !uploading &&
                  (event.key === "Enter" || event.key === " ")
                ) {
                  event.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragEnter={(event) => {
                event.preventDefault();
                if (!uploading) setDragging(true);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (!uploading) {
                  event.dataTransfer.dropEffect = "copy";
                  setDragging(true);
                }
              }}
              onDragLeave={(event) => {
                if (event.currentTarget.contains(event.relatedTarget)) return;
                setDragging(false);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                if (!uploading) void saveFiles(event.dataTransfer.files);
              }}
            >
              <input
                id="d5FileVaultInput"
                ref={inputRef}
                className="hfv-input"
                type="file"
                multiple
                onChange={(event) => void saveFiles(event.target.files)}
              />

              <motion.span
                className="hfv-upload-icon"
                animate={
                  dragging && !reduce
                    ? { y: -5, scale: 1.08 }
                    : { y: 0, scale: 1 }
                }
                transition={{ type: "spring", stiffness: 420, damping: 26 }}
              >
                <FileVaultUploadIcon />
              </motion.span>

              {uploading ? (
                <div className="hfv-uploading">
                  <strong>{activeName || "Saving file"}</strong>
                  <span>{Math.round(progress)}%</span>
                  <span className="hfv-progress-track">
                    <span
                      className="hfv-progress-bar"
                      style={{ transform: "scaleX(" + progress / 100 + ")" }}
                    />
                  </span>
                </div>
              ) : (
                <div className="hfv-drop-copy">
                  <strong>{dragging ? "Drop to store" : "Drop files here"}</strong>
                  <span>or click to choose · any file type</span>
                </div>
              )}
            </div>

            <div className="hfv-list-head">
              <span>{files.length} stored</span>
              <button type="button" onClick={() => void refresh()}>
                Refresh
              </button>
            </div>

            <div id="d5FileVaultList" className="hfv-list">
              {files.length === 0 ? (
                <div className="hfv-empty">
                  <span>No files yet.</span>
                  <small>Drop one above to add it to the vault.</small>
                </div>
              ) : (
                files.map((file) => (
                  <article className="hfv-file-row" key={file.id} data-hfv-file-id={file.id} data-hfv-access-protection={file.accessProtection} data-hfv-cloud={String(Boolean(file.cloud))}>
                    <FileVaultPageIcon file={file} size={38} />
                    <div className="hfv-file-copy">
                      <strong title={file.name}>{file.name}</strong>
                      <span>
                        {fileVaultFormatSize(file.size)}
                        {" · "}
                        {file.cloud ? "Cloud" : "Device"}
                        {file.cloud && file.local ? " + device" : ""}
                      </span>
                    </div>
                    <div className="hfv-file-actions">
                      <button
                        type="button"
                        aria-label={"Download " + file.name}
                        title="Download"
                        onClick={() => void downloadFile(file)}
                      >
                        <FileVaultDownloadIcon />
                      </button>
                      <button
                        type="button"
                        aria-label={"Delete " + file.name}
                        title="Delete"
                        data-hfv-delete-api="verified"
                        onClick={() => void deleteFile(file)}
                      >
                        <FileVaultTrashIcon />
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>

            <div className="hfv-footer" aria-live="polite">
              <span>{notice}</span>
              <small>
                Files require the uploader's code. Device files stay in this
                browser; cloud files are available across devices.
              </small>
            </div>
          </motion.section>
        </div>,
        document.body,
      )
    : null;

  function openTool(which) {
    setOpen(which === "files");
    setPdfToolOpen(which === "pdf");
    setHinFactoryOpen(which === "hin");
    setAnalysisLibraryOpen(which === "analysis");
    setInboxOpen(which === "inbox");
    setJupyterOpen(which === "jupyter");
    setManualOpen(which === "manual");
    setFormsOpen(which === "forms");
    setSealOpen(which === "seal");
    setCloudroomOpen(which === "cloudroom");
    setUbuntuOpen(which === "ubuntu");
    setMailflareOpen(which === "mailflare");
    setSherlockOpen(which === "sherlock");
    setCloudServicesOpen(which === "cloudServices");
    setNotebookOpen(which === "notebook");
    setDiagramsOpen(which === "diagrams");
    setAnatomyOpen(which === "anatomy");
    setOpenDesignOpen(which === "openDesign");
    setOpencodeOpen(which === "opencode");
    setTwindeskOpen(which === "twindesk");
    setAppInstallerOpen(which === "appInstaller");
    setDesignSystemOpen(which === "designSystem");
    setOpenFilmOpen(which === "openFilm");
    setNodesOpen(which === "nodes");
    setBackendOpen(which === "backend");
    setDrawdbOpen(which === "drawdb");
    setPackOpen(which === "pack");
    setPiOpen(which === "pi");
    setBashOpen(which === "bash");
    setBuilderOpen(which === "builder");
    setOcrOpen(which === "ocr");
    setWcOpen(which === "wc");
    setMarkdownOpen(which === "markdown");
    setPdfcraftOpen(which === "pdfcraft");
    setCraftPagerOpen(which === "craft");
    if (which !== "send") { sendOpenRef.current = null; setSendOpen(null); }
    if (which === "craft") warmWordcraft();
  }
  openToolRef.current = openTool;

  return (
    <>
      {FILE_VAULT_SHARED && <StorageQuota active={open} />}
      <div className="hashcod-empty-state-actions-row hashcod-paged-actions-row">
      {actions}
      <ToolIconPager onOpenPdfcraft={() => openTool("pdfcraft")} pdfcraftOpen={pdfcraftOpen} onOpenCraft={() => openTool("craft")} craftOpen={craftPagerOpen} />
      <div className="hashcod-paged-actions-row__tools">
      <button
        id="d5FileVaultTrigger"
        className="hashcod-file-vault-trigger"
        type="button"
        aria-label="Open file storage"
        aria-haspopup="dialog"
        aria-expanded={open ? "true" : "false"}
        title="File storage"
        onClick={() => { openTool("files"); void refresh(); }}
      >
        <FileVaultStoreIcon />
      </button>
      <button
        id="d5PdfExtractTrigger" data-raas="m-pdf"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        type="button"
        aria-label="Analyze PDF"
        aria-haspopup="dialog"
        aria-expanded={pdfToolOpen ? "true" : "false"}
        title="Analizar PDF"
        onClick={() => openTool("pdf")}
      >
        <PdfExtractIcon />
      </button>
      <button
        id="d5HinFactoryTrigger" data-raas="m-hin"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        type="button"
        aria-label="Fábrica de mini redes neuronales"
        aria-haspopup="dialog"
        aria-expanded={hinFactoryOpen ? "true" : "false"}
        title="Fábrica de mini redes neuronales (HIN)"
        onClick={() => openTool("hin")}
      >
        <HinFactoryIcon />
      </button>
      <button
        id="d5AnalysisLibraryTrigger" data-raas="m-analysis"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        type="button"
        aria-label="Biblioteca de análisis"
        aria-haspopup="dialog"
        aria-expanded={analysisLibraryOpen ? "true" : "false"}
        title="Biblioteca de análisis"
        onClick={() => openTool("analysis")}
      >
        <AnalysisIcon />
      </button>
      </div>
      </div>
      <div className="hashcod-empty-state-actions-row hashcod-forms-row">
      <a
        id="d5ApkStartTrigger" data-raas="m-apk"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        style={{ boxSizing: "border-box" }}
        href="/instalador-apk"
        target="_blank"
        rel="noopener"
        aria-label="Abrir el instalador de ApkStart en una pestaña nueva"
        title="ApkStart · Instalador de aplicaciones"
      >
        <img src="/assets/apkstart/icon.png" width="24" height="24" alt="" />
      </a>
      <button
        id="d5InboxTrigger"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-inbox-trigger"
        type="button"
        aria-label={inboxUnread ? `Buzón · ${inboxUnread} sin leer` : "Buzón"}
        aria-haspopup="dialog"
        aria-expanded={inboxOpen ? "true" : "false"}
        title={inboxUnread ? `Buzón · ${inboxUnread} sin leer` : "Buzón: lo que te envían desde OpencriptG"}
        onClick={() => openTool("inbox")}
      >
        <InboxIcon />
        {inboxUnread > 0 && <span className="hashcod-seal-dot" aria-hidden="true" />}
      </button>
      {addons.includes("jupyter") && <button
        id="d5JupyterTrigger"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-jupyter-trigger"
        type="button"
        aria-label="Jupyter MFA: cuadernos de Python"
        aria-haspopup="dialog"
        aria-expanded={jupyterOpen ? "true" : "false"}
        title="Jupyter MFA: cuadernos de Python en tu navegador · RaaS, precio por entrada (se cobra en el servidor al entrar)"
        onClick={() => openTool("jupyter")}
      >
        <JupyterIcon size={24} />
      </button>}
      <button
        id="d5ManualTrigger"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        type="button"
        aria-label="Manual de la plataforma"
        aria-haspopup="dialog"
        aria-expanded={manualOpen ? "true" : "false"}
        title="Manual y tour de la plataforma"
        onClick={() => openTool("manual")}
      >
        <ManualIcon />
      </button>
      <button
        id="d5FormsTrigger" data-raas="m-forms"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        type="button"
        aria-label="Formularios PSOT"
        aria-haspopup="dialog"
        aria-expanded={formsOpen ? "true" : "false"}
        title="Formularios PSOT"
        onClick={() => openTool("forms")}
      >
        <FormsIcon />
      </button>
      <button
        id="d5SealTrigger" data-raas="m-seal"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger"
        type="button"
        aria-label={sealUnseen ? `Constancias de activos · ${sealUnseen === 1 ? '1 novedad' : `${sealUnseen} novedades`}` : "Constancias de activos"}
        aria-haspopup="dialog"
        aria-expanded={sealOpen ? "true" : "false"}
        title={sealUnseen ? `Constancias de activos · ${sealUnseen === 1 ? '1 novedad' : `${sealUnseen} novedades`} en tus solicitudes` : "Constancias de activos"}
        onClick={() => openTool("seal")}
        data-unseen={sealUnseen || undefined}
      >
        <SealIcon />
        {sealUnseen > 0 && <span className="hashcod-seal-dot" aria-hidden="true" />}
      </button>
      <button
        id="d5CloudroomTrigger" data-raas="m-cloudroom"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-cloudroom-trigger"
        type="button"
        aria-label="Cloudroom: sala de agentes"
        aria-haspopup="dialog"
        aria-expanded={cloudroomOpen ? "true" : "false"}
        title="Cloudroom: varios agentes de IA en la misma sala"
        onClick={() => openTool("cloudroom")}
      >
        <CloudroomIcon />
      </button>
      <button
        id="d5UbuntuTrigger" data-raas="m-ubuntu"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-ubuntu-trigger"
        type="button"
        aria-label="Ubuntu Server en tu equipo"
        aria-haspopup="dialog"
        aria-expanded={ubuntuOpen ? "true" : "false"}
        title="Ubuntu Server 24.04 LTS real en tu equipo (Multipass)"
        onClick={() => openTool("ubuntu")}
      >
        <UbuntuIcon />
      </button>
      <button
        id="d5MailflareTrigger" data-raas="m-mail"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-mailflare-trigger"
        type="button"
        aria-label="Correo (Mailflare)"
        aria-haspopup="dialog"
        aria-expanded={mailflareOpen ? "true" : "false"}
        title="Correo @hashcodcodespace.dev (Mailflare)"
        onClick={() => openTool("mailflare")}
      >
        <MailflareIcon />
      </button>
      <button
        id="d5SherlockTrigger" data-raas="m-sherlock"
        className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger hashcod-sherlock-trigger"
        type="button"
        aria-label="Sherlock: buscar un nombre de usuario en redes sociales"
        aria-haspopup="dialog"
        aria-expanded={sherlockOpen ? "true" : "false"}
        title="Sherlock: ¿en qué redes existe este nombre de usuario?"
        onClick={() => openTool("sherlock")}
      >
        <SherlockIcon />
      </button>
      <button id="d5CloudServicesTrigger" data-raas="m-cloud-services" className="hashcod-file-vault-trigger hashcod-pdf-extract-trigger" type="button" aria-label="Hashcod Cloud Services" aria-haspopup="dialog" aria-expanded={cloudServicesOpen ? "true" : "false"} title="Hashcod Cloud Services: AWS, Azure y Google Cloud" onClick={() => openTool("cloudServices")}><CloudServicesIcon /></button>
      </div>
      <FilesExplorer files={files} loading={loadingFiles} uploading={uploading || activeTransfers.length > 0} busy={previewBusy} onPreview={previewFile} />
      {notice && !open && <p className="hfv-explorer-notice" role="status">{notice}</p>}
      {preview && <FilePreview file={preview.file} blob={preview.blob} onClose={() => setPreview(null)} onDownload={downloadFile} onDelete={deleteFile} />}
      {modal}
      {notebookOpen && <NotebookTool files={files} loading={loadingFiles} onRefresh={refresh} onPublish={file => saveFiles([file])} onClose={() => setNotebookOpen(false)} />}
      {diagramsOpen && <DiagramTool onPublish={file => saveFiles([file])} onClose={() => setDiagramsOpen(false)} />}
      {anatomyOpen && <AnatomyTool onClose={() => setAnatomyOpen(false)} />}
      {openDesignOpen && <OpenDesignTool onClose={() => setOpenDesignOpen(false)} />}
      {opencodeOpen && <OpenCodeTool onClose={() => setOpencodeOpen(false)} />}
      {twindeskOpen && <TwinDeskTool onClose={() => setTwindeskOpen(false)} />}
      {appInstallerOpen && <AppInstallerTool onClose={() => setAppInstallerOpen(false)} />}
      {designSystemOpen && <DesignSystemTool onClose={() => setDesignSystemOpen(false)} />}
      {openFilmOpen && <OpenFilmTool onClose={() => setOpenFilmOpen(false)} />}
      {nodesOpen && <NodesTool onClose={() => setNodesOpen(false)} />}
      {sendOpen && <HashcodSendTool key={(sendOpen.markdownOnly?'markdown:':'files:')+sendOpen.code} initialCode={sendOpen.code} markdownOnly={Boolean(sendOpen.markdownOnly)} initialFile={sendOpen.file} onClose={() => {sendOpenRef.current=null;setSendOpen(null);}} />}
      {piOpen && <PiTool onClose={() => setPiOpen(false)} />}
      {bashOpen && <BashTool onClose={() => setBashOpen(false)} />}
      {builderOpen && <BuilderTool onClose={() => setBuilderOpen(false)} />}
      {ocrOpen && <OcrTool onClose={() => setOcrOpen(false)} />}
      {wcOpen && addons.includes("craft") && <WordcraftTool onClose={() => setWcOpen(false)} />}
      {packOpen && <PackTool files={files} loading={loadingFiles} onRefresh={refresh} onPublish={file => saveFiles([file])} onClose={() => setPackOpen(false)} />}
      {drawdbOpen && <DrawdbTool onPublish={file => saveFiles([file])} onClose={() => setDrawdbOpen(false)} />}
      {backendOpen && <BackendTool onClose={() => setBackendOpen(false)} />}
      {formsOpen && <FormsTool onClose={() => setFormsOpen(false)} />}
      {manualOpen && <ManualTool onClose={() => setManualOpen(false)} />}
      {cloudroomOpen && <CloudroomTool onPublish={file => saveFiles([file])} onClose={() => setCloudroomOpen(false)} />}
      {jupyterOpen && addons.includes("jupyter") && <JupyterTool onClose={() => setJupyterOpen(false)} />}
      {ubuntuOpen && <UbuntuTool onClose={() => setUbuntuOpen(false)} />}
      {mailflareOpen && <MailflareTool onClose={() => setMailflareOpen(false)} />}
      {inboxOpen && <InboxTool onUnread={setInboxUnread} onClose={() => setInboxOpen(false)} />}
      {sherlockOpen && <SherlockTool onPublish={file => saveFiles([file])} onClose={() => setSherlockOpen(false)} />}
      {cloudServicesOpen && <CloudServicesTool onClose={() => setCloudServicesOpen(false)} />}
      {sealOpen && <SealTool onClose={() => setSealOpen(false)} />}
      {pdfToolOpen && <PdfExtractTool onPublish={file => saveFiles([file])} onClose={() => setPdfToolOpen(false)} />}
      {hinFactoryOpen && <HinFactoryTool onClose={() => setHinFactoryOpen(false)} />}
      {analysisLibraryOpen && <AnalysisLibrary onClose={() => setAnalysisLibraryOpen(false)} />}
      {markdownOpen && <MarkdownLibrary onClose={() => setMarkdownOpen(false)} />}
      {/* Paginador: PdfCraft (cualquier período activo) y Hashcod Craft (Pro o asignado). El servidor decide; la ventana explica una negativa. */}
      {/* RaaS: PdfCraft and Hashcod Craft are charged per use at their current price (Negocio › Precios RaaS), only once the server lets the tool open. */}
      {pdfcraftOpen && <PdfcraftTool onOpened={() => recordToolUse('m-pdfcraft')} onClose={() => setPdfcraftOpen(false)} />}
      {craftPagerOpen && <WordcraftTool onOpened={() => recordToolUse('3-2')} onClose={() => setCraftPagerOpen(false)} />}
      {editorTokenization ? <TokenizationTool files={files.some(f=>f.id===editorTokenization.file.id)?files:[editorTokenization.file,...files]} loading={loadingFiles} onRefresh={refresh} initialFile={editorTokenization.file} initialCode={editorTokenization.code} onInitialCodeUsed={()=>setEditorTokenization(current=>current?{...current,code:''}:null)} onClose={()=>{setEditorTokenization(null);onCloseTokenization();}} /> : tokenizationOpen && <TokenizationTool files={files} loading={loadingFiles} onRefresh={refresh} onClose={onCloseTokenization} />}
    </>
  );
}

function CenterWorkspaceEmptyState() {
  // En escritorio el bloque de abajo (terminal de Files, planes, Toolbook…) va en posición absoluta; Files crece con sus archivos y
  // baja en pantallas bajas, así que el bloque se coloca siempre al menos 32 px por debajo del borde real de Files.
  const recommendationRef = useRef(null);
  React.useLayoutEffect(() => {
    const block = recommendationRef.current;
    if (!block || typeof ResizeObserver === 'undefined') return undefined;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        block.style.top = '';
        const files = document.querySelector('.hashcod-files-empty-state'), parent = block.offsetParent;
        if (!files || !parent || getComputedStyle(block).position !== 'absolute') return;
        const origin = parent.getBoundingClientRect().top + parent.clientTop;
        const needed = files.getBoundingClientRect().bottom - origin + 32;
        if (needed > block.getBoundingClientRect().top - origin) block.style.top = `${Math.ceil(needed)}px`;
      });
    };
    place();
    const observer = new ResizeObserver(place);
    const files = document.querySelector('.hashcod-files-empty-state');
    if (files) observer.observe(files);
    observer.observe(document.documentElement);
    window.addEventListener('resize', place);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', place); };
  }, []);
  const { pro, trial, pending: subscriptionPending } = useSubscriptionAccess();
  const tools = pro || trial;
  const addons = useAddons();
  useEffect(() => {
    if (!subscriptionPending && !pro) { setHatchOpen(false); setTokenizationOpen(false); setSkillChatOpen(false); }
  }, [pro, subscriptionPending]);
  const requirePaid = action => { if (pro) action(); else window.dispatchEvent(new CustomEvent('hashcod:pro-required')); };
  const [hatchOpen, setHatchOpen] = useState(false);
  const [tokenizationOpen, setTokenizationOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [skillChatOpen, setSkillChatOpen] = useState(false);
  // drawDB is AGPL software and is not a paid benefit: without Pro (where the Files tools below are not mounted) it opens from here.
  const [freeDrawdbOpen, setFreeDrawdbOpen] = useState(false);
  const [freePiOpen, setFreePiOpen] = useState(false);
  const [freeBashOpen, setFreeBashOpen] = useState(false);
  // Hashcod Cloud: free for everyone to open (see HashcodCloudTool.jsx) — never gated by `tools`.
  const [cloudOpen, setCloudOpen] = useState(false);
  useEffect(() => {
    const open = () => setCloudOpen(true);
    window.addEventListener('hashcod:cloud-open', open);
    return () => window.removeEventListener('hashcod:cloud-open', open);
  }, []);
  const [freeBuilderOpen, setFreeBuilderOpen] = useState(false);
  const [freeOcrOpen, setFreeOcrOpen] = useState(false);
  const [freeWcOpen, setFreeWcOpen] = useState(false);
  const [freeOpencodeOpen, setFreeOpencodeOpen] = useState(false);
  useEffect(() => {
    if (tools) return undefined;
    const open = () => setFreeDrawdbOpen(true);
    const openPi = () => setFreePiOpen(true);
    const openBash = () => setFreeBashOpen(true);
    const openBuilder = () => setFreeBuilderOpen(true);
    const openOcr = () => setFreeOcrOpen(true);
    const openWc = () => setFreeWcOpen(true);
    const openOpencode = () => setFreeOpencodeOpen(true);
    window.addEventListener("hashcod:drawdb-open", open);
    window.addEventListener("hashcod:pi-open", openPi);
    window.addEventListener("hashcod:bash-open", openBash);
    window.addEventListener("hashcod:builder-open", openBuilder);
    window.addEventListener("hashcod:ocr-open", openOcr);
    window.addEventListener("hashcod:wordcraft-open", openWc);
    window.addEventListener("hashcod:opencode-open", openOpencode);
    return () => { window.removeEventListener("hashcod:opencode-open", openOpencode); window.removeEventListener("hashcod:wordcraft-open", openWc); window.removeEventListener("hashcod:ocr-open", openOcr); window.removeEventListener("hashcod:builder-open", openBuilder); window.removeEventListener("hashcod:drawdb-open", open); window.removeEventListener("hashcod:pi-open", openPi); window.removeEventListener("hashcod:bash-open", openBash); };
  }, [tools]);
  useEffect(() => {
    if (tools) return undefined;
    const needPro = () => window.dispatchEvent(new CustomEvent("hashcod:pro-required"));
    window.addEventListener("hashcod:factory-open", needPro);
    window.addEventListener("hashcod:markdown-open", needPro);
    window.addEventListener("hashcod:notebook-open", needPro);
    window.addEventListener("hashcod:diagrams-open", needPro);
    window.addEventListener("hashcod:anatomy-open", needPro);
    window.addEventListener("hashcod:open-design-open", needPro);
    window.addEventListener("hashcod:backend-open", needPro);
    window.addEventListener("hashcod:pack-open", needPro);
    window.addEventListener("hashcod:twindesk-open", needPro);
    window.addEventListener("hashcod:app-installer-open", needPro);
    window.addEventListener("hashcod:design-system-open", needPro);
    window.addEventListener("hashcod:openfilm-open", needPro);
    return () => { window.removeEventListener("hashcod:factory-open", needPro); window.removeEventListener("hashcod:markdown-open", needPro); window.removeEventListener("hashcod:openfilm-open", needPro); window.removeEventListener("hashcod:design-system-open", needPro); window.removeEventListener("hashcod:app-installer-open", needPro); window.removeEventListener("hashcod:twindesk-open", needPro); window.removeEventListener("hashcod:open-design-open", needPro); window.removeEventListener("hashcod:pack-open", needPro); window.removeEventListener("hashcod:notebook-open", needPro); window.removeEventListener("hashcod:diagrams-open", needPro); window.removeEventListener("hashcod:anatomy-open", needPro); window.removeEventListener("hashcod:backend-open", needPro); };
  }, [tools]);

  return (
    <>
      {!tools && freeDrawdbOpen && <DrawdbTool onClose={() => setFreeDrawdbOpen(false)} />}
      {!tools && freePiOpen && <PiTool onClose={() => setFreePiOpen(false)} />}
      {!tools && freeBashOpen && <BashTool onClose={() => setFreeBashOpen(false)} />}
      {!tools && freeBuilderOpen && <BuilderTool onClose={() => setFreeBuilderOpen(false)} />}
      {!tools && freeOcrOpen && <OcrTool onClose={() => setFreeOcrOpen(false)} />}
      {!tools && freeWcOpen && addons.includes("craft") && <WordcraftTool onClose={() => setFreeWcOpen(false)} />}
      {!tools && freeOpencodeOpen && <OpenCodeTool onClose={() => setFreeOpencodeOpen(false)} />}
      <EmptyState
        className="hashcod-files-empty-state"
        label="VC"
        icon={<CcCardTitleIcon />}
        action={
          <div className="hashcod-workspace-files-content">
            {tools ? <FileVault tokenizationOpen={tokenizationOpen} onCloseTokenization={() => setTokenizationOpen(false)} actions={<>
            <button
              id="d5CenterEmptyStateAction"
              className="hashcod-empty-state-action"
              type="button"
              aria-haspopup="dialog"
              aria-expanded={hatchOpen ? "true" : "false"}
              onClick={() => requirePaid(() => setHatchOpen(true))}
            >
              <svg className="hashcod-empty-state-action-icon" viewBox="0 0 134 134" aria-hidden="true" focusable="false">
                <path d="m75.042 46.579.027-13.03c.018-8.886-3.499-17.415-9.776-23.705s-14.798-9.825-23.685-9.825c-2.858 0-5.77 0-8.622 0-18.251 0-33.135 14.626-33.455 32.874-.601 34.24-1.613 91.98-1.613 91.98-.059 3.37 1.918 6.444 5.008 7.788 3.091 1.344 6.688.694 9.112-1.647l46.316-44.718.014 13.63c.019 18.467 14.994 33.426 33.46 33.426h8.264c8.874 0 17.385-3.525 23.66-9.8s9.8-14.786 9.8-23.66c0-34.292 0-91.54 0-91.54 0-3.367-2.027-6.404-5.137-7.696-3.11-1.291-6.692-.584-9.078 1.793zm41.844-18.161v71.474c-.001 4.454-1.77 8.726-4.919 11.875-3.15 3.149-7.421 4.919-11.875 4.919h-8.264c-9.268 0-16.784-7.509-16.794-16.777 0 0-.03-29.766-.03-29.766zm-58.484 5.096-.061 29.627s-43.406 41.909-43.406 41.909 1.26-71.865 1.26-71.865c.16-9.159 7.631-16.499 16.791-16.499h8.622c4.46 0 8.737 1.774 11.888 4.931 3.15 3.157 4.915 7.437 4.906 11.897z" />
              </svg>
              Hashcod Command
            </button>

            <ExpandingButtonGroup
              items={EXPANDING_BUTTON_ITEMS}
              label="Additional Hatch actions"
              defaultExpanded="slot-1"
              onAction={id => requirePaid(() => { if (id === "slot-1") setTokenizationOpen(true); if (id === "slot-4") setLocationOpen(true); if (id === "slot-3") setSkillChatOpen(true); })}
            />

            </>} /> : subscriptionPending ? <div className="hco-free-note" role="status"><p>Comprobando tu suscripción…</p></div> : <div className="hco-free-note"><p>Toolbook, Files, herramientas y PSOT son beneficios de Premium+.</p><button type="button" className="hco-reopen" onClick={() => requirePaid(() => {})}>Activar beneficios Premium+</button></div>}
          </div>
        }
      />

      <div className="hashcod-workspace-recommendation" ref={recommendationRef}>
        <FilesTerminal />   {/* tus archivos desde el cmd (npm), entre Files y «Ver planes de Premium+» */}
        <PlatformPeriod />
        <ToolbookPanel toolsActive={tools} />
        <RequestFlowchart />
        <HabitPlanner />
        <WorkspaceDivider />
      </div>

      <HatchCodeEditor
        open={hatchOpen}
        onClose={() => setHatchOpen(false)}
      />
      {skillChatOpen && <SkillChat onClose={() => setSkillChatOpen(false)} />}
      {locationOpen && <LocationTool onClose={() => setLocationOpen(false)} />}
      <WebMCPStatus />
      <SessionAlert />
      {cloudOpen && <HashcodCloudTool onClose={() => setCloudOpen(false)} />}
    </>
  );
}

function mountCenterEmptyState() {
  const node = document.getElementById("d5CenterEmptyStateMount");
  if (!node || node.dataset.reactMounted === "true") return Boolean(node);

  const root = createRoot(node);
  root.render(<CenterWorkspaceEmptyState />);
  node.dataset.reactMounted = "true";

  window.HashcodCenterEmptyState = Object.freeze({
    mounted: true,
    version: "20261019-webmcp1",
  });

  return true;
}

function mountPolicyConsent() {
  const node = document.getElementById("d5PolicyConsentMount");
  if (!node || node.dataset.reactMounted === "true") return Boolean(node);
  createRoot(node).render(<PolicyConsent />);
  node.dataset.reactMounted = "true";
  return true;
}

// The first page for visitors (Landing.jsx): its own root, above everything, until they choose to create an account or sign in.
function mountLanding() {
  if (document.getElementById("hashcodLandingMount")) return;
  const node = document.createElement("div");
  node.id = "hashcodLandingMount";
  document.body.appendChild(node);
  createRoot(node).render(<LandingRoot />);
}

// Saldo RaaS (RaasDebtGate.jsx, docs/RAAS_DEBT.md): aviso con deuda, sin descargas hasta pagar y la pantalla de cuenta bloqueada.
function mountRaasDebt() {
  if (document.getElementById("hashcodRaasDebtMount")) return;
  const node = document.createElement("div");
  node.id = "hashcodRaasDebtMount";
  document.body.appendChild(node);
  createRoot(node).render(<RaasDebtGate />);
}

function mountEntry() {
  mountLanding();
  mountCenterEmptyState();
  mountPolicyConsent();
  mountRaasDebt();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mountEntry, {
    once: true,
  });
} else {
  mountEntry();
}







