// @ts-check
/**
 * The caller's address for rate limiting. x-real-ip is believed only when the
 * peer is loopback (the reverse proxy) and the header is a single value.
 * @param {{ socket: { remoteAddress?: string }, headers: Record<string, string | string[] | undefined> }} req
 */
export function clientAddress(req) {
  const peer = req.socket.remoteAddress ?? "";
  const real = req.headers["x-real-ip"];
  const loopback = peer === "127.0.0.1" || peer === "::1";
  const single = typeof real === "string" && real !== "" && !real.includes(",");
  return loopback && single ? real : peer;
}
