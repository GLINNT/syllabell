// The background check's last step: old state and what the school's page said in, new state and news out.
function sweep(before, text, now) {
  const old = JSON.parse(before), found = JSON.parse(text);
  if (found.error) return JSON.stringify({ state: null, fresh: [] });
  const { state, fresh } = update(old, found, now);
  return JSON.stringify({ state, fresh });
}
if (typeof module !== "undefined") module.exports = { sweep };
