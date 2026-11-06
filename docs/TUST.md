# Tust: selected code stacks

Every Hashcod Command block has the supplied `pilar.svg` toggle. Its pressed state selects/unselects that block's ID. The tray reports the count, opens **Compartir pila**, or clears the selection. Selection is temporary for the open editor; closing/reopening the editor starts empty. Files buttons and single-block Share remain independent.

Tust binds selection to a verified account when the editor opens and verifies that account again immediately before taking/publishing the snapshot. A different account clears selection and requires reopening the editor. Focus/visibility rechecks also clear stale selections; failed network verification never authorizes a publication. Account IDs are not included in the share payload or used instead of server authorization.

The stack dialog lets the user review and change exactly which ready blocks will be public. Opening ordinary Share does not add its block to a stack and does not publish the selected stack; **Compartir pila seleccionada** is a separate, explicit transition. The card preview is decorative; native details below it expose the actual escaped source for review. Missing/unready selected blocks must be shown again or removed rather than silently omitted.

Creating a stack takes a fresh snapshot from the pane registry and posts the existing `/api/hatch-share` endpoint with `{action:'create',slug,label:'Tust',files:[{id,filename,label,lang,code}]}`. Only selected current code is included, never original templates or unselected source. Empty code is allowed. Limits are 58 unique blocks and 80,000 aggregate UTF-8 bytes; invalid/oversize stacks are rejected before a request. Server validation and Pro/access checks remain authoritative.

While creating, selection/name/close controls are locked and the explicit snapshot is frozen. The resulting preview stays on that snapshot if the editor's code later changes. Changing selection/name invalidates the created-link status. Escape closes only the Share dialog; keyboard focus remains inside it and returns to the opener on close. Card motion respects reduced motion. The canonical React source is used in hosted and loopback desktop builds; no separate desktop implementation or new runtime dependency is added.

## Design references

- Existing Animate UI Checkbox Radix implementation already vendored in this repository: https://animate-ui.com/docs/primitives
- Motion's existing `motion/react` spring and `AnimatePresence` APIs drive the original overlapping-card preview.
- Watermelon animated cards: https://ui.watermelon.sh/animated-components
- Spectrum card/interface reference: https://ui.spectrumhq.in/docs

Watermelon and Spectrum are visual references; their source was not copied. The toggle geometry comes from the owner-supplied `pilar.svg` attachment.
