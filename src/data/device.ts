import { onProduction } from "./backend";

/*
 * This browser's device token, from its first password sign-in: with it, a profile with a PIN signs in with the PIN.
 * Switching profiles keeps it. Signing out removes it here and on the server.
 */
const DEVICE_KEY = onProduction ? "krida.device.production" : "krida.device";

export function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Linux";
  const browser = window.kridaDesktop ? "Krida" : /Edg\//.test(ua) ? "Edge" : /Firefox/.test(ua) ? "Firefox"
    : /Chrome/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "Browser";
  return `${browser} on ${os}`;
}

export function deviceToken() {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}

export function rememberDevice(token: string | null) {
  try {
    if (token) localStorage.setItem(DEVICE_KEY, token);
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    // Storage blocked: this browser signs in with the password.
  }
}
