// Lámina desplazadora del menú: desplazamiento horizontal con rueda, arrastre, flechas y degradados en
// los bordes. Patrón inspirado en Cult UI / Beautiful UI (scroll area con fades), adaptado a los tokens.

class MenuStrip extends React.Component {
  props: any; setState: any;
  state: any = { l: false, r: false, p: 0, w: 1 };
  el: HTMLDivElement | null = null;
  ro: any = null; drag: any = null;
  update = () => {
    const e = this.el; if (!e) return;
    const max = e.scrollWidth - e.clientWidth;
    const st = { l: e.scrollLeft > 2, r: e.scrollLeft < max - 2, p: max > 0 ? e.scrollLeft / max : 0, w: e.scrollWidth ? e.clientWidth / e.scrollWidth : 1 };
    if (st.l !== this.state.l || st.r !== this.state.r || Math.abs(st.p - this.state.p) > 0.004 || Math.abs(st.w - this.state.w) > 0.004) this.setState(st);
  };
  onWheel = (ev: WheelEvent) => {
    const e = this.el; if (!e || e.scrollWidth <= e.clientWidth) return;
    if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) { e.scrollLeft += ev.deltaY; ev.preventDefault(); }
  };
  onDown = (ev: PointerEvent) => {
    if (ev.button !== 0 || !this.el || this.el.scrollWidth <= this.el.clientWidth) return;
    this.drag = { x: ev.clientX, s: this.el.scrollLeft, moved: false };
  };
  onMove = (ev: PointerEvent) => {
    const d = this.drag; if (!d || !this.el) return;
    const dx = ev.clientX - d.x;
    if (!d.moved && Math.abs(dx) > 6) { d.moved = true; this.el.classList.add("dragging"); this.props.onScroll?.(); }
    if (d.moved) this.el.scrollLeft = d.s - dx;
  };
  onUp = () => { const d = this.drag; this.drag = null; if (this.el) this.el.classList.remove("dragging"); if (d?.moved) this.suppress = true; };
  suppress = false;
  onClickCapture = (ev: MouseEvent) => { if (this.suppress) { this.suppress = false; ev.stopPropagation(); ev.preventDefault(); } };
  componentDidMount() {
    const e = this.el!; e.addEventListener("wheel", this.onWheel, { passive: false }); e.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove); window.addEventListener("pointerup", this.onUp); e.addEventListener("click", this.onClickCapture, true);
    window.addEventListener("resize", this.update);
    if ((window as any).ResizeObserver) { this.ro = new (window as any).ResizeObserver(this.update); this.ro.observe(e); }
    setTimeout(this.update, 50);
  }
  componentWillUnmount() {
    const e = this.el; if (e) { e.removeEventListener("wheel", this.onWheel); e.removeEventListener("pointerdown", this.onDown); e.removeEventListener("click", this.onClickCapture, true); }
    window.removeEventListener("pointermove", this.onMove); window.removeEventListener("pointerup", this.onUp); window.removeEventListener("resize", this.update); this.ro?.disconnect();
  }
  nudge(dir: number) { const e = this.el; if (!e) return; this.props.onScroll?.(); e.scrollBy({ left: dir * Math.max(160, e.clientWidth * 0.6), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
  render() {
    const s = this.state; const over = s.l || s.r;
    return h("div", { className: "menu-strip" + (s.l ? " can-l" : "") + (s.r ? " can-r" : "") + (over ? " over" : "") },
      h("button", { className: "strip-arrow l", tabIndex: s.l ? 0 : -1, "aria-hidden": !s.l, "aria-label": "Desplazar menús a la izquierda", onClick: () => this.nudge(-1) }, ic("right", "small-icon")),
      h("nav", { className: "menu menu-scroll", ref: (el: HTMLDivElement) => this.el = el, onScroll: () => { this.update(); this.props.onScroll?.(); }, "aria-label": "Menús" }, this.props.children),
      h("button", { className: "strip-arrow r", tabIndex: s.r ? 0 : -1, "aria-hidden": !s.r, "aria-label": "Desplazar menús a la derecha", onClick: () => this.nudge(1) }, ic("right", "small-icon")),
      over ? h("div", { className: "strip-track", "aria-hidden": "true" }, h("i", { style: { width: (s.w * 100) + "%", transform: `translateX(${(s.p * (1 / s.w - 1)) * 100}%)` } })) : null);
  }
}
