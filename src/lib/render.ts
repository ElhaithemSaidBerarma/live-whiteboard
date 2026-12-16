import type { Drawable, Note, Shape, Stroke, Text } from './model'

export interface Camera {
  x: number // world coordinate at the screen's left edge
  y: number
  zoom: number
}
export interface Box {
  x: number
  y: number
  w: number
  h: number
}

export const NOTE_FONT = '"Caveat", "Segoe Print", cursive'
export const TEXT_FONT = '"Manrope", system-ui, sans-serif'

export function bounds(e: Drawable): Box {
  switch (e.type) {
    case 'stroke': {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let i = 0; i < e.points.length; i += 2) {
        x0 = Math.min(x0, e.points[i]); x1 = Math.max(x1, e.points[i])
        y0 = Math.min(y0, e.points[i + 1]); y1 = Math.max(y1, e.points[i + 1])
      }
      const p = e.size / 2
      return { x: x0 - p, y: y0 - p, w: x1 - x0 + 2 * p, h: y1 - y0 + 2 * p }
    }
    case 'text': {
      const lines = e.text.split('\n')
      const w = Math.max(...lines.map((l) => measure(l, e.fontSize, TEXT_FONT, 600)), e.fontSize)
      return { x: e.x, y: e.y, w, h: lines.length * e.fontSize * 1.25 }
    }
    default: {
      const x = Math.min(e.x, e.x + e.w), y = Math.min(e.y, e.y + e.h)
      return { x, y, w: Math.abs(e.w), h: Math.abs(e.h) }
    }
  }
}

let mctx: CanvasRenderingContext2D | null = null
function measure(t: string, size: number, font: string, weight = 400) {
  mctx ??= document.createElement('canvas').getContext('2d')
  if (!mctx) return t.length * size * 0.6
  mctx.font = `${weight} ${size}px ${font}`
  return mctx.measureText(t).width
}

export function unionBounds(els: Drawable[]): Box | null {
  if (!els.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const e of els) {
    const b = bounds(e)
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay
  const l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Topmost element under a world point, with a tolerance in world units. */
export function hitTest(els: Drawable[], x: number, y: number, tol: number): Drawable | null {
  for (let i = els.length - 1; i >= 0; i--) {
    const e = els[i]
    if (e.type === 'stroke') {
      const p = e.points
      if (p.length === 2 && Math.hypot(x - p[0], y - p[1]) <= e.size / 2 + tol) return e
      for (let k = 0; k < p.length - 2; k += 2) if (distToSeg(x, y, p[k], p[k + 1], p[k + 2], p[k + 3]) <= e.size / 2 + tol) return e
    } else if (e.type === 'line' || e.type === 'arrow') {
      if (distToSeg(x, y, e.x, e.y, e.x + e.w, e.y + e.h) <= e.size / 2 + tol) return e
    } else if (e.type === 'ellipse' && !e.fill) {
      const b = bounds(e)
      const rx = b.w / 2, ry = b.h / 2
      const nx = (x - b.x - rx) / (rx || 1), ny = (y - b.y - ry) / (ry || 1)
      const d = Math.abs(Math.hypot(nx, ny) - 1) * Math.min(rx, ry)
      if (d <= e.size / 2 + tol) return e
    } else if (e.type === 'rect' && !e.fill) {
      const b = bounds(e)
      const inOuter = x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol
      const inInner = x > b.x + tol + e.size && x < b.x + b.w - tol - e.size && y > b.y + tol + e.size && y < b.y + b.h - tol - e.size
      if (inOuter && !inInner) return e
    } else {
      const b = bounds(e)
      if (x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol) return e
    }
  }
  return null
}

export function translate<T extends Drawable>(e: T, dx: number, dy: number): T {
  if (e.type === 'stroke') return { ...e, points: e.points.map((n, i) => Math.round((n + (i % 2 ? dy : dx)) * 10) / 10) }
  return { ...e, x: Math.round(((e as Shape).x + dx) * 10) / 10, y: Math.round(((e as Shape).y + dy) * 10) / 10 }
}

function drawStroke(ctx: CanvasRenderingContext2D, e: Stroke) {
  const p = e.points
  ctx.strokeStyle = e.color
  ctx.fillStyle = e.color
  ctx.lineWidth = e.size
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (p.length === 2) {
    ctx.beginPath()
    ctx.arc(p[0], p[1], e.size / 2, 0, Math.PI * 2)
    ctx.fill()
    return
  }
  ctx.beginPath()
  ctx.moveTo(p[0], p[1])
  // Quadratic smoothing through midpoints.
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2
    ctx.quadraticCurveTo(p[i], p[i + 1], mx, my)
  }
  ctx.lineTo(p[p.length - 2], p[p.length - 1])
  ctx.stroke()
}

function drawShape(ctx: CanvasRenderingContext2D, e: Shape) {
  ctx.strokeStyle = e.color
  ctx.lineWidth = e.size
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const b = bounds(e)
  ctx.beginPath()
  if (e.type === 'rect') ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(8, b.w / 4, b.h / 4))
  else if (e.type === 'ellipse') ctx.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2)
  else {
    ctx.moveTo(e.x, e.y)
    ctx.lineTo(e.x + e.w, e.y + e.h)
  }
  if (e.fill && (e.type === 'rect' || e.type === 'ellipse')) {
    ctx.globalAlpha = 0.18
    ctx.fillStyle = e.color
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.stroke()
  if (e.type === 'arrow') {
    const ang = Math.atan2(e.h, e.w)
    const len = Math.max(12, e.size * 3.5)
    const ex = e.x + e.w, ey = e.y + e.h
    ctx.beginPath()
    ctx.moveTo(ex - len * Math.cos(ang - 0.45), ey - len * Math.sin(ang - 0.45))
    ctx.lineTo(ex, ey)
    ctx.lineTo(ex - len * Math.cos(ang + 0.45), ey - len * Math.sin(ang + 0.45))
    ctx.stroke()
  }
}

function drawText(ctx: CanvasRenderingContext2D, e: Text) {
  ctx.fillStyle = e.color
  ctx.font = `600 ${e.fontSize}px ${TEXT_FONT}`
  ctx.textBaseline = 'top'
  e.text.split('\n').forEach((l, i) => ctx.fillText(l, e.x, e.y + i * e.fontSize * 1.25))
}

function wrap(text: string, max: number, ctx: CanvasRenderingContext2D) {
  const out: string[] = []
  for (const para of text.split('\n')) {
    let line = ''
    for (const word of para.split(/(\s+)/)) {
      const test = line + word
      if (ctx.measureText(test).width > max && line.trim()) {
        out.push(line.trimEnd())
        line = word.trimStart()
      } else line = test
    }
    out.push(line)
  }
  return out
}

export function drawNote(ctx: CanvasRenderingContext2D, e: Note, editing = false) {
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,.18)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetY = 5
  ctx.fillStyle = e.color
  ctx.beginPath()
  ctx.roundRect(e.x, e.y, e.w, e.h, 6)
  ctx.fill()
  ctx.restore()
  ctx.fillStyle = 'rgba(0,0,0,.06)'
  ctx.fillRect(e.x, e.y, e.w, 10)
  if (editing) return
  ctx.fillStyle = '#1f1d1a'
  ctx.font = `600 26px ${NOTE_FONT}`
  ctx.textBaseline = 'top'
  const lines = wrap(e.text, e.w - 28, ctx)
  ctx.save()
  ctx.beginPath()
  ctx.rect(e.x, e.y, e.w, e.h)
  ctx.clip()
  lines.forEach((l, i) => ctx.fillText(l, e.x + 14, e.y + 20 + i * 29))
  ctx.restore()
}

export function drawElement(ctx: CanvasRenderingContext2D, e: Drawable, editingId?: string | null) {
  if (e.id === editingId && e.type === 'text') return
  switch (e.type) {
    case 'stroke':
      return drawStroke(ctx, e)
    case 'text':
      return drawText(ctx, e)
    case 'note':
      return drawNote(ctx, e, e.id === editingId)
    default:
      return drawShape(ctx, e)
  }
}

/** The "chalkboard" dot grid in screen space. */
export function drawGrid(ctx: CanvasRenderingContext2D, cam: Camera, w: number, h: number, color: string) {
  let step = 32 * cam.zoom
  while (step < 14) step *= 2
  const ox = -((cam.x * cam.zoom) % step), oy = -((cam.y * cam.zoom) % step)
  ctx.fillStyle = color
  for (let x = ox; x < w; x += step) for (let y = oy; y < h; y += step) ctx.fillRect(x - 0.75, y - 0.75, 1.5, 1.5)
}

export function render(ctx: CanvasRenderingContext2D, opts: { w: number; h: number; dpr: number; cam: Camera; els: Drawable[]; drafts: Drawable[]; selected: Set<string>; editingId: string | null; grid: string; accent: string }) {
  const { w, h, dpr, cam } = opts
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  drawGrid(ctx, cam, w, h, opts.grid)
  ctx.setTransform(dpr * cam.zoom, 0, 0, dpr * cam.zoom, -cam.x * cam.zoom * dpr, -cam.y * cam.zoom * dpr)
  for (const e of opts.els) drawElement(ctx, e, opts.editingId)
  for (const e of opts.drafts) drawElement(ctx, e)
  ctx.lineWidth = 1.5 / cam.zoom
  ctx.strokeStyle = opts.accent
  ctx.setLineDash([5 / cam.zoom, 4 / cam.zoom])
  for (const e of opts.els) {
    if (!opts.selected.has(e.id)) continue
    const b = bounds(e)
    const p = 6 / cam.zoom
    ctx.strokeRect(b.x - p, b.y - p, b.w + 2 * p, b.h + 2 * p)
  }
  ctx.setLineDash([])
}

/** Renders the board's content to a PNG blob at 2×, on white, fitted to the content. */
export async function exportPng(els: Drawable[]): Promise<Blob | null> {
  const b = unionBounds(els)
  if (!b) return null
  await Promise.all([document.fonts.load(`600 26px ${NOTE_FONT}`), document.fonts.load(`600 20px ${TEXT_FONT}`)]).catch(() => undefined)
  const pad = 48, scale = 2
  const W = Math.min(8000, Math.ceil((b.w + pad * 2) * scale)), H = Math.min(8000, Math.ceil((b.h + pad * 2) * scale))
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  const s = Math.min(scale, W / (b.w + pad * 2), H / (b.h + pad * 2))
  ctx.setTransform(s, 0, 0, s, (pad - b.x) * s, (pad - b.y) * s)
  for (const e of els) drawElement(ctx, e)
  return new Promise((res) => c.toBlob(res, 'image/png'))
}
