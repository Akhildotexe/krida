import { onProduction } from "./backend";

/*
 * This browser's device token, from its first password sign-in: with it, a profile with a PIN signs in with the PIN.
 * It outlives signing out (that's the point), and stays one per browser: sign-ins send it back rather than get a new one.
 */
const DEVICE_KEY = onProduction ? "krida.device.production" : "krida.device";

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
