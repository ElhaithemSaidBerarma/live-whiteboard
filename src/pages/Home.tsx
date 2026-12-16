import { useEffect, useRef, useState } from 'react'
import { m } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { Button, Confirm, I, IconButton, Svg, useToast } from '../components/ui'
import { deleteBoard, isRoomId, loadBoard, loadIndex, newBoardId, type BoardInfo } from '../lib/boards'
import { BoardDoc, type Drawable } from '../lib/model'
import { drawElement, unionBounds } from '../lib/render'
import { saveJSON } from '../storage'

export function Logo({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <rect width="40" height="40" rx="11" fill="#3451D1" />
      <rect x="8" y="9" width="24" height="17" rx="2.5" fill="#fff" />
      <path d="M12 21c2.5-4 4.5-4 6-1.5s3.5 2.5 6-2.5" fill="none" stroke="#E8590C" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M15 26l-3 6M25 26l3 6" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}

function Thumb({ id }: { id: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx) return
    const els: Drawable[] = new BoardDoc('thumb', loadBoard(id).els).drawables()
    const W = 320, H = 180, dpr = 2
    c.width = W * dpr
    c.height = H * dpr
    ctx.fillStyle = '#FBFBF9'
    ctx.fillRect(0, 0, c.width, c.height)
    const b = unionBounds(els)
    if (!b) return
    const s = Math.min((W - 24) / b.w, (H - 24) / b.h, 1)
    ctx.setTransform(s * dpr, 0, 0, s * dpr, (W / 2 - (b.x + b.w / 2) * s) * dpr, (H / 2 - (b.y + b.h / 2) * s) * dpr)
    void document.fonts.ready.then(() => els.forEach((e) => drawElement(ctx, e)))
  }, [id])
  return <canvas ref={ref} className="aspect-video w-full rounded-t-2xl bg-[#FBFBF9]" aria-hidden />
}

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(t).toLocaleDateString()
}

export function Home() {
  const nav = useNavigate()
  const toast = useToast()
  const [{ boards, recovered }, setData] = useState(loadIndex)
  const [confirm, setConfirm] = useState<BoardInfo | null>(null)
  const [join, setJoin] = useState('')
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    saveJSON('tableau:theme', dark ? 'dark' : 'light')
  }, [dark])
  useEffect(() => {
    if (recovered) toast('Your board list was unreadable and has been reset. Board contents may still be recoverable.', 'error')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onJoin = (e: React.FormEvent) => {
    e.preventDefault()
    const m = join.trim().match(/#\/b\/([a-z0-9]+)/) ?? join.trim().match(/^([a-z0-9]+)$/)
    if (m && isRoomId(m[1])) nav(`/b/${m[1]}`)
    else toast('That doesn’t look like a room link.', 'error')
  }

  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-5">
        <Logo />
        <div className="leading-tight">
          <p className="text-lg font-extrabold tracking-tight">Tableau</p>
          <p className="text-xs text-muted">Live whiteboard · peer-to-peer</p>
        </div>
        <IconButton label={dark ? 'Switch to light mode' : 'Switch to dark mode'} icon={dark ? I.sun : I.moon} onClick={() => setDark((d) => !d)} className="ms-auto" />
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16">
        <section className="grid items-end gap-8 py-8 md:grid-cols-[1.3fr_1fr] md:py-14">
          <m.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}>
            <h1 className="text-4xl font-extrabold tracking-tight md:text-6xl">
              Draw together, <span className="font-hand text-[1.2em] font-bold text-primary">live</span>. No account, no server.
            </h1>
            <p className="mt-4 max-w-xl text-lg leading-relaxed text-muted">Sketch, add sticky notes and shapes, then send the room link. Tabs sync instantly; other devices connect peer-to-peer. Your boards stay in this browser.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button variant="primary" icon={I.plus} onClick={() => nav(`/b/${newBoardId()}`)} className="h-12 px-5 text-base">
                New board
              </Button>
            </div>
          </m.div>
          <form onSubmit={onJoin} className="rounded-3xl bg-surface p-5 ring-1 ring-line">
            <label htmlFor="join" className="font-semibold">
              Join a room
            </label>
            <p className="mt-1 text-sm text-muted">Paste a room link someone sent you.</p>
            <div className="mt-3 flex gap-2">
              <input id="join" value={join} onChange={(e) => setJoin(e.target.value)} placeholder="https://…/#/b/…" className="h-11 min-w-0 flex-1 rounded-xl border border-line bg-raised px-3 font-mono text-xs" />
              <Button type="submit">Join</Button>
            </div>
          </form>
        </section>

        <section aria-labelledby="boards-h">
          <div className="flex items-baseline justify-between">
            <h2 id="boards-h" className="text-xl font-bold">
              My boards <span className="text-muted">· {boards.length}</span>
            </h2>
          </div>
          {boards.length === 0 ? (
            <div className="mt-5 rounded-3xl border-2 border-dashed border-line p-10 text-center">
              <p className="font-semibold">No boards yet</p>
              <p className="mt-1 text-muted">Create one, or join a room from a link.</p>
              <Button variant="primary" icon={I.plus} onClick={() => nav(`/b/${newBoardId()}`)} className="mt-4">
                New board
              </Button>
            </div>
          ) : (
            <ul className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {boards.map((b, i) => (
                <m.li key={b.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className="group relative rounded-2xl bg-surface ring-1 ring-line transition-shadow hover:shadow-lg">
                  <a href={`#/b/${b.id}`} className="block rounded-2xl">
                    <Thumb id={b.id} />
                    <div className="border-t border-line p-4">
                      <p className="truncate pe-10 font-semibold">{b.name}</p>
                      <p className="mt-0.5 text-sm text-muted">
                        {b.count} item{b.count === 1 ? '' : 's'} · {ago(b.updated)}
                      </p>
                    </div>
                  </a>
                  <IconButton label={`Delete board ${b.name}`} icon={I.trash} onClick={() => setConfirm(b)} className="absolute right-3 bottom-4 hover:text-red-600" />
                </m.li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-16 grid gap-5 md:grid-cols-3" aria-label="How it works">
          {[
            ['Same browser', 'Tabs talk over BroadcastChannel: instant, and nothing leaves your machine.', <path key="a" d="M3 6h18v12H3zM3 10h18M7 8h.01" />],
            ['Across devices', 'WebRTC data channels connect browsers directly. A public PeerJS broker only introduces them.', <path key="b" d="M7 7h.01M17 17h.01M7 7l10 10M5 3h4v4H5zM15 15h4v4h-4zM15 3h4v4h-4zM5 15h4v4H5z" />],
            ['Yours to keep', 'Every participant keeps a copy in localStorage. Export any board as a PNG.', <path key="c" d="M12 3v12M7 10l5 5 5-5M5 21h14" />],
          ].map(([t, d, icon]) => (
            <div key={t as string} className="rounded-3xl bg-surface p-6 ring-1 ring-line">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/12 text-primary">
                <Svg className="h-5 w-5">{icon}</Svg>
              </span>
              <h3 className="mt-4 font-semibold">{t}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">{d}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="border-t border-line py-6 text-center text-sm text-muted">Tableau · design & code by El haithem Said Berarma · boards are stored only in your browser</footer>

      <Confirm
        open={!!confirm}
        title={`Delete “${confirm?.name}”?`}
        body="This removes your local copy. If others still have the room open, they keep theirs."
        confirmLabel="Delete board"
        cancelLabel="Cancel"
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) deleteBoard(confirm.id)
          setData(loadIndex())
        }}
      />
    </div>
  )
}
