
import init, * as bindings from './wordcraft-web-bc9cdbc0b42827ee.js';
const wasm = await init({ module_or_path: './wordcraft-web-bc9cdbc0b42827ee_bg.wasm' });


window.wasmBindings = bindings;


dispatchEvent(new CustomEvent("TrunkApplicationStarted", {detail: {wasm}}));

