// Real Online Multiplayer Games & Live Match Invites (ZERO AI-generated canvas games!)
// Powered by the real Lichess Open Challenge API + real multiplayer party/browser games.

import { escapeHtml } from "./markdown.js?v=3007";

export const REAL_GAMES = [
  {
    id: "lichess",
    name: "Lichess Chess",
    sub: "Instant 1v1 private match (White vs Black links via Lichess API)",
    tag: "LIVE API",
    instantApi: true
  },
  {
    id: "gartic",
    name: "Gartic Phone",
    sub: "Multiplayer drawing & telephone party game",
    tag: "PARTY",
    url: "https://garticphone.com/"
  },
  {
    id: "skribbl",
    name: "skribbl.io",
    sub: "Draw & guess multiplayer rooms",
    tag: "DRAW",
    url: "https://skribbl.io/"
  },
  {
    id: "jklm",
    name: "JKLM.fun (BombParty)",
    sub: "Fast-paced multiplayer word & quiz games",
    tag: "WORDS",
    url: "https://jklm.fun/"
  },
  {
    id: "codenames",
    name: "Codenames Online",
    sub: "Official online Codenames rooms",
    tag: "BOARD",
    url: "https://codenames.game/"
  },
  {
    id: "tetrio",
    name: "TETR.IO",
    sub: "Fast 1v1 competitive multiplayer Tetris",
    tag: "VERSUS",
    url: "https://tetr.io/"
  },
  {
    id: "papergames",
    name: "PaperGames.io",
    sub: "Connect 4, Battleship, Gomoku & Tic-Tac-Toe",
    tag: "CLASSIC",
    url: "https://papergames.io/"
  }
];

export async function createLichessMatch(clockLimitSec = 300, clockIncSec = 3) {
  const body = new URLSearchParams({
    "clock.limit": String(clockLimitSec),
    "clock.increment": String(clockIncSec),
    name: "Msg 1v1 Match"
  });
  const res = await fetch("https://lichess.org/api/challenge/open", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!res.ok) throw new Error(`Lichess HTTP ${res.status}`);
  const d = await res.json();
  return {
    kind: "lichess",
    name: `Lichess ${Math.round(clockLimitSec / 60)}+${clockIncSec} Chess`,
    url: d.url,
    urlWhite: d.urlWhite || `${d.url}?color=white`,
    urlBlack: d.urlBlack || `${d.url}?color=black`,
    matchId: d.id
  };
}

export function isSafeGameUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function renderGameInviteHtml(game) {
  if (!game || !isSafeGameUrl(game.url)) return "";
  if (game.kind === "lichess") {
    return `
      <div class="game-invite-card">
        <div class="gi-head">
          <span class="gi-badge">LICHESS 1v1</span>
          <span class="gi-title">${escapeHtml(game.name || "Lichess Chess Match")}</span>
        </div>
        <div class="gi-sub">Official real-time chess room — pick a side to play immediately (no login needed)</div>
        <div class="gi-actions">
          <a class="btn btn-primary sm" href="${escapeHtml(game.urlWhite || game.url)}" target="_blank" rel="noopener noreferrer">Play White</a>
          <a class="btn btn-secondary sm" href="${escapeHtml(game.urlBlack || game.url)}" target="_blank" rel="noopener noreferrer">Play Black</a>
        </div>
      </div>`;
  }
  const host = (() => { try { return new URL(game.url).hostname.replace(/^www\./, ""); } catch { return "Game"; } })();
  return `
    <div class="game-invite-card">
      <div class="gi-head">
        <span class="gi-badge">${escapeHtml(game.tag || "PLAY")}</span>
        <span class="gi-title">${escapeHtml(game.name || "Multiplayer Game Invite")}</span>
      </div>
      <div class="gi-sub">${escapeHtml(game.note || host)}</div>
      <div class="gi-actions">
        <a class="btn btn-primary sm" href="${escapeHtml(game.url)}" target="_blank" rel="noopener noreferrer">Join Game (${escapeHtml(host)})</a>
      </div>
    </div>`;
}
