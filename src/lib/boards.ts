import { isElement, META_ID, uid, type Element } from './model'

export interface BoardInfo {
  id: string
  name: string
  updated: number
  count: number
}
/** Name and colour are shared by all tabs; each tab uses its own client id (see Board). */
export interface Me {
  id: string
  name: string
  color: string
}

const INDEX = 'tableau:boards:v1'
const BOARD = (id: string) => `tableau:board:${id}`
const ME = 'tableau:me:v1'

export const PEOPLE_COLORS = ['#C2410C', '#237032', '#1864AB', '#9C36B5', '#C92A2A', '#0B7285', '#A65300', '#5F3DC4']
const ANIMALS = ['Fennec', 'Gazelle', 'Houbara', 'Mouflon', 'Ibis', 'Lynx', 'Falcon', 'Heron', 'Jerboa', 'Stork', 'Oryx', 'Hoopoe']
const ADJ = ['Swift', 'Quiet', 'Bright', 'Bold', 'Clever', 'Calm', 'Keen', 'Lucky', 'Sunny', 'Brave']
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]

export const isRoomId = (s: string) => /^[a-z0-9]{6,24}$/.test(s)

export function loadMe(): Me {
  try {
    const v = JSON.parse(localStorage.getItem(ME) ?? 'null') as Me | null
    if (v && typeof v.id === 'string' && typeof v.name === 'string' && typeof v.color === 'string') return { ...v, name: v.name.slice(0, 24) }
  } catch {
    /* fall through */
  }
  const me = { id: uid(8), name: `${pick(ADJ)} ${pick(ANIMALS)}`, color: pick(PEOPLE_COLORS) }
  saveMe(me)
  return me
}
export function saveMe(me: Me) {
  try {
    localStorage.setItem(ME, JSON.stringify(me))
  } catch {
    /* storage full or blocked */
  }
}

export function loadIndex(): { boards: BoardInfo[]; recovered: boolean } {
  try {
    const raw = localStorage.getItem(INDEX)
    if (raw == null) return { boards: seedDemo(), recovered: false }
    const v: unknown = JSON.parse(raw)
    if (Array.isArray(v)) {
      const boards = v.filter((b): b is BoardInfo => !!b && typeof b.id === 'string' && isRoomId(b.id) && typeof b.name === 'string' && typeof b.updated === 'number')
      return { boards: boards.sort((a, b) => b.updated - a.updated), recovered: boards.length !== v.length }
    }
  } catch {
    /* corrupted */
  }
  return { boards: [], recovered: true }
}

function saveIndex(list: BoardInfo[]) {
  try {
    localStorage.setItem(INDEX, JSON.stringify(list))
    return true
  } catch {
    return false
  }
}

export function loadBoard(id: string): { els: Element[]; recovered: boolean } {
  try {
    const raw = localStorage.getItem(BOARD(id))
    if (raw == null) return { els: [], recovered: false }
    const v: unknown = JSON.parse(raw)
    if (Array.isArray(v)) {
      const els = v.filter(isElement)
      return { els, recovered: els.length !== v.length }
    }
  } catch {
    /* corrupted */
  }
  return { els: [], recovered: true }
}

/** Returns false if the browser refused to store it (quota). */
export function saveBoard(id: string, name: string, els: Element[]): boolean {
  try {
    localStorage.setItem(BOARD(id), JSON.stringify(els))
  } catch {
    return false
  }
  const count = els.filter((e) => !e.deleted && e.type !== 'meta').length
  const { boards } = loadIndex()
  const rest = boards.filter((b) => b.id !== id)
  return saveIndex([{ id, name, updated: Date.now(), count }, ...rest])
}

export function deleteBoard(id: string) {
  try {
    localStorage.removeItem(BOARD(id))
  } catch {
    /* ignore */
  }
  saveIndex(loadIndex().boards.filter((b) => b.id !== id))
}

export const newBoardId = () => uid(12)

/* ------------------------------------------------------------------ demo */

function seedDemo(): BoardInfo[] {
  const id = 'welcome0board'
  let z = 0
  const by = 'demo'
  const el = <T extends object>(o: T) => ({ v: 1, by, z: ++z, ...o })
  const note = (x: number, y: number, text: string, color: string) => el({ id: uid(), type: 'note' as const, x, y, w: 220, h: 180, text, color })
  const els: Element[] = [
    el({ id: META_ID, type: 'meta' as const, name: 'Welcome to Tableau' }),
    el({ id: uid(), type: 'text' as const, x: 80, y: 60, text: 'Welcome to Tableau 👋', color: '#1F1D1A', fontSize: 40 }),
    el({ id: uid(), type: 'text' as const, x: 82, y: 120, text: 'A whiteboard that syncs live between tabs and devices, with no account and no server.', color: '#5C5752', fontSize: 20 }),
    note(80, 190, 'Press Share and send the room link. Whoever opens it joins this board live.', '#FFE58F'),
    note(330, 190, 'Open this board in a second tab: you will see your other cursor move.', '#B7EB8F'),
    note(580, 190, 'Ctrl+Z only undoes YOUR changes, never your teammates’.', '#ADC6FF'),
    note(830, 190, 'Export the board as a PNG from the menu.', '#FFADD2'),
    el({ id: uid(), type: 'rect' as const, x: 80, y: 440, w: 300, h: 150, color: '#1C7ED6', size: 3, fill: true }),
    el({ id: uid(), type: 'text' as const, x: 104, y: 470, text: 'Draw shapes,\narrows and text', color: '#1C7ED6', fontSize: 26 }),
    el({ id: uid(), type: 'arrow' as const, x: 400, y: 515, w: 170, h: 0, color: '#1F1D1A', size: 3, fill: false }),
    el({ id: uid(), type: 'ellipse' as const, x: 590, y: 440, w: 260, h: 150, color: '#E8590C', size: 3, fill: false }),
    el({ id: uid(), type: 'text' as const, x: 640, y: 495, text: 'or sketch freely', color: '#E8590C', fontSize: 26 }),
    el({ id: uid(), type: 'stroke' as const, color: '#2F9E44', size: 4, points: squiggle(890, 470) }),
  ]
  try {
    localStorage.setItem(BOARD(id), JSON.stringify(els))
  } catch {
    /* ignore */
  }
  const list = [{ id, name: 'Welcome to Tableau', updated: Date.now(), count: els.length - 1 }]
  saveIndex(list)
  return list
}

function squiggle(x: number, y: number) {
  const out: number[] = []
  for (let i = 0; i <= 60; i++) {
    const t = i / 60
    out.push(Math.round((x + t * 180) * 10) / 10, Math.round((y + 40 + Math.sin(t * Math.PI * 4) * 28 * (1 - t * 0.5)) * 10) / 10)
  }
  return out
}
