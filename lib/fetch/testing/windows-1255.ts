/**
 * Encodes test text as windows-1255, which Node can only decode. ASCII is one byte unchanged;
 * the Hebrew letters alef to tav (U+05D0 to U+05EA) are the bytes 0xE0 to 0xFA.
 */
export function windows1255(text: string): Uint8Array {
  return Uint8Array.from(text, (character) => {
    const code = character.charCodeAt(0);
    if (code >= 0x80 && (code < 0x05d0 || code > 0x05ea))
      throw new Error(`no byte for ${character}`);
    return code < 0x80 ? code : code - 0x05d0 + 0xe0;
  });
}
