// Two edits to one project, put together.
//
// The MCP tools and an open window write the same file. When both changed it
// since they last agreed, each knows what it started from, so the two sets of
// changes can be told apart: `base` is that common ancestor, `mine` is this
// window, `theirs` is the file. The document is maps keyed by id and lists of
// records that carry an id, so the merge goes record by record and field by
// field. Where both changed the very same field, this window wins: it is the
// one with somebody looking at it.

const isMap = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isRecords = (value) => Array.isArray(value) && value.every(entry => isMap(entry) && typeof entry.id === 'string');
const byId = (records) => new Map((records || []).map(record => [record.id, record]));

function mergeMaps(base, mine, theirs) {
  const out = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const value = mergeValue(base?.[key], mine[key], theirs[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function mergeRecords(base, mine, theirs) {
  const [was, here, there] = [byId(base), byId(mine), byId(theirs)];
  const order = (list) => (list || []).map(record => record.id).filter(id => was.has(id) && here.has(id) && there.has(id));
  // Whoever reordered the records both still have decides the order.
  const [lead, other] = same(order(mine), order(base)) ? [theirs, mine] : [mine, theirs];
  const ids = lead.map(record => record.id);
  other.forEach((record, index) => {
    if (ids.includes(record.id)) return;
    // A record only one side has goes after whatever it followed there.
    let at = -1;
    for (let before = index - 1; before >= 0 && at < 0; before -= 1) at = ids.indexOf(other[before].id);
    ids.splice(at + 1, 0, record.id);
  });
  return ids
    .map(id => mergeValue(was.get(id), here.get(id), there.get(id)))
    .filter(record => record !== undefined);
}

function mergeValue(base, mine, theirs) {
  if (same(mine, theirs) || same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  // Deleted on one side and edited on the other: the edit is kept.
  if (mine === undefined) return theirs;
  if (theirs === undefined) return mine;
  if (isMap(mine) && isMap(theirs)) return mergeMaps(isMap(base) ? base : {}, mine, theirs);
  if (isRecords(mine) && isRecords(theirs)) return mergeRecords(isRecords(base) ? base : [], mine, theirs);
  return mine;
}

export function mergeEdits(base, mine, theirs) {
  return mergeMaps(base || {}, mine, theirs);
}
