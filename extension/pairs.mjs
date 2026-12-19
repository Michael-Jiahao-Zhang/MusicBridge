import { normalize } from "./smart.mjs";
const endpoint = (account, list) => [account.sf, list.id];
const key = (entry) => JSON.stringify(entry);
export function remember(saved, a, left, b, right) {
  const x = endpoint(a, left),
    y = endpoint(b, right);
  const match = new Set([key(x), key(y)]);
  const retained = saved.filter(
    (pair) => !pair.some((item) => match.has(key(item))),
  );
  if (!saved.some((pair) => pair.every((item) => match.has(key(item)))))
    retained.push([x, y]);
  return retained;
}
export function pairLists(a, b, saved = []) {
  if (!a || !b || a.snapshot || b.snapshot) return [];
  const right = b.lists.filter((p) => p.editable === true);
  const byName = (list, p) =>
    list.filter((item) => normalize(item.name) === normalize(p.name));
  const result = [],
    used = new Set();
  for (const left of a.lists) {
    const src = key(endpoint(a, left));
    const pair = saved.find((entry) => entry.some((e) => key(e) === src));
    const target =
      pair &&
      right.find((p) =>
        pair.some((e) => key(e) !== src && key(e) === key(endpoint(b, p))),
      );
    if (target && !used.has(target.id)) {
      result.push({ left, right: target, manual: true });
      used.add(target.id);
    }
  }
  for (const left of a.lists) {
    if (
      !normalize(left.name) ||
      byName(a.lists, left).length !== 1 ||
      result.some((p) => p.left.id === left.id)
    )
      continue;
    const matches = byName(right, left);
    if (matches.length !== 1 || used.has(matches[0].id)) continue;
    const target = matches[0];
    if (
      saved.some((pair) =>
        pair.some(
          (e) =>
            key(e) === key(endpoint(a, left)) ||
            key(e) === key(endpoint(b, target)),
        ),
      )
    )
      continue;
    result.push({ left, right: target, manual: false });
  }
  return result;
}
