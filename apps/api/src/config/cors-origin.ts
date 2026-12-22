/**
 * Allowed CORS origins, from comma-separated env values. Any origin while `WEB_ORIGIN` is unset
 * (local dev), even if `ADMIN_ORIGIN` is set: listing only the admin app would block the web app.
 */
export function corsOrigin(webOrigin?: string, adminOrigin?: string): string[] | true {
  const web = splitOrigins(webOrigin);
  return web.length ? [...web, ...splitOrigins(adminOrigin)] : true;
}

function splitOrigins(value = ''): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
