import { network } from '../config/network';
import { theme } from '../config/theme';
import { HostRoom } from '../net/hostRoom';
import type { Transport } from '../net/transport';
import { esc, tokenCanvas } from './token';

export interface HostLobbyOptions {
  /** Base URL phones open, e.g. https://michaelsturrup.com/grid-raiders/play.html */
  joinUrl: string;
  /** Called when the host presses Start, with the seats in join order. */
  onStart?: (room: HostRoom) => void;
}

/** Host lobby: room code, live player list, settings, Start. */
export async function mountHostLobby(root: HTMLElement, transport: Transport, opts: HostLobbyOptions): Promise<HostRoom> {
  root.classList.add('lobby');
  root.innerHTML = `<div class="lobby-wait"><h1>${esc(theme.strings.title)}</h1><p class="hint">Opening a room…</p></div>`;
  const room = new HostRoom(transport);
  try {
    await room.open();
  } catch (e) {
    root.innerHTML = `<div class="lobby-wait"><h1>${esc(theme.strings.title)}</h1><p class="error">Couldn't open a room: ${esc(String((e as Error).message ?? e))}</p></div>`;
    throw e;
  }

  const url = `${opts.joinUrl}?room=${room.code}`;
  root.innerHTML = `
    <section class="code-card">
      <p class="kicker">Join on your phone</p>
      <div class="code" aria-label="Room code">${room.code.split('').map((c) => `<span>${c}</span>`).join('')}</div>
      <p class="join-url">Go to <b>${esc(opts.joinUrl.replace(/^https?:\/\//, ''))}</b><br>and enter the code</p>
      <a class="small-link" href="${esc(url)}" target="_blank" rel="noopener">Open a phone controller in a new tab</a>
    </section>
    <section class="seats-card">
      <h2><span data-count></span> raiders</h2>
      <div class="seats" data-seats></div>
      <div class="settings">
        <label>Rounds
          <select data-rounds>${[6, 9, 12, 15, 20].map((n) => `<option ${n === room.settings.rounds ? 'selected' : ''}>${n}</option>`).join('')}</select>
        </label>
        <label>Plan timer
          <select data-timer>${[30, 40, 45, 60].map((n) => `<option value="${n}" ${n === room.settings.timerSec ? 'selected' : ''}>${n}s</option>`).join('')}</select>
        </label>
      </div>
      <button class="btn primary big" data-start disabled>Start</button>
      <p class="hint" data-status></p>
    </section>`;

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const rounds = $<HTMLSelectElement>('[data-rounds]');
  const timer = $<HTMLSelectElement>('[data-timer]');
  rounds.onchange = () => room.setSettings({ rounds: Number(rounds.value) });
  timer.onchange = () => room.setSettings({ timerSec: Number(timer.value) });
  $('[data-start]').onclick = () => {
    if (!room.canStart()) return;
    room.start();
    opts.onStart?.(room);
  };

  const render = () => {
    const seats = room.seatInfo();
    $('[data-count]').textContent = `${seats.length}/${room.maxPlayers}`;
    const list = $('[data-seats]');
    list.innerHTML = '';
    if (!seats.length) list.innerHTML = `<p class="hint empty">Waiting for the first raider…</p>`;
    for (const s of seats) {
      const el = document.createElement('div');
      el.className = `seat${s.connected ? '' : ' offline'}`;
      el.innerHTML = `<span></span><span class="seat-name">${esc(s.name)}<small>${s.connected ? theme.players[s.colorIndex].label : 'reconnecting…'}</small></span>${room.phase === 'lobby' ? `<button class="kick" aria-label="Remove ${esc(s.name)}">✕</button>` : ''}`;
      el.firstElementChild!.replaceWith(tokenCanvas(s.colorIndex, 48));
      el.querySelector<HTMLButtonElement>('.kick')?.addEventListener('click', () => room.kick(s.seatId));
      list.append(el);
    }
    const start = $<HTMLButtonElement>('[data-start]');
    start.disabled = !room.canStart();
    rounds.disabled = timer.disabled = room.phase !== 'lobby';
    $('[data-status]').textContent =
      room.phase !== 'lobby'
        ? 'Game started. Phone controls arrive in the next build step.'
        : seats.length < network.minPlayers
          ? `Need at least ${network.minPlayers} players to start.`
          : 'Everyone in? Press Start.';
    start.textContent = room.phase === 'lobby' ? 'Start' : 'Game on!';
  };
  room.onChange(render);
  render();
  return room;
}
