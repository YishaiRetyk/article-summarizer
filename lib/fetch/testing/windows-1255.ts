/**
 * Encodes test text as windows-1255, the legacy Hebrew encoding, since Node can only decode it.
 * ASCII is one byte unchanged; the letters alef to tav (U+05D0 to U+05EA) are the bytes 0xE0 to
 * 0xFA. Anything else is refused, so a fixture cannot go wrong silently.
 */
export function windows1255(text: string): Uint8Array {
  return Uint8Array.from(Array.from(text), (character) => {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x80) return code;
    if (code >= 0x05d0 && code <= 0x05ea) return code - 0x05d0 + 0xe0;
    throw new Error(`windows1255: no byte for ${JSON.stringify(character)} in this test helper`);
  });
}
