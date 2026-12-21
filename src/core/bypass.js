// "Admin force close": while the cascade of a project admin closes a child item, a short-lived
// record tells the CoOwn workflow validator to let that one transition through.
export const BYPASS_TTL_MS = 120 * 1000;

export function makeBypass(actorId, parentKey, now = Date.now()) {
  return { actor: actorId, parent: parentKey, expires: now + BYPASS_TTL_MS };
}

export function bypassValid(record, now = Date.now()) {
  return Boolean(record?.actor) && Number(record.expires) > now;
}
