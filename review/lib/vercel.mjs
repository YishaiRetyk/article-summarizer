// What the script asks of Vercel, through the `vercel` CLI of the machine that runs the review.
// A commit status from Vercel is the same for a production build and for a preview, so the
// environment of the deployment it links to is read from Vercel's own record of it.

import { VERCEL_SCOPE } from './decide.mjs';

// Vercel's record of one deployment, as `vercel inspect --json` prints it: among others its id,
// the name of its project, its target (`production` or `preview`) and its state.
export function readDeployment(exec, id) {
  if (!/^[A-Za-z0-9]+$/.test(String(id))) throw new Error('Not a deployment id.');
  const output = exec('vercel', ['inspect', `dpl_${id}`, '--scope', VERCEL_SCOPE, '--json']);
  return JSON.parse(output);
}
