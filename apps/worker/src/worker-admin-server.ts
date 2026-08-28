import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { IngestDeliveryBuffer } from './ingest-delivery-buffer';

export interface WorkerAdminServerOptions {
  secret: string;
  host?: string;
  port: number;
}

export function createWorkerAdminServer(
  deliveryBuffer: IngestDeliveryBuffer,
  secret: string
): Server {
  if (!secret.trim()) {
    throw new Error('Worker admin secret must not be empty.');
  }

  return createServer((request, response) => {
    void handleRequest(deliveryBuffer, secret, request, response);
  });
}

export async function startWorkerAdminServer(
  deliveryBuffer: IngestDeliveryBuffer,
  options: WorkerAdminServerOptions
) {
  const server = createWorkerAdminServer(deliveryBuffer, options.secret);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}

async function handleRequest(
  deliveryBuffer: IngestDeliveryBuffer,
  secret: string,
  request: IncomingMessage,
  response: ServerResponse
) {
  if (!authorized(request.headers.authorization, secret)) {
    sendJson(response, 401, { message: 'Unauthorized.' });
    return;
  }

  const url = new URL(request.url ?? '/', 'http://worker.local');
  const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

  if (request.method === 'GET' && url.pathname === '/health') {
    sendJson(response, 200, { status: 'ok', ...deliveryBuffer.stats() });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/dead-letters') {
    const offset = url.searchParams.get('offset');
    const limit = url.searchParams.get('limit');
    sendJson(
      response,
      200,
      deliveryBuffer.deadLetterPage(
        offset === null ? 0 : Number(offset),
        limit === null ? 50 : Number(limit)
      )
    );
    return;
  }

  if (request.method === 'POST' && url.pathname === '/dead-letters/replay-all') {
    sendJson(response, 200, { replayed: deliveryBuffer.replayAllDeadLetters() });
    return;
  }

  if (request.method === 'DELETE' && url.pathname === '/dead-letters') {
    sendJson(response, 200, { deleted: deliveryBuffer.clearDeadLetters() });
    return;
  }

  if (segments.length === 3 && segments[0] === 'dead-letters' && segments[2] === 'replay') {
    if (request.method !== 'POST') {
      sendJson(response, 405, { message: 'Method not allowed.' });
      return;
    }
    const replayed = deliveryBuffer.replayDeadLetter(segments[1]);
    sendJson(
      response,
      replayed ? 200 : 404,
      replayed ? { replayed: 1 } : { message: 'Not found.' }
    );
    return;
  }

  if (segments.length === 2 && segments[0] === 'dead-letters') {
    if (request.method !== 'DELETE') {
      sendJson(response, 405, { message: 'Method not allowed.' });
      return;
    }
    const deleted = deliveryBuffer.deleteDeadLetter(segments[1]);
    sendJson(response, deleted ? 200 : 404, deleted ? { deleted: 1 } : { message: 'Not found.' });
    return;
  }

  sendJson(response, 404, { message: 'Not found.' });
}

function authorized(authorization: string | undefined, secret: string) {
  const supplied = Buffer.from(authorization ?? '', 'utf8');
  const expected = Buffer.from(`Bearer ${secret}`, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  response.end(JSON.stringify(body));
}
