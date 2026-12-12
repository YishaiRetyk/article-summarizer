#!/usr/bin/env node
// Proof helper for issue #3, criterion 6 (not part of the app). A local stand-in for the Supabase
// URL that refuses every request and every Realtime socket until it is opened, then forwards
// everything to the real project. A local build pointed at it shows "database unavailable"; a
// request to /__proof-open, made by the page in the capture's steps just before "Try again" is
// pressed, lets that press recover.
//
// With "rest" as the third argument only the Data API is refused, and the Realtime socket goes
// through from the start, so a row inserted meanwhile reaches the page while its first read has
// failed (review F2). Each postgres_changes message the socket carries to the page is logged.
//
// With "empty" as the third argument it refuses nothing: the list read of public.summaries is
// answered with an empty result, as an empty table answers it, and everything else, the Realtime
// socket included, goes to the real project. It stands in for an empty database for the empty
// state, now that production holds summaries.
//
//   node proof/3/tools/unavailable-proxy.mjs <port> <https://<project>.supabase.co> [rest|empty]

import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const port = Number(process.argv[2]);
const target = new URL(process.argv[3]);
let open = false;
const mode = process.argv[4] ?? '';
const socketsAlways = mode === 'rest' || mode === 'empty';
if (mode === 'empty') open = true;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const server = http.createServer((req, res) => {
  if (req.url === '/__proof-open') {
    open = true;
    console.log('opened');
    res.writeHead(200, cors);
    res.end('open');
    return;
  }
  if (mode === 'empty' && req.url.startsWith('/rest/v1/summaries')) {
    const preflight = req.method === 'OPTIONS';
    console.log(`answered ${req.method} ${req.url.split('?')[0]} as an empty table`);
    res.writeHead(preflight ? 204 : 200, {
      ...cors,
      'access-control-allow-methods': 'GET, HEAD, OPTIONS',
      'content-type': 'application/json; charset=utf-8',
      'content-range': '*/0',
    });
    res.end(preflight ? '' : '[]');
    return;
  }
  if (!open) {
    console.log(`refused ${req.method} ${req.url.split('?')[0]}`);
    res.writeHead(503, cors);
    res.end('{"message":"unavailable for the proof"}');
    return;
  }
  const upstream = https.request(
    {
      host: target.host,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: target.host },
    },
    (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on('error', () => res.destroy());
  req.pipe(upstream);
});

server.on('upgrade', (req, socket, head) => {
  if (!open && !socketsAlways) {
    console.log(`refused socket ${req.url.split('?')[0]}`);
    socket.destroy();
    return;
  }
  const upstream = tls.connect(443, target.host, { servername: target.host }, () => {
    const headers = { ...req.headers, host: target.host };
    let request = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (const [name, value] of Object.entries(headers)) request += `${name}: ${value}\r\n`;
    upstream.write(`${request}\r\n`);
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
    console.log(`socket passed ${req.url.split('?')[0]}`);
  });
  // Frames from the server to the page are not masked, so the event name can be read in them.
  upstream.on('data', (chunk) => {
    if (chunk.includes('postgres_changes')) {
      const title = /"title":"([^"]*)"/.exec(chunk.toString('latin1'))?.[1] ?? '';
      console.log(`socket carried a postgres_changes message to the page: ${title}`);
    }
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.listen(port, '127.0.0.1', () =>
  console.log(
    mode === 'empty'
      ? `listening on ${port}, answering the list read as an empty table`
      : `listening on ${port}, closed${socketsAlways ? ' to the Data API only' : ''}`,
  ),
);
