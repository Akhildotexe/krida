/** The VR view's 3D code (three.js), fetched only when needed. The player fetches it ahead, so Enter VR starts while the
 * press still counts as one: WebXR only starts a session from a press. */
export const loadVrScene = () => import("./vrScene");
