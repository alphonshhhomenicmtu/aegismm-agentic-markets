export type Env = Record<string, string | undefined>;

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);
const FALSE_VALUES = new Set(["0", "false", "no", "off"]);

/**
 * Broadcasts only when DRY_RUN is explicitly false.
 * Missing or empty DRY_RUN stays in dry-run.
 */
export function isDryRun(env: Env): boolean {
  const raw = env.DRY_RUN ?? env.AEGIS_DRY_RUN;
  if (raw === undefined || raw.trim() === "") {
    return true;
  }
  const value = raw.trim().toLowerCase();
  if (TRUE_VALUES.has(value)) {
    return true;
  }
  if (FALSE_VALUES.has(value)) {
    return false;
  }
  throw new Error("DRY_RUN must be true or false");
}

export function readTrimmed(env: Env, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

/**
 * Strips secret material from error text. Never include the raw secret in the replacement.
 */
export function redactSecrets(
  message: string,
  secrets: Array<string | undefined>
): string {
  let redacted = message;
  for (const secret of secrets) {
    if (!secret) {
      continue;
    }
    const variants = new Set<string>([secret]);
    if (secret.startsWith("0x") || secret.startsWith("0X")) {
      variants.add(secret.slice(2));
    } else {
      variants.add(`0x${secret}`);
    }
    for (const variant of variants) {
      if (variant.length < 8) {
        continue;
      }
      redacted = redacted.split(variant).join("[redacted]");
    }
  }
  return redacted;
}

export function rethrowRedacted(error: unknown, secrets: Array<string | undefined>): never {
  const message = error instanceof Error ? error.message : String(error);
  const redacted = redactSecrets(message, secrets);
  const wrapped = new Error(redacted);
  throw wrapped;
}
