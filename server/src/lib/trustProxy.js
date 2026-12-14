// Express "trust proxy" setting. Behind a host's proxy (Railway, Render,
// Heroku...) every request arrives from the proxy's address, so without this
// req.ip, and with it the rate limit, would be the same for every visitor.
//
// TRUST_PROXY can be a hop count ("1"), "true"/"false", or any value Express
// accepts ("loopback", a list of addresses). Left unset, it trusts one hop on
// Railway (detected by the RAILWAY_ENVIRONMENT* variables it sets) and nothing elsewhere, so a
// visitor can't fake their IP with an X-Forwarded-For header.
export function trustProxySetting(env = process.env) {
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) {
    const onRailway =
      env.RAILWAY_ENVIRONMENT_ID ||
      env.RAILWAY_ENVIRONMENT_NAME ||
      env.RAILWAY_ENVIRONMENT;
    return onRailway ? 1 : false;
  }
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}
