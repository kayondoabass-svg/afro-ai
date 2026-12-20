---
name: web-games
description: Use when creating or modifying browser-based games, HTML5 Canvas/WebGL loops, game physics, scoring, controls, or audio in Afro AI. Do not use for standard business apps or dashboards.
---

# Web Games Conventions

## Core Rules
1. **Delta-time game loop:** Drive movement and animations with `requestAnimationFrame` and capped delta time (`dt`) so gameplay runs consistently across 60Hz and 120Hz displays.
2. **Clean state machine:** Explicitly manage `title`, `playing`, `paused`, and `game_over` states. Reset score, timers, entities, and listeners cleanly on restart.
3. **Dual controls:** Support both desktop (keyboard/mouse) and mobile (touch/tap/on-screen controls) when the genre allows. Prevent default browser scrolling on arrow/space keys during play.
4. **Instant playability:** Keep the start screen simple with a clear **Play** button, concise 1-line controls hint, visible score/HUD, and immediate restart on game over.
5. **Performance & audio hygiene:** Clean up animation frames/event listeners on unmount, reuse objects where heavy, and gate sound effects behind a user gesture with a mute toggle.

## Verification Checklist
- [ ] Start, pause, game-over, and instant restart work with zero leftover state.
- [ ] Controls work smoothly on both keyboard and touch screens.
- [ ] No runaway animation loops or memory leaks after restarting.
