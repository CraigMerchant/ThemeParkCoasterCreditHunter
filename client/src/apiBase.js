export const DEFAULT_API_URL = "http://localhost:4000";

// The API's base URL from VITE_API_URL, without a trailing slash, falling
// back to the local API.
export function apiBase(value) {
  const url = (value ?? "").trim().replace(/\/+$/, "");
  return url || DEFAULT_API_URL;
}
