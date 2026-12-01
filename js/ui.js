// Small declarative control-panel builder. Each control reads/writes through get/set
// callbacks and registers a refresh() so the panel can be re-synced from the state.

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export class Panel {
  constructor(root, onChange) {
    this.root = root;
    this.onChange = onChange;   // (kind) => void, kind tells the app what to recompute
    this.refreshers = [];
    this.current = root;
  }

  refresh() { for (const r of this.refreshers) r(); }

  /** Sets el[prop] to `content`, or, for a function, to its value on each refresh. */
  bind(el, prop, content) {
    if (typeof content === 'function') this.refreshers.push(() => { el[prop] = content(); });
    else el[prop] = content;
  }

  section(title, { open = true, cls = '' } = {}) {
    const det = document.createElement('details');
    det.className = 'section ' + cls;
    det.open = open;
    const sum = document.createElement('summary');
    sum.textContent = title;
    det.appendChild(sum);
    this.root.appendChild(det);
    this.current = det;
    return det;
  }

  /** Further controls go at the top level, after the sections so far. */
  endSection() { this.current = this.root; }

  /** Heading text, or a function of the state re-evaluated on refresh. */
  heading(text) {
    const h = document.createElement('h2');
    h.className = 'heading';
    this.current.appendChild(h);
    this.bind(h, 'textContent', text);
    return h;
  }

  row(label, el, { visible, title } = {}) {
    const row = document.createElement('div');
    row.className = 'row';
    if (title) row.title = title;
    if (label !== null) {
      const l = document.createElement('label');
      l.textContent = label;
      row.appendChild(l);
    }
    row.appendChild(el);
    this.current.appendChild(row);
    if (visible) this.refreshers.push(() => { row.style.display = visible() ? '' : 'none'; });
    return row;
  }

  /**
   * Slider with an editable numeric readout. `min`, `max` and `step` are in value units; dragged
   * values snap to min + k * step. `toSlider`/`fromSlider` map between value and slider position
   * for non-linear scales. The readout shows fmt(value * scale); typed numbers (trailing units
   * allowed) are divided by `scale` and, unless `clampTyped` is false, clamped to the range.
   */
  slider({ label, get, set, min, max, step, fmt = v => v, scale = 1, clampTyped = true, kind = 'psf', toSlider, fromSlider, visible, title }) {
    const linear = toSlider === undefined;
    if (linear !== (fromSlider === undefined)) throw new Error(`Slider '${label}': give both toSlider and fromSlider, or neither`);
    const wrap = document.createElement('div');
    wrap.className = 'slider';
    const input = document.createElement('input');
    input.type = 'range';
    // A linear slider steps natively; a non-linear one moves freely and its value is snapped.
    if (linear) { input.min = min; input.max = max; input.step = step; }
    else { input.min = toSlider(min); input.max = toSlider(max); input.step = 'any'; }
    const out = document.createElement('input');
    out.type = 'text';
    out.className = 'value';
    const show = () => { out.value = fmt(get() * scale); };
    wrap.append(input, out);
    input.addEventListener('input', () => {
      set(linear ? +input.value : clamp(min + Math.round((fromSlider(+input.value) - min) / step) * step, min, max));
      this.onChange(kind);
    });
    // 'change' fires on Enter and on blur after an edit.
    out.addEventListener('change', () => {
      const v = parseFloat(out.value);
      if (Number.isFinite(v)) { set(clampTyped ? clamp(v / scale, min, max) : v / scale); this.onChange(kind); }
      show();
    });
    out.addEventListener('blur', show);
    // Enter also hands the keyboard back to the app's shortcuts.
    out.addEventListener('keydown', e => { if (e.key === 'Enter') out.blur(); });
    this.row(label, wrap, { visible, title });
    this.refreshers.push(() => {
      input.value = linear ? get() : toSlider(get());
      if (document.activeElement !== out) show();
    });
    return input;
  }

  /** Options are values, [value, text] pairs, or { group, options } for an optgroup. */
  select({ label, get, set, options, kind = 'psf', visible, title }) {
    const sel = document.createElement('select');
    const add = (parent, list) => {
      for (const o of list) {
        if (o.group) {
          const g = document.createElement('optgroup');
          g.label = o.group;
          add(g, o.options);
          parent.appendChild(g);
          continue;
        }
        const [value, text] = Array.isArray(o) ? o : [o, o];
        const opt = document.createElement('option');
        opt.value = value; opt.textContent = text;
        parent.appendChild(opt);
      }
    };
    add(sel, options);
    sel.addEventListener('change', () => { set(sel.value); this.onChange(kind); });
    this.row(label, sel, { visible, title });
    this.refreshers.push(() => { sel.value = get(); });
    return sel;
  }

  checkbox({ label, get, set, kind = 'psf', visible, title }) {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.addEventListener('change', () => { set(cb.checked); this.onChange(kind); });
    this.row(label, cb, { visible, title });
    this.refreshers.push(() => { cb.checked = get(); });
    return cb;
  }

  /** Each entry is [text, onClick, title]; text may be a function of the state re-evaluated on refresh. */
  buttons(list, { visible } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'buttons';
    for (const [text, fn, title] of list) {
      const b = document.createElement('button');
      this.bind(b, 'textContent', text);
      if (title) b.title = title;
      b.addEventListener('click', fn);
      wrap.appendChild(b);
    }
    this.row(null, wrap, { visible });
    return wrap;
  }

  /** Static text, or a function of the state re-evaluated on refresh. */
  note(html, { visible } = {}) {
    const d = document.createElement('div');
    d.className = 'note';
    this.row(null, d, { visible });
    this.bind(d, 'innerHTML', html);
    return d;
  }
}

/**
 * Rotary knob: a dial turned to angle() degrees over a `keys` caption. The wheel over it calls
 * onWheel(event). Returns a function that re-syncs the dial and its tooltip, tip(), to the state.
 */
export function knob(parent, { keys, angle, tip, onWheel }) {
  const el = document.createElement('div');
  el.className = 'knob';
  const dial = document.createElement('div');
  dial.className = 'dial';
  const caption = document.createElement('div');
  caption.className = 'keys';
  caption.textContent = keys;
  el.append(dial, caption);
  parent.appendChild(el);
  el.addEventListener('wheel', e => { e.preventDefault(); onWheel(e); }, { passive: false });
  return () => { dial.style.transform = `rotate(${angle()}deg)`; el.title = tip(); };
}
