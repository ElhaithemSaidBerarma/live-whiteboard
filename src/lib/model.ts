/**
 * Board model: a map of elements, each replaced wholesale by last-writer-wins on (v, by).
 * Every op carries the *full* element, so ops can arrive in any order, any number of times,
 * through any transport and the board still converges. Deletes are tombstones.
 */
export type Tool = 'select' | 'hand' | 'pen' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'text' | 'note' | 'eraser'
export type ShapeType = 'rect' | 'ellipse' | 'line' | 'arrow'

interface Base {
  id: string
  /** Lamport timestamp of the last write. */
  v: number
  /** Client id of the last writer (tie-breaker). */
  by: string
  /** Stacking order: fixed at creation. */
  z: number
  deleted?: boolean
}
export interface Stroke extends Base {
  type: 'stroke'
  points: number[] // flat [x0, y0, x1, y1, …] in world coordinates
  color: string
  size: number
}
export interface Shape extends Base {
  type: ShapeType
  x: number
  y: number
  w: number // for line/arrow: end = (x + w, y + h)
  h: number
  color: string
  size: number
  fill: boolean
}
export interface Text extends Base {
  type: 'text'
  x: number
  y: number
  text: string
  color: string
  fontSize: number
}
export interface Note extends Base {
  type: 'note'
  x: number
  y: number
  w: number
  h: number
  text: string
  color: string
}
export interface Meta extends Base {
  type: 'meta'
  name: string
}
export type Element = Stroke | Shape | Text | Note | Meta
export type Drawable = Exclude<Element, Meta>

export interface Op {
  opId: string
  el: Element
}

export const META_ID = '__meta'

export const newer = (a: Pick<Base, 'v' | 'by'>, b: Pick<Base, 'v' | 'by'> | undefined) => !b || a.v > b.v || (a.v === b.v && a.by > b.by)

export const uid = (n = 10) => {
  const a = crypto.getRandomValues(new Uint8Array(n))
  return Array.from(a, (x) => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('')
}

export const round1 = (n: number) => Math.round(n * 10) / 10

/** Basic structural validation for elements that come from storage or from peers. */
export function isElement(v: unknown): v is Element {
  if (!v || typeof v !== 'object') return false
  const e = v as Record<string, unknown>
  if (typeof e.id !== 'string' || e.id.length > 40 || typeof e.v !== 'number' || typeof e.by !== 'string' || typeof e.z !== 'number') return false
  const num = (k: string) => typeof e[k] === 'number' && Number.isFinite(e[k])
  const str = (k: string, max = 5000) => typeof e[k] === 'string' && (e[k] as string).length <= max
  switch (e.type) {
    case 'stroke':
      return Array.isArray(e.points) && e.points.length <= 40000 && e.points.every((n) => typeof n === 'number' && Number.isFinite(n)) && str('color', 30) && num('size')
    case 'rect':
    case 'ellipse':
    case 'line':
    case 'arrow':
      return num('x') && num('y') && num('w') && num('h') && str('color', 30) && num('size')
    case 'text':
      return num('x') && num('y') && str('text') && str('color', 30) && num('fontSize')
    case 'note':
      return num('x') && num('y') && num('w') && num('h') && str('text') && str('color', 30)
    case 'meta':
      return str('name', 80)
    default:
      return false
  }
}

export class BoardDoc {
  els = new Map<string, Element>()
  clock = 0
  private seen = new Set<string>()
  private counter = 0
  readonly clientId: string
  listeners = new Set<() => void>()

  constructor(clientId: string, initial: Element[] = []) {
    this.clientId = clientId
    for (const e of initial) this.merge(e)
  }

  get name() {
    const m = this.els.get(META_ID)
    return m && m.type === 'meta' ? m.name : 'Untitled board'
  }

  drawables(): Drawable[] {
    const out: Drawable[] = []
    for (const e of this.els.values()) if (!e.deleted && e.type !== 'meta') out.push(e)
    return out.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1))
  }

  /** Merge one element using LWW. Returns true if the board changed. */
  merge(el: Element): boolean {
    if (!isElement(el)) return false
    this.clock = Math.max(this.clock, el.v, el.z)
    const cur = this.els.get(el.id)
    if (!newer(el, cur)) return false
    this.els.set(el.id, el)
    return true
  }

  /** Apply an op from anywhere. Returns false if it was a duplicate or stale. */
  applyOp(op: Op): boolean {
    if (!op || typeof op.opId !== 'string' || this.seen.has(op.opId)) return false
    this.seen.add(op.opId)
    if (this.seen.size > 20000) this.seen = new Set([...this.seen].slice(-10000))
    const changed = this.merge(op.el)
    if (changed) this.emit()
    return changed
  }

  mergeSnapshot(els: unknown): Element[] {
    if (!Array.isArray(els)) return []
    const changed: Element[] = []
    for (const e of els.slice(0, 20000)) if (this.merge(e as Element)) changed.push(e as Element)
    if (changed.length) this.emit()
    return changed
  }

  /** Stamp an element as a fresh local write and produce the op to broadcast. */
  local(el: Element): Op {
    this.clock += 1
    const stamped = { ...el, v: this.clock, by: this.clientId } as Element
    const op = { opId: `${this.clientId}:${++this.counter}`, el: stamped }
    this.applyOp(op)
    return op
  }

  nextZ() {
    this.clock += 1
    return this.clock
  }

  snapshot(): Element[] {
    return [...this.els.values()]
  }

  emit() {
    for (const l of this.listeners) l()
  }
}

/** Per-user undo: entries hold before/after states; undo writes `before` again as a new op. */
export class History {
  private undoStack: { before: Element | null; after: Element }[][] = []
  private redoStack: { before: Element | null; after: Element }[][] = []

  push(entries: { before: Element | null; after: Element }[]) {
    if (!entries.length) return
    this.undoStack.push(entries)
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
  }
  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }
  /** Returns the elements to write (caller stamps them via doc.local). */
  undo(): Element[] {
    const e = this.undoStack.pop()
    if (!e) return []
    this.redoStack.push(e)
    return e.map(({ before, after }) => (before ? { ...before } : ({ ...after, deleted: true } as Element)))
  }
  redo(): Element[] {
    const e = this.redoStack.pop()
    if (!e) return []
    this.undoStack.push(e)
    return e.map(({ after }) => ({ ...after }))
  }
}
