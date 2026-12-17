# 4D TAG
Online multiplayer 3D tag game (2–4 players). See PLAN.md for architecture and phases.

## Run (needs Node.js 18+)
    npm install
    npm run build -w client
    cd server && npx tsx src/index.ts
Open http://localhost:3000 (change with PORT=xxxx). One player creates a room, others join with the code.

## Play over the internet
Run the same commands on a VPS (or forward the port) and share http://<server-ip>:3000.

## Dev
    npm run dev:client      # Vite on :5173 (start the server too)
    cd server && npx tsx test/movement.test.ts

Controls: WASD, Shift sprint, Space jump (x2), Ctrl crouch/slide, E or right mouse = grapple, 1-4 = your class gadgets (grenades included; pick your class in Customize).
