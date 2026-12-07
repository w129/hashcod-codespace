/* Reusable TOPT Access Gate component (Review Scientific Article)
   Designed for isolated Storybook stories and strict-CSP browser mounting. */
(function (root) {
  'use strict';

  var DEFAULT_LENGTH = 7;
  var DEFAULT_ENDPOINT = '/review-scientific-article/api/topt';

  function createToptGate(options) {
    var opts = options || {};
    var length = Number(opts.length) > 0 ? Number(opts.length) : DEFAULT_LENGTH;
    var headingText = opts.heading || 'Enter the code TOPT to continue';
    var buttonText = opts.buttonLabel || 'Enter';
    var endpoint = opts.endpoint || DEFAULT_ENDPOINT;
    var verifyFn = typeof opts.onVerify === 'function' ? opts.onVerify : null;
    var initialCode = String(opts.initialCode || '').replace(/\D/g, '').slice(0, length);
    var initialState = opts.initialState || 'idle'; // idle | verifying | error | verified
    var initialMessage = opts.initialMessage || '';

    var section = document.createElement('section');
    section.className = 'topt-gate';
    section.setAttribute('aria-labelledby', 'rsaToptTitle');

    var title = document.createElement('h1');
    title.id = 'rsaToptTitle';
    title.className = 'topt-gate__title';
    title.textContent = headingText;
    section.appendChild(title);

    var form = document.createElement('form');
    form.className = 'topt-gate__form';
    form.setAttribute('novalidate', '');
    form.setAttribute('autocomplete', 'off');

    var slotsWrap = document.createElement('div');
    slotsWrap.className = 'topt-gate__slots';
    slotsWrap.setAttribute('role', 'group');
    slotsWrap.setAttribute('aria-label', 'TOPT code (' + length + ' digits)');

    var slots = [];
    for (var i = 0; i < length; i++) {
      var input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.pattern = '[0-9]*';
      input.maxLength = 1;
      input.className = 'topt-gate__slot';
      input.setAttribute('aria-label', 'Digit ' + (i + 1) + ' of ' + length);
      input.setAttribute('autocomplete', i === 0 ? 'one-time-code' : 'off');
      input.setAttribute('spellcheck', 'false');
      input.dataset.index = String(i);
      if (initialCode[i]) {
        input.value = initialCode[i];
        input.classList.add('is-filled');
      }
      slots.push(input);
      slotsWrap.appendChild(input);
    }

    var submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className = 'topt-gate__submit';
    submitBtn.textContent = buttonText;

    var status = document.createElement('p');
    status.className = 'topt-gate__status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    var redirectUrl = opts.redirectUrl || '/review-scientific-article/dashboard';
    var redirectOnVerify = Boolean(opts.redirectOnVerify);

    var verifiedBox = document.createElement('div');
    verifiedBox.className = 'topt-gate__verified';
    verifiedBox.hidden = true;
    var verifiedText = document.createElement('p');
    verifiedText.textContent = 'TOPT verified. Opening the Scientific Audit Dashboard…';
    var continueLink = document.createElement('a');
    continueLink.className = 'topt-gate__submit';
    continueLink.href = redirectUrl;
    continueLink.textContent = 'Open Dashboard';
    continueLink.style.textDecoration = 'none';
    verifiedBox.appendChild(verifiedText);
    verifiedBox.appendChild(continueLink);

    form.appendChild(slotsWrap);
    form.appendChild(submitBtn);
    form.appendChild(status);
    section.appendChild(form);
    section.appendChild(verifiedBox);

    var busy = false;

    function currentCode() {
      return slots.map(function (s) { return s.value; }).join('');
    }

    function setMessage(text, kind) {
      status.textContent = text || '';
      status.classList.remove('is-error', 'is-success');
      section.classList.remove('is-error');
      if (kind === 'error') {
        status.classList.add('is-error');
        status.setAttribute('role', 'alert');
        section.classList.add('is-error');
      } else {
        status.setAttribute('role', 'status');
        if (kind === 'success') status.classList.add('is-success');
      }
    }

    function setBusy(nextBusy) {
      busy = nextBusy;
      submitBtn.disabled = nextBusy;
      submitBtn.textContent = nextBusy ? 'Verifying…' : buttonText;
      slots.forEach(function (s) { s.disabled = nextBusy; });
    }

    function showVerified(message) {
      form.hidden = true;
      verifiedBox.hidden = false;
      if (message) verifiedText.textContent = message;
      section.classList.add('is-verified');
      section.dataset.state = 'verified';
    }

    function fillFrom(startIndex, rawText) {
      var digits = String(rawText || '').replace(/\D/g, '');
      if (!digits) return;
      var cursor = startIndex;
      for (var d = 0; d < digits.length && cursor < length; d++, cursor++) {
        slots[cursor].value = digits[d];
        slots[cursor].classList.add('is-filled');
      }
      var nextFocus = Math.min(cursor, length - 1);
      slots[nextFocus].focus();
      slots[nextFocus].select();
    }

    slots.forEach(function (slot, idx) {
      slot.addEventListener('input', function () {
        setMessage('', 'neutral');
        var digits = slot.value.replace(/\D/g, '');
        if (!digits) {
          slot.value = '';
          slot.classList.remove('is-filled');
          return;
        }
        if (digits.length > 1) {
          fillFrom(idx, digits);
          return;
        }
        slot.value = digits[0];
        slot.classList.add('is-filled');
        if (idx < length - 1) {
          slots[idx + 1].focus();
          slots[idx + 1].select();
        }
      });

      slot.addEventListener('keydown', function (event) {
        if (event.key === 'Backspace') {
          if (slot.value === '' && idx > 0) {
            event.preventDefault();
            slots[idx - 1].value = '';
            slots[idx - 1].classList.remove('is-filled');
            slots[idx - 1].focus();
          } else {
            slot.classList.remove('is-filled');
          }
          setMessage('', 'neutral');
        } else if (event.key === 'ArrowLeft' && idx > 0) {
          event.preventDefault();
          slots[idx - 1].focus();
          slots[idx - 1].select();
        } else if (event.key === 'ArrowRight' && idx < length - 1) {
          event.preventDefault();
          slots[idx + 1].focus();
          slots[idx + 1].select();
        }
      });

      slot.addEventListener('paste', function (event) {
        var text = (event.clipboardData || window.clipboardData).getData('text');
        var digits = String(text || '').replace(/\D/g, '');
        if (!digits) return;
        event.preventDefault();
        setMessage('', 'neutral');
        fillFrom(digits.length >= length ? 0 : idx, digits);
      });

      slot.addEventListener('focus', function () {
        slot.select();
      });
    });

    async function defaultVerify(code) {
      var res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ code: code }),
      });
      var data = null;
      try { data = await res.json(); } catch (_) { data = null; }
      if (res.ok && data && data.ok && data.authorized) {
        return { ok: true };
      }
      return {
        ok: false,
        status: res.status,
        error: (data && data.error) || 'Invalid TOPT code. Please try again.',
      };
    }

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (busy) return;
      var code = currentCode();
      if (code.length < length) {
        setMessage('Enter all ' + length + ' digits of the TOPT code.', 'error');
        var firstEmpty = slots.find(function (s) { return !s.value; }) || slots[0];
        firstEmpty.focus();
        return;
      }
      setBusy(true);
      setMessage('', 'neutral');
      try {
        var result = await (verifyFn ? verifyFn(code) : defaultVerify(code));
        if (result && result.ok) {
          setBusy(false);
          showVerified(result.message || '');
          if (redirectOnVerify && typeof window !== 'undefined' && window.location) {
            window.setTimeout(function () {
              window.location.assign(redirectUrl);
            }, 260);
          }
          return;
        }
        setBusy(false);
        setMessage((result && result.error) || 'Invalid TOPT code. Please try again.', 'error');
        slots[0].focus();
        slots[0].select();
      } catch (_) {
        setBusy(false);
        setMessage('Could not verify the TOPT code. Please try again.', 'error');
      }
    });

    if (initialState === 'verifying') {
      setBusy(true);
    } else if (initialState === 'error') {
      setMessage(initialMessage || 'Invalid TOPT code. Please check and try again.', 'error');
    } else if (initialState === 'verified') {
      showVerified(initialMessage);
    }

    return {
      element: section,
      focus: function () { if (!form.hidden && slots[0]) slots[0].focus(); },
      showVerified: showVerified,
    };
  }

  root.HashcodRsaToptGate = { create: createToptGate };

  function mountPage() {
    var mount = document.getElementById('rsaToptGate');
    if (!mount || mount.dataset.mounted === '1') return;
    mount.dataset.mounted = '1';
    var targetUrl = mount.dataset.redirect || '/review-scientific-article/dashboard';
    var gate = createToptGate({
      endpoint: mount.dataset.endpoint || DEFAULT_ENDPOINT,
      redirectUrl: targetUrl,
      redirectOnVerify: true,
    });
    mount.appendChild(gate.element);
    gate.focus();

    // If this browser already holds a valid server-signed HttpOnly TOPT cookie, unlock immediately.
    fetch(mount.dataset.endpoint || DEFAULT_ENDPOINT, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { if (d && d.ok && d.authorized) gate.showVerified(); })
      .catch(function () { /* stay locked */ });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountPage, { once: true });
    } else {
      mountPage();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
