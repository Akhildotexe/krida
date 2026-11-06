// The Quest's browser reports its controllers' laser (and a hand's pinch) as touch, though it draws a cursor and points
// like a mouse. A finger's gestures on it fire by accident: in November 2026 two trigger presses on a side of the picture
// meant to bring up the controls skipped the film instead, as a phone's double tap does.
const quest = typeof navigator !== "undefined" && /OculusBrowser/.test(navigator.userAgent);

/** Whether a pointer is a finger on a screen, rather than a mouse or something that acts like one. */
export const isFinger = (e: { pointerType: string }) => e.pointerType !== "mouse" && !quest;
