/**
 * Emberfall delve server entry point.
 *   npm --prefix server run start   (tsx src/index.ts)
 *   npm --prefix server run dev     (tsx watch src/index.ts, reload on change)
 * Listens on localhost only by default: ws://127.0.0.1:2567 (DELVE_HOST / DELVE_PORT to change).
 * The single-player game server (server.mjs) is separate and keeps working without this process.
 */
import { Server } from 'colyseus';
import { DelveRoom } from './DelveRoom.ts';
import { DELVE_HOST, DELVE_PORT, DELVE_ROOM_NAME } from '../../shared/delve.ts';

const port = Number(process.env.DELVE_PORT || DELVE_PORT);
const host = process.env.DELVE_HOST || DELVE_HOST;

const server = new Server({
  greet: false,
  express: (app) => {
    app.get('/health', (_req: any, res: any) => {
      res.json({ ok: true, room: DELVE_ROOM_NAME, host, port });
    });
  },
});

server.define(DELVE_ROOM_NAME, DelveRoom);

const shutdown = async (): Promise<void> => {
  try {
    await server.gracefullyShutdown(false);
  } catch {
    /* ignore */
  }
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

try {
  await server.listen(port, host);
  console.log(`\n  Emberfall Delve Server (Colyseus)`);
  console.log(`  Room:    ${DELVE_ROOM_NAME}  (one room = one live delve)`);
  console.log(`  URL:     ws://${host}:${port}`);
  console.log(`  Health:  http://${host}:${port}/health`);
  console.log(`  Mode:    localhost only (set DELVE_HOST / DELVE_PORT to change)\n`);
} catch (err) {
  console.error('[delve-server] failed to start:', err);
  process.exit(1);
}
