import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button, IconButton, I, Modal, Svg, useToast } from '../components/ui'
import { isRoomId, loadBoard, loadMe, PEOPLE_COLORS, saveBoard, saveMe, type Me } from '../lib/boards'
import { BoardDoc, History, META_ID, round1, uid, type Drawable, type Element, type Note, type Shape, type ShapeType, type Stroke, type Text, type Tool } from '../lib/model'
import { Room, type Msg, type P2PStatus, type Presence } from '../lib/net'
import { bounds, exportPng, hitTest, NOTE_FONT, render, TEXT_FONT, translate, unionBounds, type Camera } from '../lib/render'

const INKS = ['#1F1D1A', '#E03131', '#E8590C', '#F08C00', '#2F9E44', '#1C7ED6', '#5F3DC4', '#C2255C']
const NOTE_COLORS = ['#FFE58F', '#B7EB8F', '#ADC6FF', '#FFADD2', '#FFD8BF']
const SIZES = [2, 4, 8]
const P2P_KEY = 'tableau:p2p'

const P = (d: ReactNode) => <Svg className="h-[18px] w-[18px]">{d}</Svg>
const TOOL_ICONS: Record<Tool, ReactNode> = {
  select: P(<path d="M5 3l14 8-6 1.5L10 19z" />),
  hand: P(<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-6.5v-1a1.5 1.5 0 0 1 3 0V12m0-5.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L3 15.5a1.6 1.6 0 0 1 2.6-1.8L8 16" />),
  pen: P(<path d="M4 20l3.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10zM13.5 7l3 3" />),
  rect: P(<rect x="4" y="5" width="16" height="14" rx="2" />),
  ellipse: P(<ellipse cx="12" cy="12" rx="8.5" ry="7" />),
  line: P(<path d="M5 19L19 5" />),
  arrow: P(<path d="M5 19L19 5M10 5h9v9" />),
  text: P(<path d="M5 6V4h14v2M12 4v16M9 20h6" />),
  note: P(<path d="M5 4h14v10l-6 6H5zM13 20v-6h6" />),
  eraser: P(<path d="M8 20h12M5.5 14.5l8-8a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8z" />),
}
const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'select', label: 'Select & move', key: 'V' },
  { id: 'hand', label: 'Pan', key: 'H' },
  { id: 'pen', label: 'Pen', key: 'P' },
  { id: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'ellipse', label: 'Ellipse', key: 'O' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'arrow', label: 'Arrow', key: 'A' },
  { id: 'text', label: 'Text', key: 'T' },
  { id: 'note', label: 'Sticky note', key: 'N' },
  { id: 'eraser', label: 'Eraser', key: 'E' },
]

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; cam: Camera }
  | { kind: 'pen'; el: Stroke }
  | { kind: 'shape'; el: Shape; ox: number; oy: number }
  | { kind: 'move'; sx: number; sy: number; originals: Drawable[]; moved: Drawable[] }
  | { kind: 'marquee'; sx: number; sy: number; x: number; y: number }
  | { kind: 'erase'; removed: Drawable[] }
  | { kind: 'pinch'; d0: number; cam: Camera; cx: number; cy: number }

interface Remote extends Presence {
  last: number
  x?: number
  y?: number
  moved?: number
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

export function Board() {
  const { id = '' } = useParams()
  if (!isRoomId(id))
    return (
      <main className="grid min-h-dvh place-items-center p-6 text-center">
        <div>
          <h1 className="text-2xl font-bold">This room link isn’t valid</h1>
          <p className="mt-2 text-muted">Check that the whole link was copied.</p>
          <Link to="/" className="mt-5 inline-flex h-10 items-center rounded-xl bg-primary px-4 font-semibold text-on-primary">
            Back to my boards
          </Link>
        </div>
      </main>
    )
  return <BoardView key={id} boardId={id} />
}

function BoardView({ boardId }: { boardId: string }) {
  const toast = useToast()
  const nav = useNavigate()
  const [me, setMe] = useState<Me>(loadMe)
  const clientId = useMemo(() => uid(10), [])
  const [initial] = useState(() => loadBoard(boardId))
  const doc = useMemo(() => new BoardDoc(clientId, initial.els), [clientId, initial])
  const history = useMemo(() => new History(), [])
  const room = useMemo(() => new Room(boardId), [boardId])

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const cam = useRef<Camera>({ x: -80, y: -80, zoom: 1 })
  const [camState, setCamState] = useState<Camera>(cam.current)
  const size = useRef({ w: 0, h: 0, dpr: 1 })
  const gesture = useRef<Gesture | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const drafts = useRef(new Map<string, { el: Element; by: string }>())
  const frame = useRef(0)
  const spaceDown = useRef(false)

  const [tool, setTool] = useState<Tool>('pen')
  const [color, setColor] = useState(INKS[0])
  const [stroke, setStroke] = useState(SIZES[1])
  const [fill, setFill] = useState(false)
  const [noteColor, setNoteColor] = useState(NOTE_COLORS[0])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const [editing, setEditing] = useState<{ id: string; created: boolean } | null>(null)
  const [editText, setEditText] = useState('')
  const openEditor = (id: string, created: boolean, text: string) => {
    setEditText(text)
    setEditing({ id, created })
  }
  const [, setTick] = useState(0)
  const [remotes, setRemotes] = useState<Map<string, Remote>>(new Map())
  const [status, setStatus] = useState<{ s: P2PStatus; peers: number }>({ s: 'off', peers: 0 })
  const [p2p, setP2p] = useState(() => {
    try {
      return localStorage.getItem(P2P_KEY) !== 'off'
    } catch {
      return true
    }
  })
  const [shareOpen, setShareOpen] = useState(false)
  const [meOpen, setMeOpen] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [announce, setAnnounce] = useState('')
  const [nameDraft, setNameDraft] = useState(doc.name)

  /* ---------------------------------------------------------------- render loop */
  const invalidate = useCallback(() => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const c = canvasRef.current
      const ctx = c?.getContext('2d')
      if (!c || !ctx) return
      const g = gesture.current
      let els = doc.drawables()
      const extra: Drawable[] = []
      if (g?.kind === 'move') {
        const ids = new Set(g.moved.map((e) => e.id))
        els = els.filter((e) => !ids.has(e.id))
        extra.push(...g.moved)
      }
      if (g?.kind === 'erase') {
        const ids = new Set(g.removed.map((e) => e.id))
        els = els.filter((e) => !ids.has(e.id))
      }
      if (g?.kind === 'pen') extra.push(g.el)
      if (g?.kind === 'shape') extra.push(g.el)
      for (const d of drafts.current.values()) {
        if (d.el.type === 'meta' || d.el.deleted) continue
        els = els.filter((e) => e.id !== d.el.id)
        extra.push(d.el)
      }
      const { w, h, dpr } = size.current
      render(ctx, { w, h, dpr, cam: cam.current, els, drafts: extra, selected: selectedRef.current, editingId: editingRef.current, grid: 'rgba(29,31,36,.16)', accent: '#3451D1' })
      if (g?.kind === 'marquee') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.fillStyle = 'rgba(52,81,209,.08)'
        ctx.strokeStyle = '#3451D1'
        ctx.lineWidth = 1
        const x = Math.min(g.sx, g.x), y = Math.min(g.sy, g.y)
        ctx.fillRect(x, y, Math.abs(g.x - g.sx), Math.abs(g.y - g.sy))
        ctx.strokeRect(x, y, Math.abs(g.x - g.sx), Math.abs(g.y - g.sy))
      }
    })
  }, [doc])
  const editingRef = useRef<string | null>(null)
  editingRef.current = editing?.id ?? null

  useEffect(invalidate, [selected, editing, invalidate])

  useLayoutEffect(() => {
    const wrap = wrapRef.current, c = canvasRef.current
    if (!wrap || !c) return
    const ro = new ResizeObserver(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      const w = wrap.clientWidth, h = wrap.clientHeight
      size.current = { w, h, dpr }
      c.width = Math.round(w * dpr)
      c.height = Math.round(h * dpr)
      invalidate()
    })
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [invalidate])

  // Fit the existing content on first open.
  useLayoutEffect(() => {
    const b = unionBounds(doc.drawables())
    const wrap = wrapRef.current
    if (!b || !wrap) return
    const w = wrap.clientWidth, h = wrap.clientHeight
    const zoom = Math.max(0.2, Math.min(1, (w - 80) / b.w, (h - 200) / b.h))
    setCam({ zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setCam = (c: Camera) => {
    cam.current = c
    setCamState(c)
    invalidate()
  }

  /* ---------------------------------------------------------------- persistence */
  const saveTimer = useRef(0)
  const scheduleSave = useCallback(() => {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const els = doc.snapshot()
      if (!els.some((e) => !e.deleted)) return
      setSaveFailed(!saveBoard(boardId, doc.name, els))
    }, 350)
  }, [doc, boardId])

  useEffect(() => {
    const l = () => {
      invalidate()
      scheduleSave()
      setTick((t) => t + 1)
    }
    doc.listeners.add(l)
    return () => {
      doc.listeners.delete(l)
    }
  }, [doc, invalidate, scheduleSave])

  useEffect(() => {
    if (initial.recovered) toast('Part of this board was unreadable and was skipped.', 'error')
    if (!doc.els.has(META_ID)) commit([{ id: META_ID, type: 'meta', name: 'Untitled board', v: 0, by: clientId, z: 0 }], false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const flush = () => saveBoard(boardId, doc.name, doc.snapshot())
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.clearTimeout(saveTimer.current)
      if (doc.snapshot().some((e) => !e.deleted && e.type !== 'meta')) flush()
    }
  }, [doc, boardId])

  /* ---------------------------------------------------------------- local writes */
  /** Stamp, apply and broadcast; optionally record one undo step. */
  const commit = useCallback(
    (els: Element[], record = true) => {
      const entries: { before: Element | null; after: Element }[] = []
      for (const el of els) {
        const before = doc.els.get(el.id) ?? null
        const op = doc.local(el)
        entries.push({ before, after: op.el })
        room.send({ t: 'op', op })
      }
      if (record) history.push(entries)
      setTick((t) => t + 1)
    },
    [doc, room, history],
  )

  const undo = () => {
    const els = history.undo()
    if (els.length) commit(els, false)
    setSelected(new Set())
  }
  const redo = () => {
    const els = history.redo()
    if (els.length) commit(els, false)
  }

  /* ---------------------------------------------------------------- networking */
  const meRef = useRef(me)
  meRef.current = me
  const presence = useCallback((): Presence => ({ id: clientId, name: meRef.current.name, color: meRef.current.color }), [clientId])

  useEffect(() => {
    room.onMessage = (m: Msg) => {
      switch (m.t) {
        case 'op':
          drafts.current.delete(m.op?.el?.id)
          doc.applyOp(m.op)
          invalidate()
          break
        case 'snap':
          doc.mergeSnapshot(m.els)
          break
        case 'hello':
          room.send({ t: 'snap', els: doc.snapshot() })
          room.send({ t: 'presence', p: presence() })
          upsertRemote(m.p, true)
          break
        case 'presence':
          upsertRemote(m.p, false)
          break
        case 'cursor':
          setRemotes((r) => {
            const cur = r.get(m.id)
            if (!cur || typeof m.x !== 'number' || typeof m.y !== 'number') return r
            const n = new Map(r)
            n.set(m.id, { ...cur, x: m.x, y: m.y, moved: Date.now(), last: Date.now() })
            return n
          })
          break
        case 'draft':
          if (m.el) drafts.current.set(m.id, { el: m.el, by: m.el.by })
          else drafts.current.delete(m.id)
          invalidate()
          break
        case 'bye':
          setRemotes((r) => {
            const left = r.get(m.id)
            if (!left) return r
            setAnnounce(`${left.name} left`)
            const n = new Map(r)
            n.delete(m.id)
            return n
          })
          for (const [k, d] of drafts.current) if (d.by === m.id) drafts.current.delete(k)
          invalidate()
          break
      }
    }
    function upsertRemote(p: Presence, hello: boolean) {
      if (!p || typeof p.id !== 'string' || p.id === clientId) return
      const safe = { id: p.id.slice(0, 20), name: String(p.name ?? 'Guest').slice(0, 24), color: PEOPLE_COLORS.includes(p.color) ? p.color : '#5E636D' }
      setRemotes((r) => {
        const n = new Map(r)
        const cur = n.get(safe.id)
        if (!cur) setAnnounce(`${safe.name} joined`)
        n.set(safe.id, { ...cur, ...safe, last: Date.now() })
        return n
      })
      void hello
    }
    room.onLink = (send) => {
      send({ t: 'snap', els: doc.snapshot() })
      send({ t: 'presence', p: presence() })
      send({ t: 'hello', p: presence() })
    }
    room.onStatus = (s, peers) => setStatus({ s, peers })
    room.send({ t: 'hello', p: presence() })
    const beat = window.setInterval(() => room.send({ t: 'presence', p: presence() }), 3000)
    const prune = window.setInterval(() => {
      setRemotes((r) => {
        const now = Date.now()
        let changed = false
        const n = new Map(r)
        for (const [k, v] of n)
          if (now - v.last > 10000) {
            n.delete(k)
            changed = true
          }
        return changed ? n : r
      })
    }, 2000)
    const bye = () => room.send({ t: 'bye', id: clientId })
    window.addEventListener('pagehide', bye)
    // Restored from the back/forward cache: the P2P link was torn down on pagehide, so start fresh.
    const show = (e: PageTransitionEvent) => e.persisted && location.reload()
    window.addEventListener('pageshow', show)
    return () => {
      window.clearInterval(beat)
      window.clearInterval(prune)
      window.removeEventListener('pagehide', bye)
      window.removeEventListener('pageshow', show)
      bye()
      room.destroy()
    }
  }, [room, doc, clientId, presence, invalidate])

  useEffect(() => {
    // Connect after the board has painted: loading PeerJS and opening sockets is not urgent.
    if (p2p) {
      // PeerJS runs WebRTC feature detection on load (a long task on slow phones), so start it on the
      // first interaction, or after a short idle delay, rather than in the middle of the first paint.
      const events = ['pointerdown', 'pointermove', 'keydown', 'touchstart'] as const
      const start = () => {
        window.clearTimeout(t)
        events.forEach((ev) => window.removeEventListener(ev, start))
        room.setP2P(true)
      }
      const t = window.setTimeout(start, 3000)
      events.forEach((ev) => window.addEventListener(ev, start, { once: true, passive: true }))
      persist()
      return () => {
        window.clearTimeout(t)
        events.forEach((ev) => window.removeEventListener(ev, start))
      }
    }
    room.setP2P(false)
    persist()
    function persist() {
      try {
        localStorage.setItem(P2P_KEY, p2p ? 'on' : 'off')
      } catch {
        /* ignore */
      }
    }
  }, [p2p, room])

  useEffect(() => {
    room.send({ t: 'presence', p: presence() })
    saveMe(me)
  }, [me, room, presence])

  const lastCursor = useRef(0)
  const lastDraft = useRef(0)
  const sendCursor = (x: number, y: number) => {
    const now = performance.now()
    if (now - lastCursor.current < 33) return
    lastCursor.current = now
    room.send({ t: 'cursor', id: clientId, x: round1(x), y: round1(y) })
  }
  const sendDraft = (el: Element | null, id: string, force = false) => {
    const now = performance.now()
    if (!force && now - lastDraft.current < 40) return
    lastDraft.current = now
    room.send({ t: 'draft', id, el: el ? { ...el, by: clientId } : null })
  }

  /* ---------------------------------------------------------------- pointer input */
  const toWorld = (sx: number, sy: number) => ({ x: cam.current.x + sx / cam.current.zoom, y: cam.current.y + sy / cam.current.zoom })
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { sx: e.clientX - r.left, sy: e.clientY - r.top }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (editing) {
      // Clicking away saves the text; this click only closes the editor.
      e.preventDefault()
      closeEditor()
      return
    }
    canvasRef.current?.setPointerCapture(e.pointerId)
    const { sx, sy } = local(e)
    pointers.current.set(e.pointerId, { x: sx, y: sy })
    if (pointers.current.size === 2) {
      // Second finger: switch to pinch-zoom, abandoning any stroke in progress.
      const [a, b] = [...pointers.current.values()]
      if (gesture.current?.kind === 'pen' || gesture.current?.kind === 'shape') sendDraft(null, gesture.current.el.id, true)
      gesture.current = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), cam: { ...cam.current }, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
      invalidate()
      return
    }
    const w = toWorld(sx, sy)
    const t = e.button === 1 || spaceDown.current ? 'hand' : tool
    // Keep the browser from moving focus to the canvas, which would instantly blur a new text editor.
    if (t === 'text' || t === 'note') e.preventDefault()
    const z = doc.nextZ()
    switch (t) {
      case 'hand':
        gesture.current = { kind: 'pan', sx, sy, cam: { ...cam.current } }
        break
      case 'pen':
        gesture.current = { kind: 'pen', el: { id: uid(), type: 'stroke', points: [round1(w.x), round1(w.y)], color, size: stroke, v: 0, by: clientId, z } }
        break
      case 'rect':
      case 'ellipse':
      case 'line':
      case 'arrow':
        gesture.current = { kind: 'shape', ox: w.x, oy: w.y, el: { id: uid(), type: t as ShapeType, x: round1(w.x), y: round1(w.y), w: 0, h: 0, color, size: stroke, fill: fill && (t === 'rect' || t === 'ellipse'), v: 0, by: clientId, z } }
        break
      case 'text': {
        const hit = hitTest(doc.drawables(), w.x, w.y, 4 / cam.current.zoom)
        if (hit?.type === 'text') {
          openEditor(hit.id, false, hit.text)
          return
        }
        const el: Text = { id: uid(), type: 'text', x: round1(w.x), y: round1(w.y - 14), text: '', color, fontSize: 24, v: 0, by: clientId, z }
        doc.merge({ ...el, v: 0 })
        openEditor(el.id, true, '')
        return
      }
      case 'note': {
        const hit = hitTest(doc.drawables(), w.x, w.y, 2)
        if (hit?.type === 'note') {
          openEditor(hit.id, false, hit.text)
          return
        }
        const el: Note = { id: uid(), type: 'note', x: round1(w.x - 110), y: round1(w.y - 90), w: 220, h: 180, text: '', color: noteColor, v: 0, by: clientId, z }
        commit([el])
        openEditor(el.id, true, '')
        setTool('select')
        setSelected(new Set([el.id]))
        return
      }
      case 'eraser': {
        gesture.current = { kind: 'erase', removed: [] }
        eraseAt(w.x, w.y)
        break
      }
      case 'select': {
        const hit = hitTest(doc.drawables(), w.x, w.y, 6 / cam.current.zoom)
        if (hit) {
          let sel = selected
          if (e.shiftKey) {
            sel = new Set(selected)
            if (sel.has(hit.id)) sel.delete(hit.id)
            else sel.add(hit.id)
          } else if (!selected.has(hit.id)) sel = new Set([hit.id])
          setSelected(sel)
          const originals = doc.drawables().filter((d) => sel.has(d.id))
          gesture.current = { kind: 'move', sx: w.x, sy: w.y, originals, moved: originals }
        } else {
          if (!e.shiftKey) setSelected(new Set())
          gesture.current = { kind: 'marquee', sx, sy, x: sx, y: sy }
        }
        break
      }
    }
    invalidate()
  }

  const eraseAt = (x: number, y: number) => {
    const g = gesture.current
    if (g?.kind !== 'erase') return
    const ids = new Set(g.removed.map((r) => r.id))
    const hit = hitTest(doc.drawables().filter((d) => !ids.has(d.id)), x, y, 6 / cam.current.zoom)
    if (hit) g.removed.push(hit)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy } = local(e)
    const w = toWorld(sx, sy)
    sendCursor(w.x, w.y)
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: sx, y: sy })
    const g = gesture.current
    if (!g) return
    switch (g.kind) {
      case 'pinch': {
        const [a, b] = [...pointers.current.values()]
        if (!a || !b) return
        const d = Math.hypot(a.x - b.x, a.y - b.y)
        const zoom = Math.max(0.15, Math.min(4, g.cam.zoom * (d / (g.d0 || 1))))
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
        const wx = g.cam.x + g.cx / g.cam.zoom, wy = g.cam.y + g.cy / g.cam.zoom
        setCam({ zoom, x: wx - mx / zoom, y: wy - my / zoom })
        return
      }
      case 'pan':
        setCam({ ...g.cam, x: g.cam.x - (sx - g.sx) / g.cam.zoom, y: g.cam.y - (sy - g.sy) / g.cam.zoom })
        return
      case 'pen': {
        const p = g.el.points
        const lx = p[p.length - 2], ly = p[p.length - 1]
        if (Math.hypot(w.x - lx, w.y - ly) < 1.5 / cam.current.zoom) return
        g.el = { ...g.el, points: [...p, round1(w.x), round1(w.y)] }
        sendDraft(g.el, g.el.id)
        break
      }
      case 'shape': {
        let dx = w.x - g.ox, dy = w.y - g.oy
        if (e.shiftKey) {
          if (g.el.type === 'line' || g.el.type === 'arrow') {
            const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
            const len = Math.hypot(dx, dy)
            dx = Math.cos(ang) * len
            dy = Math.sin(ang) * len
          } else {
            const s = Math.max(Math.abs(dx), Math.abs(dy))
            dx = Math.sign(dx || 1) * s
            dy = Math.sign(dy || 1) * s
          }
        }
        g.el = { ...g.el, w: round1(dx), h: round1(dy) }
        sendDraft(g.el, g.el.id)
        break
      }
      case 'move': {
        const dx = w.x - g.sx, dy = w.y - g.sy
        g.moved = g.originals.map((o) => translate(o, dx, dy))
        for (const m of g.moved) sendDraft(m, m.id, g.moved.length > 1)
        break
      }
      case 'marquee':
        g.x = sx
        g.y = sy
        break
      case 'erase':
        eraseAt(w.x, w.y)
        break
    }
    invalidate()
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    if (g?.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null
      return
    }
    gesture.current = null
    if (!g) return
    switch (g.kind) {
      case 'pen':
        commit([g.el])
        sendDraft(null, g.el.id, true)
        break
      case 'shape':
        if (Math.hypot(g.el.w, g.el.h) * cam.current.zoom > 4) commit([g.el])
        sendDraft(null, g.el.id, true)
        break
      case 'move': {
        const moved = g.moved.filter((m, i) => m !== g.originals[i])
        if (moved.length) commit(moved)
        for (const m of g.moved) sendDraft(null, m.id, true)
        break
      }
      case 'marquee': {
        const a = toWorld(Math.min(g.sx, g.x), Math.min(g.sy, g.y))
        const b = toWorld(Math.max(g.sx, g.x), Math.max(g.sy, g.y))
        if (b.x - a.x > 2 || b.y - a.y > 2) {
          const hits = doc.drawables().filter((d) => {
            const bb = bounds(d)
            return bb.x < b.x && bb.x + bb.w > a.x && bb.y < b.y && bb.y + bb.h > a.y
          })
          setSelected((s) => new Set([...(e.shiftKey ? s : []), ...hits.map((h) => h.id)]))
        }
        break
      }
      case 'erase':
        if (g.removed.length) commit(g.removed.map((r) => ({ ...r, deleted: true }) as Element))
        break
    }
    invalidate()
  }

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { sx, sy } = local(e)
    const w = toWorld(sx, sy)
    const hit = hitTest(doc.drawables(), w.x, w.y, 6 / cam.current.zoom)
    if (hit?.type === 'text' || hit?.type === 'note') openEditor(hit.id, false, hit.text)
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const { sx, sy } = local(e)
    const c = cam.current
    if (e.ctrlKey || e.metaKey) {
      const zoom = Math.max(0.15, Math.min(4, c.zoom * Math.exp(-e.deltaY * 0.0025)))
      const wx = c.x + sx / c.zoom, wy = c.y + sy / c.zoom
      setCam({ zoom, x: wx - sx / zoom, y: wy - sy / zoom })
    } else setCam({ ...c, x: c.x + e.deltaX / c.zoom, y: c.y + e.deltaY / c.zoom })
  }
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const h = (e: WheelEvent) => onWheel(e)
    c.addEventListener('wheel', h, { passive: false })
    return () => c.removeEventListener('wheel', h)
  })

  const zoomBy = (f: number) => {
    const c = cam.current
    const { w, h } = size.current
    const zoom = Math.max(0.15, Math.min(4, c.zoom * f))
    const wx = c.x + w / 2 / c.zoom, wy = c.y + h / 2 / c.zoom
    setCam({ zoom, x: wx - w / 2 / zoom, y: wy - h / 2 / zoom })
  }
  const fit = () => {
    const b = unionBounds(doc.drawables())
    const { w, h } = size.current
    if (!b) return setCam({ x: -w / 2, y: -h / 2, zoom: 1 })
    const zoom = Math.max(0.15, Math.min(2, (w - 80) / b.w, (h - 220) / b.h))
    setCam({ zoom, x: b.x + b.w / 2 - w / 2 / zoom, y: b.y + b.h / 2 - h / 2 / zoom })
  }

  /* ---------------------------------------------------------------- selection actions */
  const selectedEls = () => doc.drawables().filter((d) => selected.has(d.id))
  const deleteSelected = () => {
    const els = selectedEls()
    if (!els.length) return
    commit(els.map((e) => ({ ...e, deleted: true }) as Element))
    setSelected(new Set())
  }
  const recolor = (c: string) => {
    setColor(c)
    const els = selectedEls().filter((e) => e.type !== 'note')
    if (els.length) commit(els.map((e) => ({ ...e, color: c }) as Element))
  }
  const restroke = (s: number) => {
    setStroke(s)
    const els = selectedEls().filter((e) => e.type === 'stroke' || 'size' in e)
    if (els.length) commit(els.map((e) => ({ ...e, size: s }) as Element))
  }
  const renote = (c: string) => {
    setNoteColor(c)
    const els = selectedEls().filter((e) => e.type === 'note')
    if (els.length) commit(els.map((e) => ({ ...e, color: c }) as Element))
  }
  const nudge = (dx: number, dy: number) => {
    const els = selectedEls()
    if (els.length) commit(els.map((e) => translate(e, dx, dy)))
  }

  /* ---------------------------------------------------------------- keyboard */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable], [role="dialog"]')) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        setTool('select')
        setSelected(new Set(doc.drawables().map((d) => d.id)))
        return
      }
      if (mod) return
      if (e.key === ' ' && !spaceDown.current) {
        spaceDown.current = true
        if (t === document.body || t === canvasRef.current) e.preventDefault()
        return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') return deleteSelected()
      if (e.key === 'Escape') return setSelected(new Set())
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
      if (arrows[e.key] && selected.size) {
        e.preventDefault()
        const step = e.shiftKey ? 50 : 10
        return nudge(arrows[e.key][0] * step, arrows[e.key][1] * step)
      }
      if (t.closest('button, a, select')) return
      const tl = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase())
      if (tl) setTool(tl.id)
      if (e.key === '+' || e.key === '=') zoomBy(1.2)
      if (e.key === '-') zoomBy(1 / 1.2)
      if (e.key === '0') fit()
    }
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') spaceDown.current = false
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  })

  /* ---------------------------------------------------------------- text editing overlay */
  const editEl = editing ? (doc.els.get(editing.id) as Text | Note | undefined) : undefined

  const editTimer = useRef(0)
  const onEditChange = (v: string) => {
    setEditText(v)
    if (!editEl || (editing?.created && editEl.type === 'text')) return
    window.clearTimeout(editTimer.current)
    editTimer.current = window.setTimeout(() => commit([{ ...editEl, text: v }], false), 300)
  }
  const openedAt = useRef(0)
  useEffect(() => {
    if (editing) openedAt.current = performance.now()
  }, [editing])
  const closedRef = useRef<string | null>(null)
  const closeEditor = () => {
    window.clearTimeout(editTimer.current)
    if (!editing || !editEl) return setEditing(null)
    // Blur and an outside click can both close the same editor: commit only once.
    if (closedRef.current === editing.id + ':' + openedAt.current) return
    closedRef.current = editing.id + ':' + openedAt.current
    const text = editText.replace(/\s+$/, '')
    if (editEl.type === 'text') {
      if (editing.created) {
        // The placeholder was never broadcast: drop it so undo removes the text entirely.
        doc.els.delete(editEl.id)
        if (text) commit([{ ...editEl, text }])
      } else if (!text) commit([{ ...editEl, deleted: true }])
      else if (text !== editEl.text) commit([{ ...editEl, text }])
    } else if (text !== editEl.text) commit([{ ...editEl, text }])
    setEditing(null)
    invalidate()
  }

  /* ---------------------------------------------------------------- actions */
  const exportImage = async () => {
    const blob = await exportPng(doc.drawables())
    if (!blob) return toast('The board is empty: nothing to export.', 'error')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${doc.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'board'}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  const roomUrl = `${location.origin}${location.pathname}#/b/${boardId}`
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(roomUrl)
      toast('Room link copied')
    } catch {
      window.prompt('Copy the room link:', roomUrl)
    }
  }
  const rename = (v: string) => {
    const name = v.trim().slice(0, 80) || 'Untitled board'
    const meta = doc.els.get(META_ID)
    if (meta?.type === 'meta' && meta.name !== name) commit([{ ...meta, name }], false)
    setNameDraft(name)
  }
  useEffect(() => setNameDraft(doc.name), [doc.name])

  const people = [...remotes.values()]
  const count = doc.drawables().length
  const showProps = ['pen', 'rect', 'ellipse', 'line', 'arrow', 'text', 'note'].includes(tool) || selected.size > 0
  const selTypes = new Set(selectedEls().map((e) => e.type))
  const noteMode = tool === 'note' || (selected.size > 0 && [...selTypes].every((t) => t === 'note'))
  const statusLabel = !p2p ? 'Tabs only' : status.s === 'host' || status.s === 'guest' ? `P2P · ${status.peers} ${status.peers === 1 ? 'link' : 'links'}` : status.s === 'offline' ? 'Offline' : 'Connecting…'
  const live = p2p && (status.s === 'host' || status.s === 'guest')
  const cursor = tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair'

  return (
    <div className="fixed inset-0 overflow-hidden bg-bg">
      <div ref={wrapRef} className="absolute inset-0 bg-[#FBFBF9]">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`Whiteboard “${doc.name}”, ${count} item${count === 1 ? '' : 's'}. Use the toolbar to draw; arrow keys move the selection.`}
          tabIndex={0}
          className="block h-full w-full touch-none outline-none"
          style={{ cursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onPointerLeave={() => room.send({ t: 'cursor', id: clientId, x: NaN, y: NaN })}
        />
        {/* Remote cursors */}
        {people.map((p) =>
          p.x == null || p.y == null || !Number.isFinite(p.x) || Date.now() - (p.moved ?? 0) > 8000 ? null : (
            <div
              key={p.id}
              className="pointer-events-none absolute top-0 left-0 z-10 transition-transform duration-75 ease-linear"
              style={{ transform: `translate(${(p.x - camState.x) * camState.zoom}px, ${(p.y - camState.y) * camState.zoom}px)` }}
              data-cursor={p.name}
            >
              <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden>
                <path d="M1 1l15 8.5-6.5 1.6L6.5 18z" fill={p.color} stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
              <span className="ms-3 -mt-1 block rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-white shadow" style={{ background: p.color }}>
                {p.name}
              </span>
            </div>
          ),
        )}
        {/* Text / note editor */}
        {editing && editEl && (
          <textarea
            autoFocus
            aria-label={editEl.type === 'note' ? 'Sticky note text' : 'Text'}
            value={editText}
            onChange={(e) => onEditChange(e.target.value)}
            onBlur={(e) => {
              // A blur right after opening comes from the creating click: refocus instead of closing.
              if (performance.now() - openedAt.current < 250) e.currentTarget.focus()
              else closeEditor()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
                e.preventDefault()
                closeEditor()
              }
            }}
            placeholder={editEl.type === 'note' ? 'Write something…' : 'Type…'}
            className="absolute z-20 resize-none overflow-hidden border-0 bg-transparent p-0 text-[#1F1D1A] outline-none placeholder:text-black/35"
            style={
              editEl.type === 'note'
                ? { left: (editEl.x - camState.x) * camState.zoom, top: (editEl.y - camState.y) * camState.zoom, width: editEl.w * camState.zoom, height: editEl.h * camState.zoom, padding: `${20 * camState.zoom}px ${14 * camState.zoom}px`, font: `600 ${26 * camState.zoom}px/${29 * camState.zoom}px ${NOTE_FONT}` }
                : { left: (editEl.x - camState.x) * camState.zoom, top: (editEl.y - camState.y) * camState.zoom, minWidth: 160, width: Math.max(160, (Math.max(...editText.split('\n').map((l) => l.length), 4) + 2) * editEl.fontSize * 0.62 * camState.zoom), height: (editText.split('\n').length * 1.25 + 0.3) * editEl.fontSize * camState.zoom, font: `600 ${editEl.fontSize * camState.zoom}px/1.25 ${TEXT_FONT}`, color: editEl.color }
            }
          />
        )}
      </div>

      {/* Top bar */}
      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start gap-2 p-2 sm:p-3">
        <div className="pointer-events-auto flex min-w-0 items-center gap-1 rounded-2xl bg-surface p-1 shadow-md ring-1 ring-line">
          <IconButton label="Back to my boards" icon={I.back} onClick={() => nav('/')} />
          <label className="min-w-0">
            <span className="sr-only">Board name</span>
            <input
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              onBlur={(e) => rename(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              maxLength={80}
              className="h-9 w-28 min-w-0 truncate rounded-lg bg-transparent px-2 text-sm font-bold hover:bg-ink/5 focus:bg-ink/5 sm:w-52"
            />
          </label>
        </div>
        <div className="pointer-events-auto ms-auto flex items-center gap-1.5 rounded-2xl bg-surface p-1 shadow-md ring-1 ring-line">
          <button type="button" onClick={() => setMeOpen(true)} className="flex items-center -space-x-2 rounded-xl px-1.5 py-1 hover:bg-ink/5" aria-label={`People here: you${people.length ? ' and ' + people.map((p) => p.name).join(', ') : ''}. Edit your name.`}>
            {[{ id: 'me', name: me.name, color: me.color }, ...people].slice(0, 5).map((p) => (
              <span key={p.id} title={p.name} className="grid h-8 w-8 place-items-center rounded-full text-[11px] font-bold text-white ring-2 ring-surface" style={{ background: p.color }}>
                {initials(p.name)}
              </span>
            ))}
            {people.length > 4 && <span className="grid h-8 w-8 place-items-center rounded-full bg-ink/10 text-[11px] font-bold ring-2 ring-surface">+{people.length - 4}</span>}
          </button>
          <button type="button" data-role={p2p ? status.s : "off"} onClick={() => setShareOpen(true)} className="hidden items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs font-semibold text-muted hover:bg-ink/5 sm:flex" aria-label={`Connection: ${statusLabel}. Open sharing settings.`}>
            <span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-500' : p2p ? 'animate-pulse bg-amber-500' : 'bg-ink/30'}`} />
            {statusLabel}
          </button>
          <Button variant="primary" icon={I.share} onClick={() => setShareOpen(true)}>
            <span className="hidden sm:inline">Share</span>
            <span className="sm:hidden">
              <span className="sr-only">Share</span>
            </span>
          </Button>
        </div>
      </header>

      {/* Tools */}
      <nav aria-label="Tools" className="absolute bottom-3 left-1/2 z-30 max-w-[calc(100vw-1rem)] -translate-x-1/2 sm:top-3 sm:bottom-auto">
        <div className="flex gap-0.5 overflow-x-auto rounded-2xl bg-surface p-1 shadow-md ring-1 ring-line [scrollbar-width:none]">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tool === t.id}
              aria-label={`${t.label} (${t.key})`}
              title={`${t.label} — ${t.key}`}
              onClick={() => {
                setTool(t.id)
                if (t.id !== 'select') setSelected(new Set())
              }}
              className={`relative grid h-10 w-10 shrink-0 place-items-center rounded-xl transition-colors ${tool === t.id ? 'bg-primary text-on-primary' : 'text-ink hover:bg-ink/5'}`}
            >
              {TOOL_ICONS[t.id]}
              <span className="absolute right-1 bottom-0.5 hidden font-mono text-[8px] opacity-60 lg:block" aria-hidden>
                {t.key}
              </span>
            </button>
          ))}
        </div>
      </nav>

      {/* Properties */}
      {showProps && (
        <div className="absolute bottom-[4.6rem] left-1/2 z-30 max-w-[calc(100vw-1rem)] -translate-x-1/2 sm:top-1/2 sm:bottom-auto sm:left-3 sm:max-w-none sm:translate-x-0 sm:-translate-y-1/2">
          <div className="flex items-center gap-2 overflow-x-auto rounded-2xl bg-surface p-2 shadow-md ring-1 ring-line [scrollbar-width:none] sm:flex-col sm:overflow-visible">
            {noteMode ? (
              <div role="radiogroup" aria-label="Note colour" className="flex gap-1 sm:flex-col">
                {NOTE_COLORS.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={noteColor === c} aria-label={`Note colour ${c}`} onClick={() => renote(c)} className={`h-7 w-7 rounded-lg ring-1 ring-black/10 ${noteColor === c ? 'outline-2 outline-offset-2 outline-primary' : ''}`} style={{ background: c }} />
                ))}
              </div>
            ) : (
              <>
                <div role="radiogroup" aria-label="Colour" className="flex shrink-0 gap-1.5 sm:grid sm:grid-cols-2 sm:gap-1">
                  {INKS.map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Colour ${c}`} onClick={() => recolor(c)} className={`h-7 w-7 shrink-0 rounded-full ring-1 ring-black/10 sm:h-6 sm:w-6 ${color === c ? 'outline-2 outline-offset-2 outline-primary' : ''}`} style={{ background: c }} />
                  ))}
                </div>
                {tool !== 'text' && (
                  <div role="radiogroup" aria-label="Stroke width" className="flex shrink-0 gap-1 border-line ps-2 sm:flex-col sm:border-t sm:ps-0 sm:pt-2 max-sm:border-s">
                    {SIZES.map((s) => (
                      <button key={s} type="button" role="radio" aria-checked={stroke === s} aria-label={`Stroke ${s} px`} onClick={() => restroke(s)} className={`grid h-7 w-7 place-items-center rounded-lg ${stroke === s ? 'bg-primary/15 text-primary' : 'hover:bg-ink/5'}`}>
                        <span className="rounded-full bg-current" style={{ width: s + 4, height: s + 4 }} />
                      </button>
                    ))}
                  </div>
                )}
                {(tool === 'rect' || tool === 'ellipse') && (
                  <button type="button" aria-pressed={fill} onClick={() => setFill((f) => !f)} className={`h-7 rounded-lg px-2 text-xs font-semibold ${fill ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-ink/5'}`}>
                    Fill
                  </button>
                )}
              </>
            )}
            {selected.size > 0 && <IconButton label={`Delete ${selected.size} selected`} icon={I.trash} onClick={deleteSelected} className="hover:text-red-600" />}
          </div>
        </div>
      )}

      {/* Undo / zoom */}
      <div className="absolute top-[3.9rem] left-2 z-30 flex gap-1.5 sm:top-auto sm:bottom-3 sm:left-3">
        <div className="flex rounded-2xl bg-surface p-1 shadow-md ring-1 ring-line">
          <IconButton label="Undo (Ctrl+Z)" icon={P(<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />)} onClick={undo} disabled={!history.canUndo} />
          <IconButton label="Redo (Ctrl+Shift+Z)" icon={P(<path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />)} onClick={redo} disabled={!history.canRedo} />
        </div>
        <div className="hidden rounded-2xl bg-surface p-1 shadow-md ring-1 ring-line sm:flex">
          <IconButton label="Zoom out (−)" icon={P(<path d="M5 12h14" />)} onClick={() => zoomBy(1 / 1.2)} />
          <button type="button" onClick={fit} className="w-14 rounded-lg font-mono text-xs hover:bg-ink/5" aria-label={`${Math.round(camState.zoom * 100)}% zoom. Fit board to screen (0)`}>
            {Math.round(camState.zoom * 100)}%
          </button>
          <IconButton label="Zoom in (+)" icon={P(<path d="M12 5v14M5 12h14" />)} onClick={() => zoomBy(1.2)} />
        </div>
      </div>
      <div className="absolute top-[3.9rem] right-2 z-30 sm:top-auto sm:right-3 sm:bottom-3">
        <div className="flex rounded-2xl bg-surface p-1 shadow-md ring-1 ring-line">
          <IconButton label="Export as PNG" icon={I.download} onClick={exportImage} />
          <IconButton label="Fit to screen" icon={P(<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />)} onClick={fit} className="sm:hidden" />
        </div>
      </div>

      {saveFailed && (
        <p role="alert" className="absolute top-16 left-1/2 z-40 -translate-x-1/2 rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
          Browser storage is full: this board isn’t being saved. Export it as PNG or delete old boards.
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {/* Share dialog */}
      <Modal open={shareOpen} onClose={() => setShareOpen(false)} title="Invite people to this board">
        <p className="text-sm leading-relaxed text-muted">Anyone who opens this link joins the room and edits live. There are no accounts: the link is the key, so share it only with people you trust.</p>
        <label className="mt-4 block">
          <span className="mb-1.5 block text-xs font-medium text-muted">Room link</span>
          <input readOnly value={roomUrl} onFocus={(e) => e.currentTarget.select()} className="h-11 w-full rounded-xl border border-line bg-raised px-3 font-mono text-xs" />
        </label>
        <Button variant="primary" icon={I.copy} onClick={copyLink} className="mt-3">
          Copy room link
        </Button>
        <div className="mt-5 rounded-2xl bg-raised p-4 ring-1 ring-line">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="flex items-center gap-2 font-semibold">
                <span className="rounded-md bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] text-primary">P2P</span>
                Sync across devices
              </p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                {!p2p
                  ? 'Off: this board only syncs between tabs of this browser.'
                  : status.s === 'host'
                    ? `You are hosting this room. ${status.peers} other device${status.peers === 1 ? ' is' : 's are'} connected through you.`
                    : status.s === 'guest'
                      ? 'Connected to the room’s host. If they leave, someone else takes over automatically.'
                      : status.s === 'offline'
                        ? 'You appear to be offline. Tabs in this browser still sync.'
                        : 'Looking for the room…'}
              </p>
            </div>
            <button type="button" role="switch" aria-checked={p2p} aria-label="Sync across devices (peer-to-peer)" onClick={() => setP2p((v) => !v)} className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors ${p2p ? 'bg-primary' : 'bg-ink/20'}`}>
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-[margin] ${p2p ? 'ms-[18px]' : 'ms-0.5'}`} />
            </button>
          </div>
          <details className="mt-3 text-sm text-muted">
            <summary className="cursor-pointer font-medium text-ink">How does this work without a server?</summary>
            <ul className="mt-2 list-disc space-y-1 ps-5 leading-relaxed">
              <li>Tabs in the same browser talk over BroadcastChannel, which never touches the network.</li>
              <li>Devices connect with WebRTC. The free public PeerJS broker only introduces them; drawings travel directly between browsers.</li>
              <li>The room exists while at least one person has it open. Everyone keeps their own copy in localStorage.</li>
              <li>Some strict corporate or mobile networks block direct connections. Tabs still sync locally.</li>
            </ul>
          </details>
        </div>
      </Modal>

      {/* Me dialog */}
      <Modal open={meOpen} onClose={() => setMeOpen(false)} title="People in this room">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-muted">Your name (visible to others)</span>
          <input value={me.name} maxLength={24} onChange={(e) => setMe({ ...me, name: e.target.value })} className="h-11 w-full rounded-xl border border-line bg-raised px-3" />
        </label>
        <div role="radiogroup" aria-label="Your cursor colour" className="mt-3 flex flex-wrap gap-2">
          {PEOPLE_COLORS.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={me.color === c} aria-label={`Colour ${c}`} onClick={() => setMe({ ...me, color: c })} className={`h-8 w-8 rounded-full ${me.color === c ? 'outline-2 outline-offset-2 outline-primary' : ''}`} style={{ background: c }} />
          ))}
        </div>
        <ul className="mt-5 space-y-2">
          <li className="flex items-center gap-3">
            <span className="grid h-8 w-8 place-items-center rounded-full text-[11px] font-bold text-white" style={{ background: me.color }}>
              {initials(me.name)}
            </span>
            <span className="font-medium">{me.name || 'You'}</span>
            <span className="text-xs text-muted">(you)</span>
          </li>
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center rounded-full text-[11px] font-bold text-white" style={{ background: p.color }}>
                {initials(p.name)}
              </span>
              <span className="font-medium">{p.name}</span>
            </li>
          ))}
          {people.length === 0 && <li className="text-sm text-muted">Nobody else is here yet. Share the room link, or open it in another tab.</li>}
        </ul>
      </Modal>
    </div>
  )
}
