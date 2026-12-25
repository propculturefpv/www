import { requireSession } from "../auth/viewer.ts";
import type { CollectionRow } from "./collection.ts";
import { hashToken, safeEqual } from "./id.ts";
import type { ClipMeta } from "./meta.ts";

/**
 * "May this request manage this thing?"
 *
 * Clips and collections answer that question differently because they were
 * built at different times, and both answers have to keep working:
 *
 *   - A clip's original proof is the owner token, minted at create, handed back
 *     once, and stored only as its SHA-256 on the object. The only cleartext
 *     copy lives in the uploader's browser, which is exactly the problem: a
 *     pilot who uploaded from a laptop had no way to touch that clip from their
 *     phone, because the token is not on the phone and never can be.
 *   - A clip now also records the member who uploaded it, so a session is a
 *     second, device-independent proof. Either one is enough.
 *
 * Clips uploaded before `memberId` existed carry an empty string there. An
 * empty `memberId` must never match anybody: it is "we do not know who uploaded
 * this", not "anyone may have it". Those clips keep working through the token
 * exactly as before, which is the whole compatibility story, and getting this
 * check backwards would hand every signed-in member every legacy clip on the
 * site.
 */

/** True when this request may manage this clip: right token, or the member who uploaded it. */
export async function ownsClip(request: Request, meta: ClipMeta): Promise<boolean> {
  const token = request.headers.get("x-clip-token");
  // Constant time, because this route can be called as often as anyone likes
  // and a length-or-prefix comparison would leak the hash a byte at a time. Do
  // not simplify this to `===`.
  if (token && safeEqual(await hashToken(token), meta.ownerHash)) return true;

  // Checked before the session is read, so a legacy clip can never be claimed
  // by whoever happens to be signed in. See the note above.
  if (!meta.memberId) return false;

  const session = await requireSession(request);
  return session !== null && session.memberId === meta.memberId;
}

/**
 * True when this session owns the collection row.
 *
 * There is no token path here. Collections were introduced after sign-in
 * existed, so a collection has always had exactly one owner and it has always
 * been a member. The empty-string guard is the same reflex as above rather than
 * a case that should occur: `member_id` is written on insert from the session,
 * so a blank one means a row we cannot attribute, and an unattributable row
 * belongs to nobody.
 */
export async function ownsCollection(
  request: Request,
  row: CollectionRow,
): Promise<boolean> {
  if (!row.memberId) return false;

  const session = await requireSession(request);
  return session !== null && session.memberId === row.memberId;
}
