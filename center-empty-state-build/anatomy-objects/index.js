// Registry of the 20 original Anatomy objects (press/slide mechanisms built from real isometric geometry via
// anatomy-kit/iso-kit.mjs). Statically imported (not lazy) so esbuild's IIFE bundle includes them directly —
// each module is small (one base + one moving part + an accessory at most).
import * as stapler from './stapler.js';
import * as holePuncher from './hole-puncher.js';
import * as doorbell from './doorbell.js';
import * as elevatorButton from './elevator-button.js';
import * as cameraShutter from './camera-shutter.js';
import * as soapDispenser from './soap-dispenser.js';
import * as remoteButton from './remote-button.js';
import * as keyboardKey from './keyboard-key.js';
import * as toasterLever from './toaster-lever.js';
import * as coffeeButton from './coffee-button.js';
import * as pushPinDispenser from './push-pin-dispenser.js';
import * as deskLampDimmer from './desk-lamp-dimmer.js';
import * as flashlightSwitch from './flashlight-switch.js';
import * as measuringTape from './measuring-tape.js';
import * as volumeFader from './volume-fader.js';
import * as drawerCabinet from './drawer-cabinet.js';
import * as slidingDoor from './sliding-door.js';
import * as windowBlinds from './window-blinds.js';
import * as paperTrimmer from './paper-trimmer.js';
import * as zipperPull from './zipper-pull.js';

export const OBJECTS = [
  stapler, holePuncher, doorbell, elevatorButton, cameraShutter, soapDispenser, remoteButton, keyboardKey,
  toasterLever, coffeeButton, pushPinDispenser, deskLampDimmer, flashlightSwitch, measuringTape, volumeFader,
  drawerCabinet, slidingDoor, windowBlinds, paperTrimmer, zipperPull,
].map(mod => ({ ...mod.META, build: mod.build }));
