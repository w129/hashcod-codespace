// Paquete local de React 19 para OpencriptG Desktop (sin conexión): expone window.React y window.ReactDOM.
import * as React from "react";
import * as ReactDOM from "react-dom";
import { createRoot } from "react-dom/client";
window.React = React;
window.ReactDOM = Object.assign({}, ReactDOM, { createRoot });
