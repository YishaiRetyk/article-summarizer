import 'server-only';

/** A media type as the Fetch standard extracts it from a `Content-Type` header. */
export type MediaType = {
  /** `type/subtype`, lower-cased. */
  essence: string;
  /** The `charset` parameter as written, if the media type that decides has one. */
  charset?: string;
};

/**
 * The media type of a `Content-Type` header, by the Fetch standard's "extract a MIME type": the
 * header is split on the commas outside quoted strings, each value is parsed as a MIME type,
 * and the LAST valid one decides (`*\/*` and values that do not parse are skipped). So a header
 * combined from several, `text/html; charset=utf-8, application/pdf`, is a PDF. When the last
 * valid value has the same essence as the one before it and names no charset, the earlier
 * charset is kept, as the standard says. Null when no value parses.
 */
export function extractMediaType(header: string | null): MediaType | null {
  if (header === null) return null;
  let decided: MediaType | null = null;
  for (const value of splitHeaderValue(header)) {
    const parsed = parseMediaType(value);
    if (parsed === null || parsed.essence === '*/*') continue;
    if (decided !== null && parsed.essence === decided.essence && parsed.charset === undefined) {
      decided = { essence: parsed.essence, charset: decided.charset };
    } else {
      decided = parsed;
    }
  }
  return decided;
}

const HTTP_TAB_OR_SPACE = /^[\t ]+|[\t ]+$/g;
const HTTP_WHITESPACE = /^[\t\n\r ]+|[\t\n\r ]+$/g;
const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const QUOTED_STRING_TOKEN = /^[\t -~\u0080-ÿ]*$/;

/** Fetch's "get, decode, and split": commas inside a quoted string do not split. */
function splitHeaderValue(input: string): string[] {
  const values: string[] = [];
  let value = '';
  let at = 0;
  for (;;) {
    const stop = indexOfAny(input, '",', at);
    value += input.slice(at, stop);
    at = stop;
    if (at < input.length) {
      if (input[at] === '"') {
        const quoted = collectQuotedString(input, at);
        value += input.slice(at, quoted.end);
        at = quoted.end;
        if (at < input.length) continue;
      } else {
        at += 1; // past the comma
      }
    }
    values.push(value.replace(HTTP_TAB_OR_SPACE, ''));
    value = '';
    if (at >= input.length) return values;
  }
}

/**
 * The MIME Sniffing standard's "parse a MIME type", keeping only the charset. One leniency,
 * kept from the parser it replaces and shared with Chromium's: spaces around a parameter's `=`
 * are allowed (`charset = "windows-1255"`). It touches only the charset, never the essence.
 */
function parseMediaType(input: string): MediaType | null {
  const text = input.replace(HTTP_WHITESPACE, '');
  const slash = text.indexOf('/');
  if (slash === -1) return null;
  const type = text.slice(0, slash);
  let at = indexOfAny(text, ';', slash + 1);
  const subtype = text.slice(slash + 1, at).replace(/[\t\n\r ]+$/, '');
  if (!TOKEN.test(type) || !TOKEN.test(subtype)) return null;

  const essence = `${type}/${subtype}`.toLowerCase();
  let charset: string | undefined;
  while (at < text.length) {
    at += 1; // past the `;`
    while (/[\t\n\r ]/.test(text[at] ?? '')) at += 1;
    const nameEnd = indexOfAny(text, ';=', at);
    const name = text
      .slice(at, nameEnd)
      .replace(/[\t\n\r ]+$/, '')
      .toLowerCase();
    at = nameEnd;
    if (at >= text.length) break;
    if (text[at] === ';') continue;
    at += 1; // past the `=`
    while (/[\t\n\r ]/.test(text[at] ?? '')) at += 1;
    if (at >= text.length) break;
    let value: string;
    if (text[at] === '"') {
      const quoted = collectQuotedString(text, at);
      value = quoted.value;
      at = indexOfAny(text, ';', quoted.end);
    } else {
      const end = indexOfAny(text, ';', at);
      value = text.slice(at, end).replace(/[\t\n\r ]+$/, '');
      at = end;
      if (value === '') continue;
    }
    // The first charset is the one: the standard keeps a parameter's first value.
    if (name === 'charset' && charset === undefined && QUOTED_STRING_TOKEN.test(value)) {
      charset = value;
    }
  }
  return charset === undefined ? { essence } : { essence, charset };
}

/** The HTTP standard's quoted string from the `"` at `start`: its value, and where it ends. */
function collectQuotedString(input: string, start: number): { value: string; end: number } {
  let value = '';
  let at = start + 1;
  for (;;) {
    const stop = indexOfAny(input, '"\\', at);
    value += input.slice(at, stop);
    at = stop;
    if (at >= input.length) break;
    const quoteOrBackslash = input[at];
    at += 1;
    if (quoteOrBackslash === '\\') {
      if (at >= input.length) {
        value += '\\';
        break;
      }
      value += input[at];
      at += 1;
    } else {
      break;
    }
  }
  return { value, end: at };
}

/** The index of the first of `characters` at or after `from`, or the input's length. */
function indexOfAny(input: string, characters: string, from: number): number {
  for (let at = from; at < input.length; at += 1) {
    if (characters.includes(input[at])) return at;
  }
  return input.length;
}
