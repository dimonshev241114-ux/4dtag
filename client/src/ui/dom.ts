type Child = Node | string | null | undefined | false;

/** Tiny hyperscript helper: h('button.primary', { onclick }, 'Go'). Text is always inserted as text (never HTML). */
export function h<K extends keyof HTMLElementTagNameMap>(spec: K | `${K}.${string}`, props?: Record<string, unknown> | null, ...children: Child[]): HTMLElementTagNameMap[K];
/** Dynamic spec (e.g. built from a condition): returns a plain HTMLElement. */
export function h(spec: string, props?: Record<string, unknown> | null, ...children: Child[]): HTMLElement;
export function h(spec: string, props: Record<string, unknown> | null = null, ...children: Child[]): HTMLElement {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag!);
  if (classes.length) el.className = classes.join(' ');
  if (props) for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className += (el.className ? ' ' : '') + String(v);
    else if (k in el && k !== 'list') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
};

export const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
