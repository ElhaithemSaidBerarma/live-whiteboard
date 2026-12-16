# Tableau — live P2P whiteboard

A real-time collaborative whiteboard that syncs across tabs and devices **peer-to-peer**. No account and no backend: boards live in your browser.

**Live demo:** https://elhaithemsaidberarma.github.io/live-whiteboard/

![Tableau board](docs/screenshot.png)

> **Peer-to-peer.** Tableau has no server of its own. Tabs in the same browser sync over BroadcastChannel. Other devices connect directly browser-to-browser over WebRTC, using the free public PeerJS broker only to find each other. See [How the P2P sync works](#how-the-p2p-sync-works).

## Features

- **Tools**: pen (smoothed strokes), rectangle, ellipse, line, arrow, text, sticky notes, eraser, select/move (with marquee and shift-select), and pan.
- **Style**: 8 ink colours, 3 stroke widths, filled or outline shapes, 5 sticky-note colours; recolour or resize a selection.
- **Undo/redo per person**: Ctrl+Z only undoes *your* changes, never a collaborator's.
- **Live collaboration**: a room link to invite people, live cursors with names and colours, a presence list, editable display name and colour, and join/leave announcements for screen readers.
- **Infinite canvas**: pan (space-drag, middle mouse or the hand tool), zoom with Ctrl+wheel or pinch, and fit to content.
- **PNG export**: 2× resolution, cropped to the content, on white.
- **Boards in localStorage**: a board list with live thumbnails, rename, delete, and join by pasting a link. Corrupted data is detected and skipped.
- **Keyboard**: tool shortcuts (V H P R O L A T N E), arrow keys to nudge, Delete, Ctrl+A, +/−/0 to zoom.
- Responsive from 360 px with touch drawing and pinch-zoom. Dark mode for the interface; the board stays white like a real whiteboard.

![Live cursor of a collaborator](docs/live-cursor.png)

## How the P2P sync works

| Path | Used for | How |
| --- | --- | --- |
| Same browser | Tabs and windows | `BroadcastChannel('tableau:<room>')`: instant, never leaves the machine |
| Other devices | Phones, other computers | WebRTC data channels via [PeerJS](https://peerjs.com/) |

- **Signalling only.** The free public PeerJS broker (`0.peerjs.com`) introduces the browsers to each other. Drawings, cursors and names travel directly between browsers and never go through the broker. No API key or secret is involved.
- **Star topology with automatic hand-over.** The room id determines a well-known peer id. The first person to open the room claims it and acts as the hub, and everyone else connects to the hub, which relays messages. When the hub leaves, it releases the id and the remaining people race (with random back-off) to become the new hub.
- **Conflict-free.** Every change is an operation that carries the whole element, stamped with a Lamport clock and the author's id. The newest write wins and deletes are tombstones, so the board converges whatever order operations arrive in or however often they are duplicated (a tab can receive the same op over BroadcastChannel and over WebRTC).
- **Live but light.** Cursors and in-progress strokes are ephemeral messages (about 30 per second) and are never stored. Only finished operations are saved.
- **Joining late.** New people receive a full snapshot from the hub and merge it into their own copy.
- **Limits.** There is no TURN relay server, so some strict corporate or mobile networks block direct connections; tabs on the same device still sync. A room only exists while someone has it open, and each participant keeps their own copy. If a hub vanishes without closing (crash, lost network), the broker may hold its id for a while; guests show *Connecting…* and take over once it is released.
- You can switch off cross-device sync for a board in **Share → Sync across devices**.

## Tech stack

Vite · React · TypeScript · Tailwind CSS v4 · Framer Motion · PeerJS (WebRTC) · BroadcastChannel · Canvas 2D · React Router (HashRouter) · GitHub Pages

## Run locally

```bash
git clone https://github.com/ElhaithemSaidBerarma/live-whiteboard.git
cd live-whiteboard
npm install
npm run dev
```

Open the same board in two tabs to see live sync. For a second device, open the room link on it (the dev server must be reachable on your network, e.g. `npm run dev -- --host`).

## Data

Data is stored locally in your browser (`localStorage`): your boards, your display name and your settings. Nothing is uploaded anywhere.

---

Design and code by **El haithem Said Berarma**. MIT licensed.
