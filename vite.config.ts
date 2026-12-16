import { defineConfig } from 'vitest/config';

// base './' keeps every asset path relative, so dist/ works when served from
// michaelsturrup.com/grid-raiders/ (or any other sub-path) without changes.
export default defineConfig({
  base: './',
  build: {
    rollupOptions: {
      input: {
        host: 'index.html',
        play: 'play.html',
        sim: 'sim.html',
      },
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
