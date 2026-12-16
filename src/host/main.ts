import './style.css';
import '../ui/lobby.css';
import { network } from '../config/network';
import { theme } from '../config/theme';
import { supabaseTransport } from '../net/supabaseTransport';
import { mountHostLobby } from '../ui/hostLobby';
import { startHotseat } from './hotseat';

const home = document.querySelector<HTMLElement>('#home')!;
const hotseat = document.querySelector<HTMLElement>('#hotseat')!;
const lobby = document.querySelector<HTMLElement>('#lobby')!;

function playHotseat() {
  home.hidden = true;
  hotseat.hidden = false;
  startHotseat();
}

async function hostOnline() {
  home.hidden = true;
  lobby.hidden = false;
  const transport = supabaseTransport(network.supabaseUrl, network.supabasePublishableKey);
  const room = await mountHostLobby(lobby, transport, { joinUrl: new URL('play.html', location.href).href.split('?')[0] });
  // Refreshing the host loses the room: warn once anyone has joined.
  window.addEventListener('beforeunload', (e) => {
    if (room.seats.size > 0) e.preventDefault();
  });
}

home.querySelector('h1')!.textContent = theme.strings.title;
home.querySelector('[data-tag]')!.textContent = theme.strings.tagline;
home.querySelector<HTMLButtonElement>('[data-host]')!.onclick = () => void hostOnline();
home.querySelector<HTMLButtonElement>('[data-hotseat]')!.onclick = playHotseat;
if (location.hash === '#hotseat') playHotseat();
