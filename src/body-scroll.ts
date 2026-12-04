const locks = new WeakMap<object, { count: number; previous: string }>();

export function lockBodyScroll(body: { style: { overflow: string } } = document.body): () => void {
  const state = locks.get(body) || { count: 0, previous: body.style.overflow };
  state.count++; locks.set(body, state); body.style.overflow = "hidden";
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--state.count === 0) { body.style.overflow = state.previous; locks.delete(body); }
  };
}
