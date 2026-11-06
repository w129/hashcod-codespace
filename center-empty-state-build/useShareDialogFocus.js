import { useEffect, useRef } from 'react';

export default function useShareDialogFocus(rootRef, onClose, busyRef) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const controls = () => [...(rootRef.current?.querySelectorAll('button, input, select, textarea, summary, [tabindex]') || [])]
      .filter(node => !node.matches(':disabled') && node.tabIndex >= 0 && !node.closest('[inert]') && node.getClientRects().length);
    (controls().find(node => node.tagName === 'INPUT') || controls()[0])?.focus();
    function key(event) {
      if (event.key === 'Escape') {
        // Capture before Hatch's window handler, so Escape never closes both windows.
        event.preventDefault(); event.stopImmediatePropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = controls(), first = nodes[0], last = nodes[nodes.length - 1];
      if (!first) { event.preventDefault(); return; }
      if (!rootRef.current?.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); if (previous?.isConnected) previous.focus?.({ preventScroll: true }); };
  }, []);
}
