import type { DataConnection, Peer as PeerT } from 'peerjs'
import type { Element, Op } from './model'

export interface Presence {
  id: string
  name: string
  color: string
}
export type Msg =
  | { t: 'op'; op: Op }
  | { t: 'snap'; els: Element[] }
  | { t: 'hello'; p: Presence }
  | { t: 'presence'; p: Presence }
  | { t: 'cursor'; id: string; x: number; y: number }
  | { t: 'draft'; id: string; el: Element | null }
  | { t: 'bye'; id: string }

export type P2PStatus = 'off' | 'connecting' | 'host' | 'guest' | 'offline'

const PREFIX = 'tableau-wb-v1-'
const DEBUG = (() => {
  try {
    return localStorage.getItem('tableau:debug') === '1'
  } catch {
    return false
  }
})()
const log = (...a: unknown[]) => DEBUG && console.info('[room]', ...a)
const isMsg = (m: unknown): m is Msg => !!m && typeof m === 'object' && typeof (m as { t?: unknown }).t === 'string'

/**
 * One room = one board id.
 * - BroadcastChannel reaches other tabs of this browser instantly, with no network.
 * - PeerJS reaches other devices: the first client claims the peer id derived from the room and
 *   becomes the hub; everyone else connects to it and the hub relays. If the hub leaves, the guests
 *   race (with random backoff) to claim the id again.
 * The public PeerJS broker is used for signalling only; board data travels browser-to-browser.
 */
export class Room {
  private bc: BroadcastChannel | null = null
  private peer: PeerT | null = null
  private conns = new Map<string, DataConnection>()
  private hostConn: DataConnection | null = null
  private retry = 0
  private retryTimer = 0
  private destroyed = false
  private p2p = false
  /** Last time we heard from each connection (peer id → ms). WebRTC often never fires 'close'. */
  private lastSeen = new Map<string, number>()
  private watchdog = 0
  status: P2PStatus = 'off'
  onMessage: (m: Msg, via: 'bc' | 'p2p') => void = () => {}
  onStatus: (s: P2PStatus, peers: number) => void = () => {}
  /** Called when a new connection opens, so the caller can send a snapshot + presence. */
  onLink: (send: (m: Msg) => void) => void = () => {}

  constructor(readonly roomId: string) {
    // Heartbeats (presence every 3 s) double as liveness checks for the P2P links.
    this.watchdog = window.setInterval(() => this.checkLiveness(), 2000)
    // Leaving the page: release our peer id at the broker right away so another client can take over.
    window.addEventListener('pagehide', this.onPageHide)
    try {
      this.bc = new BroadcastChannel(`tableau:${roomId}`)
      this.bc.onmessage = (e) => isMsg(e.data) && this.onMessage(e.data, 'bc')
    } catch {
      this.bc = null
    }
  }

  get peers() {
    return this.status === 'host' ? [...this.conns.values()].filter((c) => c.open).length : this.hostConn?.open ? 1 : 0
  }

  send(m: Msg) {
    try {
      this.bc?.postMessage(m)
    } catch {
      /* closed */
    }
    this.sendP2P(m)
  }

  private sendP2P(m: Msg, except?: string) {
    if (this.status === 'host') {
      for (const [id, c] of this.conns) if (id !== except && c.open) this.safeSend(c, m)
    } else if (this.status === 'guest' && this.hostConn?.open) this.safeSend(this.hostConn, m)
  }

  private safeSend(c: DataConnection, m: Msg) {
    try {
      void c.send(m)
    } catch {
      /* connection closing */
    }
  }

  setP2P(on: boolean) {
    if (on === this.p2p) return
    this.p2p = on
    if (on) void this.connect()
    else {
      this.teardown()
      this.setStatus('off')
    }
  }

  private checkLiveness() {
    const now = Date.now()
    if (this.hostConn && (this.status === 'guest' || this.status === 'connecting')) {
      if (now - (this.lastSeen.get(this.hostConn.peer) ?? now) > 9000) this.scheduleReconnect()
    } else if (this.status === 'host') {
      for (const [id, c] of this.conns)
        if (now - (this.lastSeen.get(id) ?? now) > 12000) {
          this.conns.delete(id)
          c.close()
          this.onStatus(this.status, this.peers)
        }
    }
  }

  private setStatus(s: P2PStatus) {
    this.status = s
    this.onStatus(s, this.peers)
  }

  private teardown() {
    window.clearTimeout(this.retryTimer)
    this.lastSeen.clear()
    const conns = [...this.conns.values()], host = this.hostConn
    this.conns.clear()
    this.hostConn = null // before close(): its 'close' handler must not schedule a second reconnect
    for (const c of conns) c.close()
    host?.close()
    const p = this.peer
    this.peer = null
    p?.destroy()
  }

  private scheduleReconnect() {
    if (this.destroyed || !this.p2p) return
    log('reconnect', this.status)
    this.teardown()
    this.retry = Math.min(this.retry + 1, 6)
    const delay = Math.min(6000, 300 * 2 ** (this.retry - 1)) * (0.6 + Math.random() * 0.8)
    this.setStatus(navigator.onLine === false ? 'offline' : 'connecting')
    this.retryTimer = window.setTimeout(() => void this.connect(), delay)
  }

  private async connect() {
    if (this.destroyed || !this.p2p) return
    this.setStatus('connecting')
    const { Peer } = await import('peerjs')
    if (this.destroyed || !this.p2p) return
    this.tryHost(Peer)
  }

  /** Try to become the hub by claiming the room's peer id. */
  private tryHost(Peer: typeof PeerT) {
    const peer = new Peer(PREFIX + this.roomId, { debug: 0 })
    this.peer = peer
    peer.on('open', () => {
      if (this.peer !== peer) return
      this.retry = 0
      log('host claimed')
      this.setStatus('host')
    })
    peer.on('connection', (c) => this.adopt(c))
    peer.on('error', (err) => {
      if (this.peer !== peer) return
      log('host attempt error', err.type)
      if (err.type === 'unavailable-id') {
        // Someone is already the hub: join them as a guest instead.
        peer.destroy()
        this.joinAsGuest(Peer)
      } else if (err.type !== 'peer-unavailable') this.scheduleReconnect()
    })
    peer.on('disconnected', () => this.peer === peer && !peer.destroyed && peer.reconnect())
  }

  /** Host side: accept a guest. */
  private adopt(c: DataConnection) {
    c.on('open', () => {
      this.lastSeen.set(c.peer, Date.now())
      this.conns.set(c.peer, c)
      this.onStatus(this.status, this.peers)
      this.onLink((m) => this.safeSend(c, m))
    })
    c.on('data', (d) => {
      this.lastSeen.set(c.peer, Date.now())
      if (!isMsg(d)) return
      this.onMessage(d, 'p2p')
      this.sendP2P(d, c.peer) // relay to the other guests
    })
    const drop = () => {
      if (this.conns.get(c.peer) === c) this.conns.delete(c.peer)
      this.onStatus(this.status, this.peers)
    }
    c.on('close', drop)
    c.on('error', drop)
  }

  private joinAsGuest(Peer: typeof PeerT) {
    const peer = new Peer({ debug: 0 })
    this.peer = peer
    peer.on('open', () => {
      if (this.peer !== peer) return
      const c = peer.connect(PREFIX + this.roomId, { reliable: true })
      this.hostConn = c
      // WebRTC negotiation can hang on restrictive networks: give up and retry after 12 s.
      const guard = window.setTimeout(() => this.hostConn === c && !c.open && this.scheduleReconnect(), 12000)
      c.on('open', () => window.clearTimeout(guard))
      c.on('open', () => {
        this.lastSeen.set(c.peer, Date.now())
        log('channel open to', c.peer)
        this.onLink((m) => this.safeSend(c, m))
      })
      c.on('data', (d) => {
        this.lastSeen.set(c.peer, Date.now())
        // Only a hub that actually talks counts: the broker can keep a vanished hub's id alive for a while.
        if (this.status !== 'guest' && this.hostConn === c) {
          this.retry = 0
          log('guest connected to', c.peer)
          this.setStatus('guest')
        }
        if (isMsg(d)) this.onMessage(d, 'p2p')
      })
      // The hub left: race to become the new hub.
      c.on('close', () => this.hostConn === c && this.scheduleReconnect())
      c.on('error', () => this.hostConn === c && this.scheduleReconnect())
    })
    peer.on('error', (err) => {
      if (this.peer !== peer) return
      log('guest error', err.type)
      // 'peer-unavailable': the hub vanished between our claim attempt and connecting.
      void err
      this.scheduleReconnect()
    })
  }

  private onPageHide = () => this.teardown()

  destroy() {
    this.destroyed = true
    window.removeEventListener('pagehide', this.onPageHide)
    window.clearInterval(this.watchdog)
    this.teardown()
    try {
      this.bc?.close()
    } catch {
      /* ignore */
    }
  }
}
