import { theme, type PlayerLook } from '../config/theme';

/** Draw a player's colour + shape token into a new canvas element. */
export function tokenCanvas(colorIndex: number, size = 40): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  c.width = c.height = size * dpr;
  c.style.width = c.style.height = `${size}px`;
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  const lk = theme.players[colorIndex % theme.players.length];
  g.fillStyle = lk.color;
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#0b161d';
  drawShape(g, lk.shape, size / 2, size / 2, size / 4);
  return c;
}

export function drawShape(c: CanvasRenderingContext2D, shape: PlayerLook['shape'], x: number, y: number, r: number) {
  c.beginPath();
  const poly = (n: number, rot: number, rr = r) => {
    for (let i = 0; i < n; i++) {
      const a = rot + (i * 2 * Math.PI) / n;
      c[i ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a));
    }
    c.closePath();
  };
  switch (shape) {
    case 'circle': c.arc(x, y, r * 0.85, 0, Math.PI * 2); break;
    case 'square': c.rect(x - r * 0.75, y - r * 0.75, r * 1.5, r * 1.5); break;
    case 'triangle': poly(3, -Math.PI / 2, r * 1.05); break;
    case 'diamond': poly(4, 0, r); break;
    case 'hexagon': poly(6, 0, r * 0.9); break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rr = i % 2 ? r * 0.45 : r;
        c[i ? 'lineTo' : 'moveTo'](x + rr * Math.cos(a), y + rr * Math.sin(a));
      }
      c.closePath();
      break;
    case 'cross': {
      const a = r * 0.32;
      c.rect(x - r * 0.9, y - a, r * 1.8, a * 2);
      c.rect(x - a, y - r * 0.9, a * 2, r * 1.8);
      break;
    }
    case 'ring':
      c.arc(x, y, r * 0.85, 0, Math.PI * 2);
      c.moveTo(x + r * 0.45, y);
      c.arc(x, y, r * 0.45, 0, Math.PI * 2, true);
      break;
  }
  c.fill('evenodd');
}

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
