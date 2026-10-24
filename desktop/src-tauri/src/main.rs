// Krida for Windows (and for a Mac, mpv_mac.rs): the live site in a window, with mpv playing the picture under it
// (mpv.rs). Everything else is the site itself, so the app has every feature the web has the moment it ships.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod mpv;
mod update;

use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;
use url::Url;

const SITE: &str = "https://krida-tv.vercel.app";

/// Runs first on every page. It tells the site it's in the app (and the start page where Krida is), and makes the
/// page's full screen the window's: the site's own full screen (the player's button, F) and F11, as in a browser,
/// take the whole app full screen from any page, and Esc leaves it. A page that has just loaded isn't full screen,
/// so neither is the window.
const BRIDGE: &str = r#"
(() => {
  if (window.kridaDesktop) return;
  const desktop = (window.kridaDesktop = {
    version: "__VERSION__",
    // windows or macos: the site names the app after it.
    platform: "__PLATFORM__",
    // What's new in this version (scripts/release.ts), shown once after an update.
    notes: __NOTES__,
    home: __HOME__,
    // The window's full screen. Tests replace this, so checking full screen never takes over the screen.
    fullscreen: (on) => window.__TAURI__?.window.getCurrentWindow().setFullscreen(on).catch(() => {}),
  });
  const follow = () => desktop.fullscreen(!!document.fullscreenElement);
  document.addEventListener("fullscreenchange", follow);
  document.addEventListener("DOMContentLoaded", follow);
  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;
    if (e.key === "F11") {
      e.preventDefault();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    } else if (e.key === "Escape" && document.fullscreenElement && !e.defaultPrevented) {
      // A browser leaves full screen on Esc by itself; WebView2 leaves it to the app. Esc the page used (a menu
      // closing) stays the page's.
      document.exitFullscreen().catch(() => {});
    }
  });
})();
"#;

/// Pages that open inside the app: the start page, Krida itself, and Simkl's sign-in, which comes back to Krida.
fn stays_inside(url: &Url, home: &Url) -> bool {
    if url.origin() == home.origin() || url.scheme() == "tauri" || url.scheme() == "about" {
        return true;
    }
    let host = url.host_str().unwrap_or_default();
    host == "tauri.localhost" || host == "krida-tv.vercel.app" || host == "simkl.com" || host.ends_with(".simkl.com")
}

fn main() {
    // KRIDA_URL points the app at another Krida (a QA app on this machine); KRIDA_DATA_DIR keeps its sign-ins apart.
    let home: Url = std::env::var("KRIDA_URL").ok().and_then(|u| u.parse().ok()).unwrap_or_else(|| SITE.parse().unwrap());
    let data_dir = std::env::var("KRIDA_DATA_DIR").ok();
    // Tests place the window off-screen (KRIDA_WINDOW_POS) and can give it a screen's shape (KRIDA_WINDOW_SIZE).
    let pair = |name: &str| {
        let value = std::env::var(name).ok()?;
        let (a, b) = value.split_once(',')?;
        Some((a.trim().parse::<f64>().ok()?, b.trim().parse::<f64>().ok()?))
    };
    let position = pair("KRIDA_WINDOW_POS");
    let (width, height) = pair("KRIDA_WINDOW_SIZE").unwrap_or((1280.0, 800.0));

    let mut builder = tauri::Builder::default();
    // Opening Krida again brings back the open window. A run with its own data folder (a test) stays apart: it neither
    // hands over to nor disturbs the Krida someone is using.
    if data_dir.is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }
    let app = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(mpv::Mpv::default())
        .manage(update::Updates::default())
        .invoke_handler(tauri::generate_handler![
            mpv::mpv_load,
            mpv::mpv_warm,
            mpv::mpv_seek,
            mpv::mpv_set,
            mpv::mpv_stop,
            mpv::mpv_frame_light,
            update::update_status,
            update::update_check,
            update::update_restart
        ])
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Resized(_)) {
                mpv::window_changed(window.app_handle());
            }
        })
        .setup(move |app| {
            let nav_home = home.clone();
            let nav_app = app.handle().clone();
            let popup_app = app.handle().clone();
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Krida")
                .inner_size(width, height)
                .min_inner_size(720.0, 480.0)
                .theme(Some(tauri::Theme::Dark))
                // See-through, so mpv's picture shows wherever the page is transparent.
                .transparent(true)
                .visible(false)
                .initialization_script(
                    BRIDGE
                        .replace("__VERSION__", env!("CARGO_PKG_VERSION"))
                        .replace("__PLATFORM__", std::env::consts::OS)
                        .replace("__NOTES__", &serde_json::to_string(option_env!("KRIDA_RELEASE_NOTES").unwrap_or("")).unwrap())
                        .replace("__HOME__", &serde_json::to_string(home.as_str()).unwrap()),
                )
                .on_navigation(move |url| {
                    if stays_inside(url, &nav_home) {
                        return true;
                    }
                    let _ = nav_app.opener().open_url(url.as_str(), None::<&str>);
                    false
                })
                .on_new_window(move |url, _features| {
                    let _ = popup_app.opener().open_url(url.as_str(), None::<&str>);
                    tauri::webview::NewWindowResponse::Deny
                })
                .on_page_load(|webview, _payload| {
                    let _ = webview.show();
                });
            if let Some(dir) = &data_dir {
                window = window.data_directory(dir.into());
            }
            if let Some((x, y)) = position {
                window = window.position(x, y).focused(false);
            } else {
                window = window.center();
            }
            #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
            let window = window.build()?;
            // WKWebView paints white under a see-through page unless its own background is cleared too.
            #[cfg(target_os = "macos")]
            window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))?;
            update::start(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Krida");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            app.state::<mpv::Mpv>().kill();
            app.state::<update::Updates>().install_on_exit();
        }
    });
}
