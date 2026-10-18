/**
 * A short tap of the phone's motor, for a gesture that took: a long press, a seek, a pinch snapping. Android only;
 * iPhones give pages no vibration, and there it does nothing.
 */
export const tick = (ms = 8) => {
  navigator.vibrate?.(ms);
};
