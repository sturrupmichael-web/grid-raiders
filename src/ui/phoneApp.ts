import { theme } from '../config/theme';
import { isRoomCode, normalizeCode } from '../net/protocol';
import { JoinFailed, PhoneClient, type JoinError, type KV } from '../net/phoneClient';
import type { Transport } from '../net/transport';
import { esc, tokenCanvas } from './token';

const ERRORS: Record<JoinError | 'kicked' | 'closed', string> = {
  invalidCode: 'Room codes are 4 letters.',
  noRoom: "There's no room with that code. Check the big screen.",
  timeout: "The host didn't answer. Try again.",
  full: 'That room is full.',
  started: 'That game has already started.',
  badName: 'Pick a name first.',
  badToken: 'Your old seat is gone. Join again.',
  kicked: 'The host removed you from the room.',
  closed: 'The host closed the room.',
};

/** The phone controller: join flow and lobby (plan screen comes in step 4). */
export function mountPhone(root: HTMLElement, transport: Transport, storage: KV, initialCode = '') {
  root.classList.add('phone');
  const client = new PhoneClient(transport, storage);
  let screen: 'code' | 'busy' | 'pick' | 'lobby' = 'code';
  let error = '';
  let code = normalizeCode(initialCode);
  let chosen = -1;
  let busyText = '';

  const S = theme.strings;
  const setError = (e: unknown) => {
    error = e instanceof JoinFailed ? ERRORS[e.reason] : 'Something went wrong. Try again.';
  };

  async function connect(c: string) {
    code = normalizeCode(c);
    if (!isRoomCode(code)) {
      error = ERRORS.invalidCode;
      return render();
    }
    screen = 'busy';
    busyText = `Looking for room ${code}…`;
    error = '';
    render();
    try {
      await client.connect(code);
      screen = 'pick';
    } catch (e) {
      setError(e);
      screen = 'code';
    }
    render();
  }

  async function join(name: string) {
    screen = 'busy';
    busyText = 'Joining…';
    render();
    try {
      await client.join(name, chosen < 0 ? 0 : chosen);
      screen = 'lobby';
      error = '';
    } catch (e) {
      setError(e);
      screen = client.hostOnline ? 'pick' : 'code';
    }
    render();
  }

  client.onChange(() => {
    if (client.kicked) {
      error = ERRORS.kicked;
      client.kicked = false;
      screen = 'code';
      void client.disconnect();
    } else if (client.closed) {
      error = ERRORS.closed;
      client.closed = false;
      screen = 'code';
      void client.disconnect();
    }
    render();
  });

  function render() {
    const lobby = client.lobby;
    const banner = error ? `<p class="error" role="alert">${esc(error)}</p>` : '';
    const offline = screen === 'lobby' && !client.hostOnline ? `<p class="warn">Lost the host. Hang tight, it may be reloading…</p>` : '';

    if (screen === 'code') {
      root.innerHTML = `
        <h1>${esc(S.title)}</h1>
        <p class="tag">${esc(S.tagline)}</p>
        <form data-form>
          <label for="code-${client.clientId}">Room code</label>
          <input id="code-${client.clientId}" class="code-input" name="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" value="${esc(code)}" placeholder="ABCD" />
          ${banner}
          <button class="btn primary big" type="submit">Next</button>
        </form>`;
      const form = root.querySelector<HTMLFormElement>('[data-form]')!;
      const input = form.querySelector<HTMLInputElement>('input')!;
      input.oninput = () => (input.value = normalizeCode(input.value));
      form.onsubmit = (e) => {
        e.preventDefault();
        void connect(input.value);
      };
      return;
    }

    if (screen === 'busy') {
      root.innerHTML = `<h1>${esc(S.title)}</h1><p class="busy">${esc(busyText)}</p>`;
      return;
    }

    if (screen === 'pick') {
      const taken = new Set((lobby?.seats ?? []).map((s) => s.colorIndex));
      if (chosen < 0 || taken.has(chosen)) chosen = theme.players.findIndex((_, i) => !taken.has(i));
      const prev = (root.querySelector<HTMLInputElement>('[name=name]')?.value ?? client.savedSeat()?.name ?? '');
      root.innerHTML = `
        <p class="room">Room <b>${esc(client.room)}</b></p>
        <form data-form>
          <label for="name-${client.clientId}">Your name</label>
          <input id="name-${client.clientId}" name="name" maxlength="16" autocomplete="nickname" value="${esc(prev)}" placeholder="Raider name" />
          <p class="label">Pick a colour</p>
          <div class="swatches" role="radiogroup" aria-label="Colour">${theme.players
            .map((p, i) => `<button type="button" role="radio" class="swatch" data-c="${i}" aria-checked="${i === chosen}" aria-label="${esc(p.label)}" ${taken.has(i) ? 'disabled' : ''}></button>`)
            .join('')}</div>
          ${banner}
          <button class="btn primary big" type="submit">Join</button>
          <button class="btn ghost" type="button" data-back>Different room</button>
        </form>`;
      root.querySelectorAll<HTMLButtonElement>('.swatch').forEach((b) => {
        b.append(tokenCanvas(Number(b.dataset.c), 44));
        b.onclick = () => {
          chosen = Number(b.dataset.c);
          root.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        };
      });
      const form = root.querySelector<HTMLFormElement>('[data-form]')!;
      form.onsubmit = (e) => {
        e.preventDefault();
        const name = form.querySelector<HTMLInputElement>('[name=name]')!.value;
        if (!name.trim()) {
          error = ERRORS.badName;
          return render();
        }
        void join(name);
      };
      root.querySelector<HTMLButtonElement>('[data-back]')!.onclick = () => {
        void client.disconnect();
        error = '';
        screen = 'code';
        render();
      };
      return;
    }

    // Lobby / waiting
    const me = client.seat!;
    const others = (lobby?.seats ?? []).filter((s) => s.seatId !== me.seatId);
    const started = lobby?.phase === 'playing';
    root.innerHTML = `
      ${offline}
      <div class="me"><span></span><div><p class="me-name">${esc(me.name)}</p><p class="hint">Room ${esc(client.room)}</p></div></div>
      <h2>${started ? esc(S.watchScreen) : "You're in!"}</h2>
      <p class="hint">${started ? 'The game has started. Phone controls arrive in the next build step.' : 'Look for your name on the big screen. The host starts when everyone is in.'}</p>
      <div class="others">${others.map((s) => `<div class="other${s.connected ? '' : ' offline'}"><span data-c="${s.colorIndex}"></span>${esc(s.name)}</div>`).join('')}</div>
      ${started ? '' : '<button class="btn ghost" data-leave>Leave room</button>'}`;
    root.querySelector('.me > span')!.replaceWith(tokenCanvas(me.colorIndex, 64));
    root.querySelectorAll<HTMLElement>('.other > span').forEach((s) => s.replaceWith(tokenCanvas(Number(s.dataset.c), 28)));
    root.querySelector<HTMLButtonElement>('[data-leave]')?.addEventListener('click', async () => {
      await client.leave();
      screen = 'code';
      error = '';
      render();
    });
  }

  // Reconnect: a saved seat for this room (or no room given) rejoins silently.
  const saved = client.savedSeat();
  if (saved && (!code || code === saved.room)) {
    code = saved.room;
    chosen = saved.colorIndex;
    screen = 'busy';
    busyText = 'Reconnecting…';
    render();
    void (async () => {
      try {
        await client.connect(saved.room);
        await client.join(saved.name, saved.colorIndex);
        screen = 'lobby';
      } catch (e) {
        setError(e);
        screen = client.hostOnline ? 'pick' : 'code';
      }
      render();
    })();
  } else if (code && isRoomCode(code)) {
    void connect(code);
  } else {
    render();
  }
  return client;
}
