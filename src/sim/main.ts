import '../host/style.css';
import '../ui/lobby.css';
import '../phone/phone.css';
import './sim.css';
import { MemoryHub } from '../net/memoryTransport';
import { memoryStorage, type KV } from '../net/phoneClient';
import { mountHostLobby } from '../ui/hostLobby';
import { mountPhone } from '../ui/phoneApp';

// One fake network shared by the host and three phones in this page.
const hub = new MemoryHub();
const phonesEl = document.querySelector<HTMLElement>('#phones')!;

function addPhone(n: number, code: string) {
  const storage: KV = memoryStorage();
  const frame = document.createElement('div');
  frame.className = 'sim-phone';
  frame.innerHTML = `<div class="sim-phone-bar"><span>Phone ${n}</span><button class="sim-refresh" title="Simulate a page refresh">Refresh</button></div><div class="sim-screen"></div>`;
  phonesEl.append(frame);
  let screen = frame.querySelector<HTMLElement>('.sim-screen')!;
  let client = mountPhone(screen, hub.transport(), storage, code);
  frame.querySelector<HTMLButtonElement>('.sim-refresh')!.onclick = async () => {
    // A refresh drops the connection and keeps only what's in storage.
    await client.disconnect();
    const fresh = document.createElement('div');
    fresh.className = 'sim-screen';
    screen.replaceWith(fresh);
    screen = fresh;
    client = mountPhone(screen, hub.transport(), storage, '');
  };
}

const host = document.querySelector<HTMLElement>('#host')!;
mountHostLobby(host, hub.transport(), { joinUrl: 'https://michaelsturrup.com/grid-raiders/play.html' }).then((room) => {
  addPhone(1, '');
  addPhone(2, '');
  addPhone(3, room.code);
});
