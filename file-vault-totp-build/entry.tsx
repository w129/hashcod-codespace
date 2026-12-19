import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { saveLocalFile, readLocalFile, deleteLocalFile } from "./local-vault.js";

const VERSION = "20261031-platform-file-code1";
const ENDPOINT = typeof document !== "undefined" && document.body?.dataset?.hashcodSharedWorkspace === "1"
  ? "/api/hashcod-shared-files"
  : "/api/hashcod-file-vault";

let requestHandler = null;
const pendingRequests = [];
let cloudFiles = [];
let decorateTimer = 0;
let actionBusy = false;

function normalizeCode(value) {
  return String(value ?? "").slice(0, 128);
}

// Platform-generated file codes (hashcod-file-code-lib.php): HC-XXXXX-XXXXX-XXXXX, never repeated.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function canonicalPlatformCode(value) {
  const chars = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!chars.startsWith("HC") || chars.length !== 17) return "";
  const body = chars.slice(2);
  if ([...body].some((c) => !CODE_ALPHABET.includes(c))) return "";
  return `HC-${body.slice(0, 5)}-${body.slice(5, 10)}-${body.slice(10)}`;
}

// The uploader's contact details — asked here before every upload and shown ONLY to the platform administrator
// (hashcod-uploader-contact-lib.php). Kept for this tab in sessionStorage so a second upload is one click.
const CONTACT_KEY = "hashcod.uploader-contact.v1";
function readSavedContact() {
  try { const v = JSON.parse(sessionStorage.getItem(CONTACT_KEY) || "null"); if (v && typeof v === "object") return { name: String(v.name || ""), email: String(v.email || ""), phone: String(v.phone || "") }; } catch {}
  return { name: "", email: "", phone: "" };
}
function contactProblem(c) {
  if (c.name.trim().length < 2) return ["name", "Enter your name."];
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) return ["email", "Enter a valid email."];
  const digits = c.phone.replace(/\D/g, "");
  if (!/^\+?[0-9 ().-]{7,32}$/.test(c.phone.trim()) || digits.length < 7 || digits.length > 15) return ["phone", "Enter a valid phone number, with country code if you can."];
  return null;
}
async function saveUploaderContact(code, contact) {
  const response = await fetch("/api/hashcod-file-code", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify({ action: "contact", code, name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) { const failure = new Error(data.error || "Could not save your details. Try again."); (failure as Error & { field?: string }).field = data.code === "contact_invalid" ? "contact" : ""; throw failure; }
  try { sessionStorage.setItem(CONTACT_KEY, JSON.stringify({ name: contact.name.trim(), email: contact.email.trim(), phone: contact.phone.trim() })); } catch {}
}

async function issuePlatformCode() {
  const response = await fetch("/api/hashcod-file-code", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify({ action: "issue" }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok || !canonicalPlatformCode(data.code)) throw new Error(data.error || "Could not generate a file code. Try again.");
  return data.code;
}

// Copy icon supplied by the platform owner (dupdo.svg), kept as its original single path.
function CopyCodeIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M15 20H5a5.006 5.006 0 0 1-5-5V5a5.006 5.006 0 0 1 5-5h10a5.006 5.006 0 0 1 5 5v10a5.006 5.006 0 0 1-5 5M5 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V5a3 3 0 0 0-3-3zm19 17V6a1 1 0 0 0-2 0v13a3 3 0 0 1-3 3H6a1 1 0 0 0 0 2h13a5.006 5.006 0 0 0 5-5" />
    </svg>
  );
}

function requestTotpDialog(options: Record<string, any>) {
  return new Promise<{ code: string; priceUsdCents?: number | null } | null>((resolve) => {
    const entry = { options, resolve };
    if (requestHandler) requestHandler(entry);
    else pendingRequests.push(entry);
  });
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5.5" y="10" width="13" height="10" rx="2.4" />
      <path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
      <circle cx="12" cy="15" r="1.2" />
    </svg>
  );
}

function TotpDialogHost() {
  const reduce = useReducedMotion() ?? false;
  const [request, setRequest] = useState(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [issued, setIssued] = useState({ status: "idle", code: "" }); // idle | loading | ready | error
  const [copied, setCopied] = useState(false);
  const [contact, setContact] = useState(readSavedContact);
  const [badField, setBadField] = useState("");
  const [saving, setSaving] = useState(false);
  const codeRef = useRef(null);
  const nameRef = useRef(null);
  const dialogRef = useRef(null);
  const issueSeq = useRef(0);
  const copiedTimer = useRef(0);

  const issue = async () => {
    const seq = ++issueSeq.current;
    setIssued({ status: "loading", code: "" });
    setCopied(false);
    try {
      const next = await issuePlatformCode();
      if (seq === issueSeq.current) { setIssued({ status: "ready", code: next }); setError(""); }
    } catch (failure) {
      if (seq === issueSeq.current) { setIssued({ status: "error", code: "" }); setError(failure.message); }
    }
  };

  const begin = (entry) => {
    setRequest(entry);
    setError(String(entry.options?.error || ""));
    setCode("");
    setCopied(false);
    setBadField("");
    setSaving(false);
    if (entry.options?.mode === "setup") { setContact(readSavedContact()); issue(); }
    else { issueSeq.current += 1; setIssued({ status: "idle", code: "" }); }
  };

  const copyIssued = async () => {
    if (issued.status !== "ready") return;
    try { await navigator.clipboard.writeText(issued.code); } catch {
      const area = Object.assign(document.createElement("textarea"), { value: issued.code });
      document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove();
    }
    setCopied(true);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 1800);
  };

  useEffect(() => {
    requestHandler = begin;
    while (pendingRequests.length) begin(pendingRequests.shift());
    return () => {
      requestHandler = null;
    };
  }, []);

  useEffect(() => {
    if (!request) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const timer = window.setTimeout(() => (codeRef.current || (nameRef.current && !nameRef.current.value ? nameRef.current : null) || dialogRef.current)?.focus(), 90);
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(null);
      } else if (event.key === "Tab") {
        const elements = Array.from<HTMLElement>(dialogRef.current?.querySelectorAll('input:not([disabled]), button:not([disabled])') || []);
        const first = elements[0], last = elements.at(-1);
        if (!first) return;
        if (!dialogRef.current?.contains(document.activeElement) || (!event.shiftKey && document.activeElement === last) || (event.shiftKey && document.activeElement === first)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    const siblings = Array.from(document.body.children as HTMLCollectionOf<HTMLElement>).filter((node) => node.id !== 'd5FileVaultTotpMount');
    const originalInert = siblings.map((node) => node.inert);
    siblings.forEach((node) => { node.inert = true; });
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      siblings.forEach((node, index) => { node.inert = originalInert[index]; });
      if (previousFocus?.isConnected) previousFocus.focus?.();
    };
  }, [request]);

  const finish = (value) => {
    const resolver = request?.resolve;
    setRequest(null);
    setCode("");
    setError("");
    resolver?.(value);
  };

  const setup = request?.options?.mode === "setup";
  const notice = request?.options?.mode === "notice";
  const fileName = request?.options?.fileName || "file";
  const purpose = request?.options?.purpose || "download";

  const legacyTotp = request?.options?.protection === "totp";
  const submit = (event) => {
    event?.preventDefault?.();
    if (notice) return;
    if (setup) {
      if (issued.status !== "ready") { setError(issued.status === "error" ? error : "Generating this file’s code…"); return; }
      if (saving) return;
      const problem = contactProblem(contact);
      if (problem) { setBadField(problem[0]); setError(problem[1]); dialogRef.current?.querySelector(`#hfvContact-${problem[0]}`)?.focus(); return; }
      setBadField(""); setError(""); setSaving(true);
      const issuedCode = issued.code;
      saveUploaderContact(issuedCode, contact)
        // Uploads no longer carry a USD value (the coin field was removed from this dialog).
        .then(() => finish({ code: issuedCode, priceUsdCents: null }))
        .catch((failure) => { setSaving(false); setError(failure.message); if (failure.field) setBadField("contact"); });
      return;
    }
    if (!code.trim()) { setError("Enter the file code."); return; }
    if (legacyTotp && !/^\d{6}$/.test(code)) { setError("Enter the current 6-digit authenticator code for this older file."); return; }
    // Platform codes open whatever their case/spacing; older hand-chosen codes stay exact.
    finish({ code: canonicalPlatformCode(code) || code });
  };

  return (
    <AnimatePresence>
      {request ? (
        <motion.div
          className="hfv-totp-backdrop"
          data-animate-ui-dialog="file-vault-totp"
          role="presentation"
          initial={reduce ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.18 }}
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) finish(null);
          }}
        >
          <motion.form
            ref={dialogRef}
            tabIndex={-1}
            className="hfv-totp-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="hfvTotpTitle"
            aria-describedby="hfvTotpDescription"
            data-mode={setup ? "setup" : notice ? "notice" : "verify"}
            initial={
              reduce
                ? { opacity: 1 }
                : { opacity: 0, scale: 0.96, y: 14, filter: "blur(5px)" }
            }
            animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.98, y: 8, filter: "blur(3px)" }}
            transition={
              reduce
                ? { duration: 0 }
                : { type: "spring", stiffness: 390, damping: 31, mass: 0.72 }
            }
            onSubmit={submit}
            noValidate
          >
            <div className="hfv-totp-icon"><LockIcon /></div>
            <div className="hfv-totp-heading">
              <span>{setup ? "File code protection" : "Uploader file code"}</span>
              <h2 id="hfvTotpTitle">
                {setup ? "Your code for this file" : notice ? (purpose === "delete" ? "Deletion unavailable" : purpose === "preview" ? "Preview unavailable" : "Download unavailable") : purpose === "delete" ? "Verify before delete" : purpose === "preview" ? "Verify before preview" : "Verify before download"}
              </h2>
              <p title={fileName}>{fileName}</p>
              <small id="hfvTotpDescription">{setup ? "Generated by the platform: unique, never reused for another file. Copy it and keep it — you need it to open, download or delete this file." : legacyTotp ? "This older file uses the uploader’s current authenticator code." : "Enter the exact code chosen by the person who uploaded this file."}</small>
            </div>

            {setup ? <div className="hfv-gen-block">
              <span className="hfv-gen-label" id="hfvGeneratedLabel">File code</span>
              <div className="hfv-gen-row" data-state={issued.status}>
                <output id="hfvGeneratedCode" className="hfv-gen-code" aria-labelledby="hfvGeneratedLabel" aria-live="polite" aria-busy={issued.status === "loading"}>
                  {issued.status === "ready" ? issued.code : issued.status === "error" ? "Not generated" : <span className="hfv-gen-skeleton" aria-label="Generating code" />}
                </output>
                <button type="button" className="hfv-gen-copy" data-copied={copied ? "true" : "false"} onClick={copyIssued} disabled={issued.status !== "ready"} aria-label={copied ? "Code copied" : "Copy file code"} title={copied ? "Copied" : "Copy code"}>
                  <span className="hfv-gen-copy-icons" aria-hidden="true">
                    <CopyCodeIcon />
                    <svg className="hfv-gen-check" viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7" /></svg>
                  </span>
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
              {issued.status === "error"
                ? <button type="button" className="hfv-gen-retry" onClick={issue}>Generate a code</button>
                : <small>Same code, every time you open this file · letters and numbers only</small>}
            </div> : null}

            {setup ? <fieldset className="hfv-contact" disabled={saving} aria-describedby="hfvContactNote">
              <legend>Your contact details</legend>
              {([
                ["name", "Name", "text", "name", "Your full name", 80, nameRef],
                ["email", "Email", "email", "email", "you@email.com", 254, null],
                ["phone", "Phone", "tel", "tel", "+1 809 555 1234", 32, null],
              ] as [string, string, string, string, string, number, React.Ref<HTMLInputElement> | null][]).map(([field, label, type, auto, placeholder, max, ref]) => (
                <label key={field} className="hfv-contact-field" htmlFor={`hfvContact-${field}`} data-invalid={badField === field || badField === "contact" ? "true" : "false"}>
                  <span>{label}</span>
                  <input id={`hfvContact-${field}`} ref={ref} type={type} autoComplete={auto} inputMode={field === "phone" ? "tel" : undefined}
                    placeholder={placeholder} maxLength={max} required value={contact[field]}
                    aria-invalid={badField === field || badField === "contact" ? "true" : "false"}
                    onChange={(event) => { const value = event.target.value; setContact((c) => ({ ...c, [field]: value })); if (badField) { setBadField(""); setError(""); } }} />
                </label>
              ))}
              <small id="hfvContactNote" className="hfv-contact-note">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="10" width="13" height="10" rx="2.4" /><path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" /></svg>
                Only the platform administrator sees these details. Encrypted, never shown to anyone opening this file.
              </small>
            </fieldset> : null}

            {!notice && !setup ? <div className="hfv-totp-code-block">
              <label htmlFor="hfvTotpCode">{legacyTotp ? "Current authenticator code" : "File access code"}</label>
              <input
                id="hfvTotpCode"
                ref={codeRef}
                value={code}
                onChange={(event) => setCode(normalizeCode(event.target.value))}
                type="password"
                autoComplete="current-password"
                maxLength={legacyTotp ? 6 : 128}
                placeholder="Paste the file code"
                aria-label={legacyTotp ? "Current authenticator code" : "File access code"}
              />
              <small>{legacyTotp ? "6 digits · from the uploader’s authenticator" : "The HC-… code shown when the file was uploaded"}</small>
            </div> : null}

            <div className="hfv-totp-error" data-visible={error ? "true" : "false"} aria-live="polite">
              {error || (setup ? "Protected with a code the platform generated for this file." : "Protected with the file’s code.")}
            </div>

            <div className="hfv-totp-actions">
              <button type="button" className="hfv-totp-secondary" onClick={() => finish(null)}>{notice ? "Close" : "Cancel"}</button>
              {!notice ? <motion.button
                type="submit"
                className="hfv-totp-primary"
                whileTap={reduce ? undefined : { scale: 0.97 }}
              >
                {setup ? (saving ? "Saving…" : "Protect & upload") : purpose === "delete" ? "Verify & delete" : purpose === "preview" ? "Verify & open" : "Verify & download"}
              </motion.button> : null}
            </div>
          </motion.form>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function formatSize(bytes) {
  const value = Number(bytes || 0);
  if (value >= 1024 ** 3) return (value / 1024 ** 3).toFixed(2) + " GB";
  if (value >= 1024 ** 2) return (value / 1024 ** 2).toFixed(1) + " MB";
  if (value >= 1024) return Math.round(value / 1024) + " KB";
  return value + " B";
}

async function refreshCloudIndex() {
  try {
    const response = await fetch(ENDPOINT + "?action=list", {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" },
    });
    if (!response.ok) return cloudFiles;
    const payload = await response.json().catch(() => ({}));
    cloudFiles = Array.isArray(payload.files) ? payload.files : [];
    decorateRows();
  } catch {
    // Existing File Vault UI continues working if cloud metadata is temporarily unavailable.
  }
  return cloudFiles;
}

function rowIdentity(row) {
  const name = row?.querySelector?.(".hfv-file-copy strong")?.textContent?.trim() || "";
  const meta = row?.querySelector?.(".hfv-file-copy span")?.textContent || "";
  return { name, meta };
}

function matchCloudFile(row) {
  const directId = row?.dataset?.hfvFileId;
  if (directId) {
    const direct = cloudFiles.find((file) => file.id === directId);
    return direct || null;
  }
  const { name, meta } = rowIdentity(row);
  const candidates = cloudFiles.filter(
    (file) => String(file.name || "") === name && meta.includes(formatSize(file.size)),
  );
  if (candidates.length === 1) return candidates[0];
  const named = cloudFiles.filter((file) => String(file.name || "") === name);
  return named.length === 1 ? named[0] : null;
}

function decorateRows() {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("#d5FileVaultList .hfv-file-row"));
  const unused = cloudFiles.slice();
  rows.forEach((row) => {
    let index = -1;
    if (row.dataset.hfvFileId) {
      index = unused.findIndex((file) => file.id === row.dataset.hfvFileId);
    } else {
      const matched = matchCloudFile(row);
      if (matched) index = unused.findIndex((file) => file.id === matched.id);
    }
    if (index < 0) return;
    const file = unused.splice(index, 1)[0];
    row.dataset.hfvFileId = file.id;
    row.dataset.hfvTotpProtected = file.totpProtected ? "true" : "false";
    row.dataset.hfvAccessProtection = file.accessProtection || "";
    row.dataset.hfvCloud = "true";
    let badge = row.querySelector(".hfv-totp-row-badge");
    if (file.totpProtected && !badge) {
      badge = document.createElement("span");
      badge.className = "hfv-totp-row-badge";
      badge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="10" width="12" height="9" rx="2"/><path d="M9 10V7.5a3 3 0 0 1 6 0V10"/></svg><span>' + (file.accessProtection === "totp" ? "TOTP" : "Code") + '</span>';
      row.querySelector(".hfv-file-copy")?.appendChild(badge);
    }
  });
}

function scheduleDecorate() {
  window.clearTimeout(decorateTimer);
  decorateTimer = window.setTimeout(() => {
    if (document.getElementById("d5FileVault")) void refreshCloudIndex();
  }, 120);
}

function installUploadPatch() {
  if (window.__hashcodFileVaultTotpXhrPatched) return;
  window.__hashcodFileVaultTotpXhrPatched = true;
  const proto = XMLHttpRequest.prototype;
  const nativeOpen = proto.open;
  const nativeSend = proto.send;

  proto.open = function patchedOpen(method, url, ...rest) {
    this.__hashcodHfvTotpUpload =
      String(method || "").toUpperCase() === "POST" &&
      String(url || "").includes("/api/hashcod-file-vault") &&
      String(url || "").includes("action=upload");
    return nativeOpen.call(this, method, url, ...rest);
  };

  proto.send = function patchedSend(body) {
    if (!this.__hashcodHfvTotpUpload || !(body instanceof FormData) || body.has("access_code")) {
      return nativeSend.call(this, body);
    }

    const xhr = this;
    const file = body.get("file") as File | null;
    requestTotpDialog({ mode: "setup", fileName: file?.name || "file" })
      .then((result) => {
        if (!result) {
          if (typeof xhr.onerror === "function") xhr.onerror(new Event("error"));
          return;
        }
        body.set("access_code", result.code);
        if (result.priceUsdCents !== null) body.set("priceUsdCents", String(result.priceUsdCents));
        nativeSend.call(xhr, body);
      })
      .catch(() => {
        if (typeof xhr.onerror === "function") xhr.onerror(new Event("error"));
      });
    return undefined;
  };
}

async function resolveProtectedFile(row) {
  let file = matchCloudFile(row);
  if (!file) {
    await refreshCloudIndex();
    file = matchCloudFile(row);
  }
  return file;
}

async function parseError(response, fallback) {
  try {
    const payload = await response.clone().json();
    return payload?.error || fallback;
  } catch {
    return fallback;
  }
}

async function verifiedDownload(file, purpose = "download") {
  if (file.accessProtection === "local-code" && file.cloud !== true) return purpose === "preview" ? verifiedLocalAction(file, purpose) : verifiedLocalDownload(file);
  let error = "";
  while (true) {
    const result = await requestTotpDialog({
      mode: "verify",
      fileName: file.name || "file",
      purpose,
      protection: file.accessProtection,
      error,
    });
    if (!result) return;

    let response;
    try { response = await fetch(ENDPOINT + "?action=download", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/octet-stream, application/json",
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ id: file.id, code: result.code }),
    }); } catch {
      await requestTotpDialog({ mode: "notice", purpose, fileName: file.name, error: "Could not verify this file. Check your connection and try again." });
      return;
    }
    if (!response.ok) {
      error = await parseError(response, "Use the exact code chosen by the uploader.");
      if (response.status === 401) continue;
      await requestTotpDialog({ mode: "notice", purpose, fileName: file.name, error });
      return;
    }

    const blob = await response.blob();
    if (purpose === "preview") return blob;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name || "file";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    return;
  }
}

async function downloadSelectedFile(file) {
  if (actionBusy) return;
  actionBusy = true;
  try {
    if (!file?.id) {
      await requestTotpDialog({ mode: "notice", purpose: "download", fileName: file?.name || "file", error: "This file could not be identified safely. Refresh the vault and try again." });
      return;
    }
    await verifiedDownload(file);
  } catch {
    await requestTotpDialog({ mode: "notice", purpose: "download", fileName: file?.name || "file", error: "The download could not be completed. Check your connection and try again." });
  } finally {
    actionBusy = false;
  }
}

async function verifiedDelete(file) {
  if (file.accessProtection === "local-code" && file.cloud !== true) return verifiedLocalDelete(file);
  let error = "";
  while (true) {
    const result = await requestTotpDialog({ mode: "verify", fileName: file.name || "file", purpose: "delete", protection: file.accessProtection, error });
    if (!result) return false;

    const response = await fetch(ENDPOINT + "?action=delete", {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
      },
      body: JSON.stringify({ id: file.id, code: result.code }),
    });
    if (!response.ok) {
      error = await parseError(response, "Use the exact code chosen by the uploader.");
      if (response.status === 401) continue;
      await requestTotpDialog({ mode: "notice", purpose: "delete", fileName: file.name, error });
      return false;
    }
    const payload = await response.json();
    if (payload.ok !== true || payload.id !== file.id) throw new Error("Deletion was not confirmed.");
    cloudFiles = cloudFiles.filter((entry) => entry.id !== file.id);
    return true;
  }
}

async function deleteSelectedFile(file) {
  if (actionBusy) return false;
  actionBusy = true;
  try {
    if (!file?.id) {
      await requestTotpDialog({ mode: "notice", purpose: "delete", fileName: file?.name || "file", error: "This file could not be identified safely. Refresh the vault and try again." });
      return false;
    }
    return await verifiedDelete(file);
  } catch {
    await requestTotpDialog({ mode: "notice", purpose: "delete", fileName: file?.name || "file", error: "Deletion could not be confirmed. Check your connection and try again." });
    return false;
  } finally {
    actionBusy = false;
  }
}

function installActionGuard() {
  if (window.__hashcodFileVaultTotpActions) return;
  window.__hashcodFileVaultTotpActions = true;

  document.addEventListener(
    "click",
    async (event) => {
      const button = (event.target as Element)?.closest?.<HTMLElement>("#d5FileVaultList .hfv-file-actions button");
      if (!button) return;
      const title = String(button.getAttribute("title") || "").toLowerCase();
      // The current shell waits for the verified API before local cleanup.
      // Older shells are intercepted below and never receive a delete bypass.
      if (title === "delete" && button.dataset.hfvDeleteApi === "verified") return;

      if (title !== "download" && title !== "delete") return;

      const row = button.closest<HTMLElement>(".hfv-file-row");
      if (!row) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      const file = row.dataset.hfvFileId
        ? { id: row.dataset.hfvFileId, name: rowIdentity(row).name, accessProtection: row.dataset.hfvAccessProtection, cloud: row.dataset.hfvCloud === "true" }
        : await resolveProtectedFile(row);
      if (title === "download") {
        await downloadSelectedFile(file);
        return;
      }
      if (await deleteSelectedFile(file)) {
        document.querySelector<HTMLElement>("#d5FileVault .hfv-list-head button")?.click();
        scheduleDecorate();
      }
    },
    true,
  );
}

async function verifiedLocalAction(file, purpose) {
  let error = "";
  while (true) {
    const result = await requestTotpDialog({ mode: "verify", fileName: file.name, purpose, error });
    if (!result) return false;
    try {
      if (purpose === "delete") return await deleteLocalFile(file.id, result.code);
      const blob = await readLocalFile(file.id, result.code);
      if (purpose === "preview") return blob;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name || "file";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1200);
      return true;
    } catch (failure) {
      error = failure.message || "Could not read this protected device file.";
      if (failure.status === 401) continue;
      await requestTotpDialog({ mode: "notice", purpose, fileName: file.name, error });
      return false;
    }
  }
}
function verifiedLocalDownload(file) { return verifiedLocalAction(file, "download"); }
function verifiedLocalDelete(file) { return verifiedLocalAction(file, "delete"); }

async function previewSelectedFile(file) {
  if (actionBusy) return null;
  actionBusy = true;
  try {
    if (!file?.id) throw new Error("Missing file identity.");
    return (await verifiedDownload(file, "preview")) || null;
  } catch {
    await requestTotpDialog({ mode: "notice", purpose: "preview", fileName: file?.name || "file", error: "The preview could not be opened. Check your connection and try again." });
    return null;
  } finally { actionBusy = false; }
}

function boot() {
  if (window.__hashcodFileVaultTotpLoaded) return;
  window.__hashcodFileVaultTotpLoaded = true;

  const host = document.createElement("div");
  host.id = "d5FileVaultTotpMount";
  document.body.appendChild(host);
  createRoot(host).render(<TotpDialogHost />);

  installUploadPatch();
  installActionGuard();

  const observer = new MutationObserver(scheduleDecorate);
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("focus", scheduleDecorate);
  window.addEventListener("hashcod:cloud-state-restored", scheduleDecorate);

  window.HashcodFileVaultTotp = Object.freeze({
    version: VERSION,
    refresh: refreshCloudIndex,
    download: downloadSelectedFile,
    preview: previewSelectedFile,
    delete: deleteSelectedFile,
    saveLocal: saveLocalFile,
    requestSetup: (fileName) => requestTotpDialog({ mode: "setup", fileName }),
    requestVerify: (fileName) => requestTotpDialog({ mode: "verify", fileName, purpose: "download" }),
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
else boot();
