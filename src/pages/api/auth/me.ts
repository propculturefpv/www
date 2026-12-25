import type { APIRoute } from "astro";
import { readViewer } from "../../../lib/auth/viewer.ts";

export const prerender = false;

/**
 * What a page asks to decide between showing "sign in" and a member's name.
 *
 * Deliberately thin: memberId and handle are the only two things a page ever
 * needs to render a signed-in state, and both already ride in the session
 * cookie (see session.ts), so answering this never touches the database.
 * Nothing else about a member is returned, secret or not: an avatar URL,
 * provider, or Discord id has no reader here, so there is no reason to widen
 * this response to carry them.
 */
export const GET: APIRoute = async ({ request }) => {
  const viewer = await readViewer(request);

  const body = viewer.signedIn
    ? { signedIn: true as const, memberId: viewer.session.memberId, handle: viewer.session.handle }
    : { signedIn: false as const };

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // A cached "signed out" response served back to someone who just
      // signed in (or the reverse, after signing out) is a confusing bug to
      // chase, so this is never allowed to sit at an edge.
      "cache-control": "no-store",
    },
  });
};
