import { lazyPage } from "../../ui/lazyPage";

export const ApproveTv = lazyPage(() => import("./ApproveTv").then((m) => m.ApproveTvPage));
