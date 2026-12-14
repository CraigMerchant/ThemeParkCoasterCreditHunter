import cors from "cors";

// Browsers send the Origin without a trailing slash, e.g.
// "https://hunter.themeparkatlas.app".
export const DEFAULT_ALLOWED_ORIGINS = [
  "https://coastercredithunter.netlify.app",
  "https://hunter.themeparkatlas.app",
];

// Any port on localhost, 127.0.0.1 or [::1], over http or https.
const LOCALHOST = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

// CORS_ORIGINS (comma-separated) adds more, e.g. a Netlify preview URL.
export function allowedOrigins(env = process.env) {
  const extra = (env.CORS_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return [...DEFAULT_ALLOWED_ORIGINS, ...extra];
}

export function isAllowedOrigin(
  origin: string | undefined,
  allowed = allowedOrigins(),
) {
  if (!origin) return false;
  return LOCALHOST.test(origin) || allowed.includes(origin.replace(/\/+$/, ""));
}

// Requests without an Origin (curl, server-to-server, health checks) are not
// browser cross-origin requests, so they pass through untouched. A browser
// request from any other origin gets no CORS headers, so the browser blocks it.
export function corsMiddleware() {
  const allowed = allowedOrigins();
  return cors({
    origin: (origin, callback) =>
      callback(null, !origin || isAllowedOrigin(origin, allowed)),
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Accept"],
    maxAge: 600,
  });
}
