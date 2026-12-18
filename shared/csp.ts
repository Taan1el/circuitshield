// The Content-Security-Policy for the app page. The Pages build puts it in a
// meta tag, and the Express server sends the same policy as a header.
export const APP_CSP = "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'none'";

/** Directives only a header can carry, since a meta tag ignores them. */
export const HEADER_ONLY_CSP = "object-src 'none'; frame-ancestors 'none'";
