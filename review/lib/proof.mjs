// Reads the proof of a pull request from its checkout (spec 13.6): the manifest, every text
// evidence file it names, and the screenshots to attach. A path is read only when it stays
// inside the checkout; anything else is reported to the reviewer as a problem, not read.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, isAbsolute, join, sep } from 'node:path';
import { PACK_LIMIT_BYTES } from './pack.mjs';

const IMAGE_TYPES = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

// The real path of a file named relative to the checkout, or null when it is missing, is not a
// file, or lies outside the checkout (directly, or through a symbolic link).
function inside(checkout, path) {
  if (typeof path !== 'string' || path === '' || isAbsolute(path)) return null;
  try {
    const root = realpathSync(checkout);
    const real = realpathSync(join(root, path));
    if (!real.startsWith(root + sep) || !statSync(real).isFile()) return null;
    return real;
  } catch {
    return null;
  }
}

// The text of one file of the checkout, or null when `inside` refuses it.
export function readInside(checkout, path) {
  const file = inside(checkout, path);
  return file === null ? null : readFileSync(file, 'utf8');
}

// The size and the SHA-256 of one file of the checkout, or null when `inside` refuses it. A
// file that is not text is named in the pack by these.
export function measureInside(checkout, path) {
  const file = inside(checkout, path);
  if (file === null) return null;
  const bytes = readFileSync(file);
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function readProof(checkout, issueNumber) {
  const manifestPath = Number.isInteger(issueNumber) ? `proof/${issueNumber}/manifest.json` : null;
  const proof = {
    manifestPath,
    manifestText: null,
    commit: null, // the commit the manifest says the proof was captured against
    texts: [],
    images: [],
    problems: [],
  };

  const manifestFile = manifestPath === null ? null : inside(checkout, manifestPath);
  if (manifestFile === null) return proof;
  proof.manifestText = readFileSync(manifestFile, 'utf8');

  let manifest;
  try {
    manifest = JSON.parse(proof.manifestText);
  } catch {
    proof.problems.push('The manifest is not valid JSON, so no evidence file was read.');
    return proof;
  }

  if (typeof manifest?.commit === 'string' && /^[0-9a-f]{7,40}$/.test(manifest.commit)) {
    proof.commit = manifest.commit;
  }

  const seen = new Set();
  const once = (path) => !seen.has(path) && Boolean(seen.add(path));
  const addText = (path) => {
    if (!once(`text:${path}`)) return;
    const file = inside(checkout, path);
    if (file === null) {
      proof.texts.push({
        path,
        problem: 'The manifest names this file, but it is not in the checkout.',
      });
    } else if (statSync(file).size > PACK_LIMIT_BYTES) {
      // Larger than a whole pack may be: it cannot be handed over, and counts as left out.
      proof.texts.push({ path, tooLarge: statSync(file).size });
    } else {
      proof.texts.push({ path, text: readFileSync(file, 'utf8') });
    }
  };
  const addImage = (path) => {
    if (!once(`image:${path}`)) return;
    const file = inside(checkout, path);
    if (file === null || !IMAGE_TYPES.has(extname(file).toLowerCase())) {
      proof.problems.push(
        `The manifest names the screenshot ${path}, but no such image is in the checkout.`,
      );
    } else {
      proof.images.push({ path, file });
    }
  };

  const entries = Array.isArray(manifest?.entries) ? manifest.entries : [];
  for (const entry of entries) {
    for (const evidence of Array.isArray(entry?.evidence) ? entry.evidence : []) {
      if (evidence?.kind === 'screenshot') {
        addImage(evidence.path);
        if (evidence.text_path === undefined) {
          proof.problems.push(`The screenshot ${evidence.path} has no text version.`);
        } else {
          addText(evidence.text_path);
        }
      } else {
        addText(evidence?.path);
      }
    }
  }
  return proof;
}
