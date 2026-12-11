use std::env;
use std::path::Path;

const NVIDIA_DRIVER_VERSION_PATH: &str = "/proc/driver/nvidia/version";

pub(crate) fn configure() {
    let session_type = env::var("XDG_SESSION_TYPE").ok();
    let wayland_display = env::var("WAYLAND_DISPLAY").ok();
    let proprietary_nvidia_driver = Path::new(NVIDIA_DRIVER_VERSION_PATH).exists();

    if !should_apply_nvidia_wayland_workaround(
        session_type.as_deref(),
        wayland_display.as_deref(),
        proprietary_nvidia_driver,
    ) {
        return;
    }

    // WebKitGTK can crash on native Wayland or fail to repaint through
    // XWayland when its DMA-BUF renderer is used with proprietary NVIDIA
    // drivers. Preserve explicit user overrides while providing safe defaults.
    if env::var_os("GDK_BACKEND").is_none() {
        env::set_var("GDK_BACKEND", "x11");
    }
    if env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
}

fn should_apply_nvidia_wayland_workaround(
    session_type: Option<&str>,
    wayland_display: Option<&str>,
    proprietary_nvidia_driver: bool,
) -> bool {
    let is_wayland = session_type.is_some_and(|value| value.eq_ignore_ascii_case("wayland"))
        || wayland_display.is_some_and(|value| !value.is_empty());

    is_wayland && proprietary_nvidia_driver
}

#[cfg(test)]
mod tests {
    use super::should_apply_nvidia_wayland_workaround;

    #[test]
    fn applies_workaround_for_wayland_with_proprietary_nvidia_driver() {
        assert!(should_apply_nvidia_wayland_workaround(
            Some("wayland"),
            Some("wayland-0"),
            true,
        ));
    }

    #[test]
    fn applies_workaround_when_wayland_display_is_present_without_session_type() {
        assert!(should_apply_nvidia_wayland_workaround(
            None,
            Some("wayland-0"),
            true,
        ));
    }

    #[test]
    fn leaves_non_nvidia_wayland_sessions_unchanged() {
        assert!(!should_apply_nvidia_wayland_workaround(
            Some("wayland"),
            Some("wayland-0"),
            false,
        ));
    }

    #[test]
    fn leaves_x11_sessions_unchanged() {
        assert!(!should_apply_nvidia_wayland_workaround(
            Some("x11"),
            None,
            true,
        ));
    }
}
