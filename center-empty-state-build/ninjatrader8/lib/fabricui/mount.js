/**
 * Lifecycle helper for imperative UI engines inside React components.
 * Ensures clean teardown on unmount and under React Strict Mode double-effects.
 */
export function mount(create) {
  const instance = create();
  let disposed = false;

  return {
    instance,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (instance && typeof instance.destroy === 'function') {
        instance.destroy();
      }
    },
  };
}
