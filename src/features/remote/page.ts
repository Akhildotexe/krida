import { lazyPage } from "../../ui/lazyPage";

export const Remote = lazyPage(() => import("./Remote").then((m) => m.RemotePage));
