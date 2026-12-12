#!/usr/bin/env node
// Proof helper (spec 13.6, and item 15 of spec 17): prints what Realtime sends for one INSERT on
// summaries, as the publishable key receives it, so the encoding of text[] and created_at can be
// read. It is not a test: CI never runs it.
//
//   node --env-file=.env.local scripts/prove/realtime-payload.mjs [--wait <ms>]
//
// Prints "SUBSCRIBED" once it listens; insert one row then. Prints two JSON documents and stops:
// "wire" is the message as the server sent it, before the client library converts anything, and
// "payload" is what the library hands to the page.

import { createClient } from '@supabase/supabase-js';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { wait: { type: 'string', default: '120000' } } });
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key) {
  console.error('Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
  process.exit(2);
}

// The raw message is read from the socket itself, before the library converts the record: a
// WebSocket that reports every postgres_changes message it receives.
class TappedWebSocket extends WebSocket {
  constructor(...args) {
    super(...args);
    this.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      // Version 2 of the protocol sends [join_ref, ref, topic, event, payload]; version 1 an object.
      const message = JSON.parse(event.data);
      const [name, payload] = Array.isArray(message)
        ? [message[3], message[4]]
        : [message.event, message.payload];
      if (name === 'postgres_changes') console.log(JSON.stringify({ wire: payload }, null, 2));
    });
  }
}

const client = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  realtime: { transport: TappedWebSocket },
});
const timer = setTimeout(() => {
  console.error('No insert arrived in time.');
  process.exit(1);
}, Number(values.wait));

client
  .channel('realtime-payload')
  .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'summaries' }, (payload) => {
    clearTimeout(timer);
    console.log(JSON.stringify({ payload }, null, 2));
    client.removeAllChannels().finally(() => process.exit(0));
  })
  .subscribe((status) => console.log(status));
