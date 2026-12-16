import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * 200 circular Folks faces, without the paper background. Artwork is Inkfolk
 * Folks (MIT) from seeds that are not the example faces in
 * https://github.com/mdanassaif/Inkfolk
 * (Nora, Kai, Amir, Cleo, Sam, Priya, Leo, Yuki). Files live in
 * /ninjatrader8/profiles/. The chosen id is stored on this page.
 */
const STORAGE_KEY = 'nt8-profile';

function readSavedId(profiles) {
  try {
    const id = window.localStorage.getItem(STORAGE_KEY) || '';
    return profiles.some((profile) => profile.id === id) ? id : '';
  } catch {
    return '';
  }
}

function remember(id) {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode: the choice still applies for this view.
  }
  const root = document.documentElement;
  if (!root) return;
  if (id) root.setAttribute('data-nt8-profile', id);
  else root.removeAttribute('data-nt8-profile');
}

export function ProfilePicker({ profiles = [] }) {
  const list = Array.isArray(profiles) ? profiles : [];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [profileId, setProfileId] = useState(() => readSavedId(list));
  const rootRef = useRef(null);
  const titleId = useId();
  const selected = list.find((profile) => profile.id === profileId) || null;
  const needle = query.trim().toLocaleLowerCase();
  const visible = useMemo(
    () =>
      needle
        ? list.filter((profile) => profile.name.toLocaleLowerCase().includes(needle))
        : list,
    [list, needle]
  );

  useEffect(() => {
    remember(profileId);
  }, [profileId]);

  useEffect(() => {
    if (!open) return undefined;
    function onPointer(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    }
    function onKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function choose(id) {
    setProfileId(id);
    setOpen(false);
  }

  return (
    <div className="nt8-profile" ref={rootRef}>
      <button
        id="nt8-profile"
        type="button"
        className="nt8-btn nt8-btn--outline nt8-btn--sm nt8-manual-trigger nt8-profile-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="nt8-profile-dialog"
        aria-label={selected ? `Perfil ${selected.name}. Cambiar perfil` : 'Elegir perfil'}
        onClick={() => setOpen((value) => !value)}
      >
        {selected ? (
          <img
            className="nt8-profile-face"
            src={`/ninjatrader8/profiles/${selected.id}.svg`}
            width="28"
            height="28"
            alt=""
          />
        ) : (
          <span className="nt8-profile-empty" aria-hidden="true" />
        )}
        <span>{selected ? selected.name : 'Perfil'}</span>
      </button>
      {open ? (
        <div
          id="nt8-profile-dialog"
          className="nt8-profile-pop"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
        >
          <p id={titleId} className="nt8-profile-heading">
            {list.length} perfiles
            <small>{selected ? selected.name : 'Se guarda en esta página'}</small>
          </p>
          <input
            className="nt8-profile-search"
            type="search"
            value={query}
            placeholder="Buscar persona"
            aria-label="Buscar persona"
            onChange={(event) => setQuery(event.target.value)}
          />
          {visible.length > 0 ? (
            <div className="nt8-profile-grid" role="list">
              {visible.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  role="listitem"
                  className="nt8-profile-face-btn"
                  aria-pressed={profile.id === profileId}
                  aria-label={profile.name}
                  title={profile.name}
                  onClick={() => choose(profile.id)}
                >
                  <img
                    className="nt8-profile-face"
                    src={`/ninjatrader8/profiles/${profile.id}.svg`}
                    width="44"
                    height="44"
                    alt=""
                  />
                </button>
              ))}
            </div>
          ) : (
            <p className="nt8-profile-empty-note" role="status">
              Nadie con ese nombre.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
