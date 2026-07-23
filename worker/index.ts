/**
 * Arcadia room server — a tiny Cloudflare Worker that upgrades WebSocket
 * requests at `/api/room?code=XXXX&max=N` and routes them to the Room Durable
 * Object for that code. Deploy with `npm run worker:deploy`, then point the
 * front-end at it via the VITE_ROOM_URL build variable (see README).
 */
import { Room } from './room';
import type { Env } from './room';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS });
    }

    if (url.pathname === '/api/room') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426, headers: CORS });
      }
      const code =
        (url.searchParams.get('code') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) ||
        'LOBBY';
      const id = env.ROOMS.idFromName(code);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'arcadia-rooms' }), {
        headers: { 'content-type': 'application/json', ...CORS },
      });
    }

    return new Response('Not found', { status: 404, headers: CORS });
  },
};

export { Room };
