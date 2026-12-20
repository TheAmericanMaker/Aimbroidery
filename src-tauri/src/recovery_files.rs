//! Open only database-referenced regular files below the managed roots. No directory
//! walk, no following links, and no archive-supplied destination paths on restore.
use std::fs::File;
use std::io;
use std::path::Path;

pub(super) fn managed(path: &str) -> Result<bool, String> {
    if path.is_empty() || path.len() > 1024 || path.chars().any(char::is_control) {
        return Err("Invalid file reference in the shop database.".into());
    }
    // Absolute references are always external, even on a different OS.
    if path.starts_with(['/', '\\']) || path.as_bytes().get(1) == Some(&b':') {
        return Ok(false);
    }
    let (root, rest) = path.split_once('/').unwrap_or((path, ""));
    let recovered = root
        .strip_prefix("recovered-")
        .is_some_and(|id| id.len() == 16 && id.bytes().all(|c| c.is_ascii_hexdigit()));
    if path.contains('\\')
        || path.split('/').any(|p| {
            p.is_empty()
                || p.ends_with(['.', ' '])
                || p.contains(['<', '>', ':', '"', '|', '?', '*'])
                || reserved(p)
        })
    {
        return Err("Unsafe or non-portable file reference. Check managed file names.".into());
    }
    Ok(!rest.is_empty()
        && (matches!(root, "images" | "designs" | "proofs" | "sewouts")
            || (recovered && !rest.contains('/'))))
}

fn reserved(component: &str) -> bool {
    let stem = component
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    matches!(
        stem.as_str(),
        "NUL" | "CON" | "PRN" | "AUX" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
    })
}

#[cfg(unix)]
pub(super) fn open(root: &Path, relative: &str) -> io::Result<File> {
    use rustix::fs::{openat, Mode, OFlags};
    use std::os::unix::fs::MetadataExt;
    let flags = OFlags::RDONLY | OFlags::CLOEXEC | OFlags::NOFOLLOW | OFlags::NONBLOCK;
    let mut dir = rustix::fs::open(root, flags | OFlags::DIRECTORY, Mode::empty())?;
    let mut parts = relative.split('/').peekable();
    while let Some(part) = parts.next() {
        if parts.peek().is_some() {
            dir = openat(&dir, part, flags | OFlags::DIRECTORY, Mode::empty())?;
        } else {
            let file = File::from(openat(&dir, part, flags, Mode::empty())?);
            let meta = file.metadata()?;
            if meta.is_file() && meta.nlink() == 1 {
                return Ok(file);
            }
        }
    }
    Err(io::ErrorKind::InvalidInput.into())
}

#[cfg(windows)]
pub(super) fn open(root: &Path, relative: &str) -> io::Result<File> {
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::*;
    // Keep the ancestors open without delete/write sharing during descent.
    let mut parents = Vec::new();
    let mut path = root.to_path_buf();
    let mut parts = std::iter::once("").chain(relative.split('/')).peekable();
    while let Some(part) = parts.next() {
        if !part.is_empty() {
            path.push(part);
        }
        let file = File::options()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(&path)?;
        let meta = file.metadata()?;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            break;
        }
        if parts.peek().is_some() && meta.is_dir() {
            parents.push(file);
        } else if parts.peek().is_none() && meta.is_file() {
            let mut info = BY_HANDLE_FILE_INFORMATION::default();
            // SAFETY: the borrowed handle stays open and info is a writable Win32 struct.
            if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } != 0
                && info.nNumberOfLinks == 1
            {
                return Ok(file);
            }
            break;
        } else {
            break;
        }
    }
    Err(io::ErrorKind::InvalidInput.into())
}
