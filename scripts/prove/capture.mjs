#!/usr/bin/env node
// Proof capture (spec 13.6). Opens one URL in a headless browser that is already installed on
// this machine, and saves a screenshot with the page's visible text beside it. `/prove` calls it.
// It is not a test suite: CI never runs it, and it downloads no browser.
//
//   node scripts/prove/capture.mjs --url <url> --browser chrome|firefox --out <path, no extension>
//     [--viewport 1280x900] [--full-page] [--wait <ms>]
//     [--header 'Name: value']... [--cookie 'name=value']...
//
// Writes <out>.png and <out>.txt (document.body.innerText), and prints one line of JSON: the
// browser, the URL asked for, the URL reached, the HTTP status, the title, the names of the
// cookies set (never their values) and the two paths.
//
// --steps <file.json> keeps the page open after that first shot and runs a list of steps, so one
// page can be captured before and after something happens to it (a row inserted elsewhere, a
// hover, a press). Each step is one object:
//   { "shot": "<name>" }                 writes <out>-<name>.png and <out>-<name>.txt
//   { "eval": "<expression>", "label": "<text>" }
//                                        logs the expression's value (JSON) to <out>-steps.txt
//   { "waitFor": "<expression>", "timeout": <ms> }   polls until it is truthy (default 120 s)
//   { "sleep": <ms> }
//   { "viewport": "390x800" }
//   { "hosts": true }                    logs every host the page has sent a request to, and
//                                        apart from those, every host it opened a WebSocket to
//   { "requests": "<text>" }             logs every request URL holding that text, decoded
//   { "hover": "<selector>" }, { "click": "<selector>" }, { "press": "<key>" }   Chrome only
// A file <out>-ready is written once the first shot is taken, so whoever makes the change can
// wait for it.
// --header and --cookie open a preview that sits behind a login; give them from the environment,
// never from a file in the repo. A header goes only to the origin of --url: a request the page
// makes to any other origin does not carry it. A cookie is set for the host of --url, always with
// the Secure attribute, so the browser never sends it over plain http; the script reads back
// what the browser stored and stops if it is not Secure. Neither is accepted for a plain http
// URL, unless it is this machine's.

import { spawn } from 'node:child_process';
import {
  accessSync,
  appendFileSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import {
  chromeCookie,
  firefoxCookie,
  mayCarryCredentials,
  sameOrigin,
  storedCredentials,
} from './credentials.mjs';

const TIMEOUT_MS = 60_000;

function fail(message) {
  console.error(message);
  process.exit(2);
}

function readArguments() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string' },
      browser: { type: 'string' },
      out: { type: 'string' },
      viewport: { type: 'string', default: '1280x900' },
      'full-page': { type: 'boolean', default: false },
      wait: { type: 'string', default: '0' },
      header: { type: 'string', multiple: true, default: [] },
      cookie: { type: 'string', multiple: true, default: [] },
      steps: { type: 'string' },
    },
  });
  const size = /^(\d+)x(\d+)$/.exec(values.viewport);
  if (!values.url || !/^https?:\/\//.test(values.url)) fail('--url must be an http or https URL.');
  if (values.browser !== 'chrome' && values.browser !== 'firefox') {
    fail('--browser must be chrome or firefox.');
  }
  if (!values.out) fail('--out must be the path of the output, without an extension.');
  if (!size) fail('--viewport must look like 1280x900.');
  if (!/^\d+$/.test(values.wait)) fail('--wait must be a number of milliseconds.');
  if (values.header.length + values.cookie.length > 0 && !mayCarryCredentials(values.url)) {
    fail('--header and --cookie are sent only over https, or to this machine.');
  }
  const pair = (text, separator, flag) => {
    const at = text.indexOf(separator);
    if (at < 1) fail(`${flag} must look like name${separator}value.`);
    return { name: text.slice(0, at).trim(), value: text.slice(at + 1).trim() };
  };
  return {
    url: values.url,
    browser: values.browser,
    out: resolve(values.out),
    width: Number(size[1]),
    height: Number(size[2]),
    fullPage: values['full-page'],
    wait: Number(values.wait),
    headers: values.header.map((header) => pair(header, ':', '--header')),
    cookies: values.cookie.map((cookie) => pair(cookie, '=', '--cookie')),
    steps: values.steps ? JSON.parse(readFileSync(values.steps, 'utf8')) : [],
  };
}

function findOnPath(names) {
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    for (const name of names) {
      try {
        accessSync(join(directory, name), constants.X_OK);
        return join(directory, name);
      } catch {
        // keep looking
      }
    }
  }
  return fail(`None of these is installed: ${names.join(', ')}.`);
}

async function withChrome(options, capture) {
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    executablePath: findOnPath(['google-chrome', 'google-chrome-stable', 'chromium']),
    headless: true,
    args: ['--hide-scrollbars'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: options.width, height: options.height });
    const { hostname, origin } = new URL(options.url);
    const requests = [];
    const sockets = [];
    page.on('request', (request) => requests.push(request.url()));
    // A WebSocket handshake is not a request event in Puppeteer: the DevTools protocol reports it.
    const devtools = await page.createCDPSession();
    await devtools.send('Network.enable');
    devtools.on('Network.webSocketCreated', ({ url }) => sockets.push(url));
    // Copy is proved by reading the clipboard back.
    await browser
      .defaultBrowserContext()
      .overridePermissions(origin, [
        'clipboard-read',
        'clipboard-write',
        'clipboard-sanitized-write',
      ]);
    if (options.headers.length > 0) {
      const extra = Object.fromEntries(
        options.headers.map(({ name, value }) => [name.toLowerCase(), value]),
      );
      await page.setRequestInterception(true);
      page.on('request', (request) => {
        const overrides = sameOrigin(request.url(), origin)
          ? { headers: { ...request.headers(), ...extra } }
          : {};
        request.continue(overrides).catch(() => {});
      });
    }
    for (const cookie of options.cookies) {
      await browser.setCookie(chromeCookie(cookie, hostname));
    }
    const cookies = storedCredentials(options.cookies, await browser.cookies());
    const response = await page.goto(options.url, { waitUntil: 'load', timeout: TIMEOUT_MS });
    return await capture({
      cookies,
      status: response?.status() ?? null,
      evaluate: (expression) => page.evaluate(expression),
      screenshot: async () => Buffer.from(await page.screenshot({ fullPage: options.fullPage })),
      requests: () => requests,
      sockets: () => sockets,
      setViewport: (width, height) => page.setViewport({ width, height }),
      act: async (step) => {
        if (step.hover) await page.hover(step.hover);
        else if (step.click) await page.click(step.click);
        else if (step.press) await page.keyboard.press(step.press);
      },
    });
  } finally {
    await browser.close();
  }
}

// Firefox is driven over WebDriver BiDi on a plain WebSocket. Its profile is made beside the
// output and removed afterwards: a Firefox installed as a snap cannot read the system's
// temporary directory.
async function withFirefox(options, capture) {
  const profile = mkdtempSync(join(dirname(options.out), '.capture-firefox-'));
  writeFileSync(join(profile, 'user.js'), 'user_pref("remote.active-protocols", 1);\n');
  const port = 9300 + Math.floor(Math.random() * 600);
  const firefox = spawn(
    findOnPath(['firefox']),
    ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', String(port)],
    { stdio: 'ignore' },
  );
  let socket;
  try {
    const deadline = Date.now() + TIMEOUT_MS;
    while (!socket) {
      try {
        socket = await new Promise((opened, refused) => {
          const candidate = new WebSocket(`ws://127.0.0.1:${port}/session`);
          candidate.addEventListener('open', () => opened(candidate));
          candidate.addEventListener('error', () => refused(new Error('not yet')));
        });
      } catch {
        if (Date.now() > deadline) throw new Error('Firefox did not open its BiDi socket.');
        await sleep(250);
      }
    }

    const { hostname, origin } = new URL(options.url);
    const requests = [];
    const sockets = [];
    const text = (value) => ({ type: 'string', value });
    const extra = options.headers.map(({ name, value }) => ({ name, value: text(value) }));

    let lastId = 0;
    const waiting = new Map();
    const statusOf = new Map(); // navigation id -> HTTP status
    const send = (method, params = {}) =>
      new Promise((done, failed) => {
        lastId += 1;
        waiting.set(lastId, { done, failed });
        socket.send(JSON.stringify({ id: lastId, method, params }));
      });
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && waiting.has(message.id)) {
        const { done, failed } = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.type === 'error') failed(new Error(`${message.error}: ${message.message}`));
        else done(message.result);
      } else if (message.method === 'network.responseCompleted' && message.params.navigation) {
        statusOf.set(message.params.navigation, message.params.response.status);
      } else if (message.method === 'network.beforeRequestSent') {
        // Firefox reports a WebSocket's opening handshake as an http(s) request: it carries
        // Sec-WebSocket-Key and Sec-Fetch-Mode: websocket (it shows no Upgrade header here).
        const { url, headers = [] } = message.params.request;
        const header = (name) =>
          headers.find((h) => h.name.toLowerCase() === name)?.value?.value ?? '';
        const socket =
          header('sec-websocket-key') !== '' || /websocket/i.test(header('sec-fetch-mode'));
        (socket || /^wss?:/.test(url) ? sockets : requests).push(url);
      }
      if (message.method === 'network.beforeRequestSent' && message.params.isBlocked) {
        // Every request waits here; only one to the target's own origin gets the extra headers.
        const { request, url, headers } = message.params.request;
        const overrides = sameOrigin(url, origin) ? { headers: [...headers, ...extra] } : {};
        send('network.continueRequest', { request, ...overrides }).catch(() => {});
      }
    });

    await send('session.new', { capabilities: {} });
    await send('session.subscribe', {
      events: ['network.responseCompleted', 'network.beforeRequestSent'],
    });
    const { context } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.setViewport', {
      context,
      viewport: { width: options.width, height: options.height },
    });
    if (extra.length > 0) {
      await send('network.addIntercept', { phases: ['beforeRequestSent'], contexts: [context] });
    }
    for (const cookie of options.cookies) {
      await send('storage.setCookie', { cookie: firefoxCookie(cookie, hostname) });
    }
    const stored = options.cookies.length > 0 ? (await send('storage.getCookies', {})).cookies : [];
    const cookies = storedCredentials(options.cookies, stored);
    const navigation = await send('browsingContext.navigate', {
      context,
      url: options.url,
      wait: 'complete',
    });

    const evaluate = async (expression) => {
      const result = await send('script.evaluate', {
        expression: `JSON.stringify(${expression})`,
        target: { context },
        awaitPromise: false,
        resultOwnership: 'none',
      });
      if (result.type !== 'success') throw new Error('Firefox could not evaluate the page.');
      return JSON.parse(result.result.value);
    };
    return await capture({
      cookies,
      status: statusOf.get(navigation.navigation) ?? null,
      evaluate,
      screenshot: async () => {
        const shot = await send('browsingContext.captureScreenshot', {
          context,
          origin: options.fullPage ? 'document' : 'viewport',
        });
        return Buffer.from(shot.data, 'base64');
      },
      requests: () => requests,
      sockets: () => sockets,
      setViewport: (width, height) =>
        send('browsingContext.setViewport', { context, viewport: { width, height } }),
      act: async () => {
        throw new Error('hover, click and press are for Chrome only.');
      },
    });
  } finally {
    try {
      socket?.close();
    } catch {
      // the browser is being stopped anyway
    }
    firefox.kill('SIGTERM');
    await sleep(800);
    rmSync(profile, { recursive: true, force: true });
  }
}

const options = readArguments();
mkdirSync(dirname(options.out), { recursive: true });
const withBrowser = options.browser === 'chrome' ? withChrome : withFirefox;

// The steps of --steps, after the first shot.
async function runSteps(page) {
  const log = `${options.out}-steps.txt`;
  writeFileSync(log, '');
  const note = (line) => appendFileSync(log, `${line}\n`);
  const saveShot = async (name) => {
    const visibleText = await page.evaluate('document.body.innerText');
    writeFileSync(
      `${options.out}-${name}.txt`,
      visibleText.endsWith('\n') ? visibleText : `${visibleText}\n`,
    );
    writeFileSync(`${options.out}-${name}.png`, await page.screenshot());
    note(`shot ${name}`);
  };
  for (const step of options.steps) {
    if (step.shot) await saveShot(step.shot);
    else if (step.eval) {
      note(`${step.label ?? step.eval}: ${JSON.stringify(await page.evaluate(step.eval))}`);
    } else if (step.waitFor) {
      const deadline = Date.now() + (step.timeout ?? 120_000);
      while (!(await page.evaluate(`!!(${step.waitFor})`))) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${step.waitFor}`);
        await sleep(250);
      }
      note(`waited for ${step.waitFor}`);
    } else if (step.sleep) await sleep(step.sleep);
    else if (step.viewport) {
      const [width, height] = step.viewport.split('x').map(Number);
      await page.setViewport(width, height);
      note(`viewport ${step.viewport}`);
    } else if (step.hosts) {
      const hostsOf = (urls) => [...new Set(urls.map((u) => new URL(u).host))].sort();
      note(`hosts: ${JSON.stringify(hostsOf(page.requests()))}`);
      note(`websocket hosts: ${JSON.stringify(hostsOf(page.sockets()))}`);
    } else if (step.requests) {
      for (const url of page.requests().filter((u) => u.includes(step.requests))) {
        note(`request: ${decodeURIComponent(url)}`);
      }
    } else {
      await page.act(step);
      note(`did ${JSON.stringify(step)}`);
    }
  }
}

const result = await withBrowser(options, async (page) => {
  const { cookies, status, evaluate, screenshot } = page;
  if (options.wait > 0) await sleep(options.wait);
  const visibleText = await evaluate('document.body.innerText');
  writeFileSync(
    `${options.out}.txt`,
    visibleText.endsWith('\n') ? visibleText : `${visibleText}\n`,
  );
  writeFileSync(`${options.out}.png`, await screenshot());
  if (options.steps.length > 0) {
    writeFileSync(`${options.out}-ready`, '');
    await runSteps(page);
  }
  return {
    browser: options.browser,
    url: options.url,
    final_url: await evaluate('location.href'),
    status,
    title: await evaluate('document.title'),
    viewport: `${options.width}x${options.height}`,
    cookies,
    png: relative(process.cwd(), `${options.out}.png`),
    txt: relative(process.cwd(), `${options.out}.txt`),
  };
});
console.log(JSON.stringify(result));
