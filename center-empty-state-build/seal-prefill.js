// Hand-off from Negocio > Solicitudes de tokenización to Negocio > Constancias inside the admin dashboard:
// the request's file name, contact e-mail and AI provenance pre-fill the constancia form once.
// Only in memory (no storage): a reload starts with an empty form.
let pending = null;

export function offerSealPrefill(data) { pending = { ...data, at: Date.now() }; }

/** Returns the pending pre-fill (at most 10 minutes old) and clears it, so it is used exactly once. */
export function takeSealPrefill() {
  const data = pending; pending = null;
  return data && Date.now() - data.at < 600000 ? data : null;
}
