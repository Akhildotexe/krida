import { lazyPage } from "../../ui/lazyPage";

export const MyFiles = lazyPage(() => import("./MyFiles").then((m) => m.MyFilesPage));
export const FilePlayer = lazyPage(() => import("./FilePlayer").then((m) => m.FilePlayerPage));
