import net from "node:net";

const HOUR_MS = 3_600_000;
/** Above this many addresses, those without a recent use are forgotten. */
const MANY_ADDRESSES = 10_000;

/**
 * Whom an address stands for: an IPv6 connection has a whole /64 network of
 * addresses to choose from, so its first four groups count as one.
 */
export function addressKey(address: string | undefined): string {
  const plain = (address ?? "unknown").replace(/%.*$/, "").replace(/^::ffff:(?=\d+\.)/i, "");
  if (net.isIP(plain) !== 6) return plain;
  // URL parsing writes every address the same way (lower case, no leading zeros).
  const [head, tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split("::");
  const first = head ? head.split(":") : [];
  const last = tail ? tail.split(":") : [];
  const groups = tail === undefined ? first : [...first, ...Array<string>(8 - first.length - last.length).fill("0"), ...last];
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** Lets each address do something `perHour` times an hour. Counted in this process. */
export function hourlyLimit(perHour: number): (address: string | undefined) => boolean {
  const uses = new Map<string, number[]>();
  let nextCleaning = 0;
  return (address) => {
    const now = Date.now();
    const key = addressKey(address);
    const recent = (uses.get(key) ?? []).filter((at) => now - at < HOUR_MS);
    const allowed = recent.length < perHour;
    if (allowed) recent.push(now);
    uses.set(key, recent);
    if (uses.size > MANY_ADDRESSES && now >= nextCleaning) {
      nextCleaning = now + 60_000;
      for (const [each, times] of uses) if (times.every((at) => now - at >= HOUR_MS)) uses.delete(each);
    }
    return allowed;
  };
}
