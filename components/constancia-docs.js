/* /integraciones: copy buttons for the code examples (no framework, strict CSP). */
(function () {
  'use strict';
  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      var code = button.closest('figure').querySelector('code').textContent;
      var done = function (ok) { button.textContent = ok ? 'Copiado' : 'Selecciona y copia'; button.classList.toggle('ok', ok); setTimeout(function () { button.textContent = 'Copiar'; button.classList.remove('ok'); }, 1800); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(function () { done(true); }, function () { done(false); });
      else done(false);
    });
  });
})();
