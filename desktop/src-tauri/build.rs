fn main() {
    // The site is remote, so its calls into the app are allowed one command at a time (capabilities/default.json).
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "mpv_load",
            "mpv_seek",
            "mpv_set",
            "mpv_stop",
            "mpv_frame_light",
            "update_status",
            "update_restart",
        ]),
    ))
    .expect("failed to run tauri-build");
}
