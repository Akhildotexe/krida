import { lazyPage } from "../../ui/lazyPage";

export const ApproveTv = lazyPage(() => import("./ApproveTv").then((m) => m.ApproveTvPage));
export const Remote = lazyPage(() => import("./Remote").then((m) => m.RemotePage));
