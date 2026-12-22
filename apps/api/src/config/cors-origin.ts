/** Allowed CORS origins from comma-separated env values; any origin when none are set. */
export function corsOrigin(...values: (string | undefined)[]): string[] | true {
  const origins = values
    .flatMap((value) => (value ?? '').split(','))
    .map((origin) => origin.trim())
    .filter(Boolean);
  return origins.length ? origins : true;
}
