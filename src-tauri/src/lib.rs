mod cloud_backup;
mod imap;
#[cfg(target_os = "linux")]
mod linux_rendering;
mod ollama_proxy;
mod portal;
mod portal_limits;
mod smtp;
mod url_guard;
mod web_search;

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

#[tauri::command]
fn copy_file_to(source: String, destination: String) -> Result<(), String> {
    std::fs::copy(&source, &destination)
        .map(|_| ())
        .map_err(|e| format!("Failed to copy file: {}", e))
}

/// Create a zip archive of the entire AppData directory.
/// Includes: database, images, designs, stitch files, settings.
/// Excludes: backups/ subdirectory.
#[tauri::command]
fn export_full_backup(app: tauri::AppHandle, destination: String) -> Result<(), String> {
    use tauri::Manager;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get AppData dir: {}", e))?;

    let dest_file =
        fs::File::create(&destination).map_err(|e| format!("Failed to create zip file: {}", e))?;

    let mut zip = zip::ZipWriter::new(dest_file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    // Walk the AppData directory recursively
    for entry in walkdir::WalkDir::new(&app_data)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        let relative = path
            .strip_prefix(&app_data)
            .map_err(|e| format!("Path error: {}", e))?;

        let relative_str = relative.to_string_lossy().replace('\\', "/");

        // Skip the backups directory and empty root
        if relative_str.starts_with("backups") || relative_str.is_empty() {
            continue;
        }

        if path.is_dir() {
            zip.add_directory(&relative_str, options)
                .map_err(|e| format!("Failed to add directory to zip: {}", e))?;
        } else {
            zip.start_file(&relative_str, options)
                .map_err(|e| format!("Failed to start file in zip: {}", e))?;

            let mut file = fs::File::open(path)
                .map_err(|e| format!("Failed to open {}: {}", relative_str, e))?;

            let mut buffer = Vec::new();
            file.read_to_end(&mut buffer)
                .map_err(|e| format!("Failed to read {}: {}", relative_str, e))?;

            zip.write_all(&buffer)
                .map_err(|e| format!("Failed to write {}: {}", relative_str, e))?;
        }
    }

    zip.finish()
        .map_err(|e| format!("Failed to finalize zip: {}", e))?;

    Ok(())
}

/// Extract a zip archive to the AppData directory, restoring a full backup.
///
/// Safety properties (issue #166):
/// - **Zip-slip safe:** entries with an absolute name, a drive prefix, a `..`
///   component (with either slash style), or a symlink type are rejected
///   outright. Accepted names are resolved with `enclosed_name()` and re-checked
///   to stay within the staging directory. Backups written by the app never
///   contain any of those, so a strict reject loses nothing.
/// - **Atomic-ish restore:** the archive is fully extracted into a staging
///   directory *before* any live file is touched, so a failure mid-extract
///   (corrupt zip, disk full) cannot leave a half-overwritten database. Staged
///   files are then moved into place with per-file atomic renames (same
///   filesystem), and every overwritten live file is first moved into a
///   timestamped pre-restore snapshot under `backups/` for recovery.
/// - **Rollback:** if the swap phase fails partway, already-applied changes are
///   rolled back from the pre-restore snapshot so live data is left intact.
#[tauri::command]
fn import_full_backup(app: tauri::AppHandle, source: String) -> Result<(), String> {
    use tauri::Manager;
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get AppData dir: {}", e))?;

    let file = fs::File::open(&source).map_err(|e| format!("Failed to open zip file: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Failed to read zip archive: {}", e))?;

    // 1. Extract fully into a fresh staging dir. It lives inside AppData so the
    //    later renames stay on one filesystem (atomic, no EXDEV). Nothing live
    //    is touched during extraction, so an extract failure is fully recoverable.
    let staging = app_data.join(".restore-staging");
    if staging.exists() {
        fs::remove_dir_all(&staging).map_err(|e| format!("Failed to clear staging dir: {}", e))?;
    }
    fs::create_dir_all(&staging).map_err(|e| format!("Failed to create staging dir: {}", e))?;

    if let Err(e) = extract_archive_to(&mut archive, &staging) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }

    // 2. Timestamped pre-restore snapshot under backups/ (excluded from exports)
    //    to hold overwritten live files for recovery/rollback.
    let backups_dir = app_data.join("backups");
    fs::create_dir_all(&backups_dir).map_err(|e| format!("Failed to create backups dir: {}", e))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let pre_restore = backups_dir.join(format!("pre-restore-{}", stamp));
    fs::create_dir_all(&pre_restore)
        .map_err(|e| format!("Failed to create pre-restore snapshot dir: {}", e))?;

    // 3. Swap staged files into place, snapshotting overwritten live files.
    //    Rolls back on failure so live data is left as it was.
    if let Err(e) = swap_staged_into_place(&staging, &app_data, &pre_restore) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }

    // 4. Success: drop the staging dir. The pre-restore snapshot is retained.
    let _ = fs::remove_dir_all(&staging);
    Ok(())
}

/// Entry name for error messages; zip 9 reports undecodable names as an error.
fn entry_display_name<R: std::io::Read>(entry: &zip::read::ZipFile<'_, R>) -> String {
    entry
        .name()
        .map(|name| name.into_owned())
        .unwrap_or_else(|_| "<undecodable entry name>".to_string())
}

/// True when a raw zip entry name is a plain relative path: not absolute, no
/// drive or UNC prefix, and no `..` component with either slash style.
fn is_plain_relative_entry_name(raw: &[u8]) -> bool {
    if raw.is_empty() || raw[0] == b'/' || raw[0] == b'\\' {
        return false;
    }
    if raw.len() >= 2 && raw[1] == b':' {
        return false;
    }
    !raw.split(|b| *b == b'/' || *b == b'\\')
        .any(|component| component == b"..")
}

/// Extract every entry of `archive` into `dest`, rejecting zip-slip paths.
fn extract_archive_to(archive: &mut zip::ZipArchive<fs::File>, dest: &Path) -> Result<(), String> {
    for i in 0..archive.len() {
        let mut zip_file = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry: {}", e))?;

        // Reject unsafe entries outright. zip 9's enclosed_name() strips a leading
        // root instead of failing, so check the raw name ourselves first.
        if zip_file.is_symlink() || !is_plain_relative_entry_name(zip_file.name_raw()) {
            return Err(format!(
                "Unsafe entry in archive rejected: {}",
                entry_display_name(&zip_file)
            ));
        }
        let rel: PathBuf = match zip_file.enclosed_name() {
            Some(p) => p.to_path_buf(),
            None => {
                return Err(format!(
                    "Unsafe path in archive rejected: {}",
                    entry_display_name(&zip_file)
                ))
            }
        };
        let outpath = dest.join(&rel);
        // Defense in depth: ensure the resolved path stays under dest.
        if !outpath.starts_with(dest) {
            return Err(format!(
                "Path escapes restore dir, rejected: {}",
                entry_display_name(&zip_file)
            ));
        }

        if zip_file.is_dir() {
            fs::create_dir_all(&outpath)
                .map_err(|e| format!("Failed to create directory: {}", e))?;
        } else {
            if let Some(parent) = outpath.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent dir: {}", e))?;
            }
            let mut outfile =
                fs::File::create(&outpath).map_err(|e| format!("Failed to create file: {}", e))?;
            std::io::copy(&mut zip_file, &mut outfile)
                .map_err(|e| format!("Failed to extract file: {}", e))?;
        }
    }
    Ok(())
}

/// Move every file from `staging` into `app_data`, moving any overwritten live
/// file into `pre_restore` first. On failure, applied changes are rolled back
/// so the live AppData is left as it was.
fn swap_staged_into_place(
    staging: &Path,
    app_data: &Path,
    pre_restore: &Path,
) -> Result<(), String> {
    // Records for rollback.
    let mut overwritten: Vec<(PathBuf, PathBuf)> = Vec::new(); // (live_path, snapshot_path)
    let mut created: Vec<PathBuf> = Vec::new(); // newly added live files

    let apply = (|| -> Result<(), String> {
        for entry in walkdir::WalkDir::new(staging)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            let src = entry.path();
            let rel = src
                .strip_prefix(staging)
                .map_err(|e| format!("Path error: {}", e))?;
            if rel.as_os_str().is_empty() {
                continue;
            }
            let live = app_data.join(rel);

            if entry.file_type().is_dir() {
                fs::create_dir_all(&live)
                    .map_err(|e| format!("Failed to create directory: {}", e))?;
                continue;
            }

            if let Some(parent) = live.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create parent dir: {}", e))?;
            }

            if live.exists() {
                // Snapshot the existing live file before overwriting it.
                let snapshot = pre_restore.join(rel);
                if let Some(sp) = snapshot.parent() {
                    fs::create_dir_all(sp)
                        .map_err(|e| format!("Failed to create snapshot dir: {}", e))?;
                }
                fs::rename(&live, &snapshot)
                    .map_err(|e| format!("Failed to snapshot {}: {}", rel.display(), e))?;
                overwritten.push((live.clone(), snapshot));
            } else {
                created.push(live.clone());
            }

            // Atomic on the same filesystem.
            fs::rename(src, &live)
                .map_err(|e| format!("Failed to apply {}: {}", rel.display(), e))?;
        }
        Ok(())
    })();

    if let Err(e) = apply {
        // Roll back: remove newly created files, then restore snapshots.
        for live in created.iter().rev() {
            let _ = fs::remove_file(live);
        }
        for (live, snapshot) in overwritten.iter().rev() {
            let _ = fs::remove_file(live);
            let _ = fs::rename(snapshot, live);
        }
        return Err(format!("Restore failed and was rolled back: {}", e));
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    linux_rendering::configure();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            copy_file_to,
            export_full_backup,
            import_full_backup,
            smtp::send_email,
            smtp::send_email_with_attachments,
            smtp::test_smtp_connection,
            imap::test_imap_connection,
            imap::fetch_emails,
            imap::fetch_email_body,
            imap::download_attachment,
            imap::delete_email,
            imap::mark_email_read,
            cloud_backup::cloud_backup_upload,
            cloud_backup::cloud_backup_list,
            cloud_backup::cloud_backup_restore,
            cloud_backup::cloud_backup_test_connection,
            web_search::web_search_query,
            web_search::fetch_webpage,
            web_search::fetch_webpage_crawl4ai,
            web_search::location_autocomplete,
            portal::portal_start,
            portal::portal_stop,
            portal::portal_status,
            ollama_proxy::ollama_proxy_request,
            ollama_proxy::ollama_proxy_stream,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod backup_restore_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    /// A fresh, unique temp directory for a test (no external tempfile dep).
    fn unique_temp_dir(tag: &str) -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "bb_restore_test_{}_{}_{}",
            tag,
            std::process::id(),
            n
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// Build a zip at `path`. Entries whose name ends in '/' become directories.
    fn build_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let f = fs::File::create(path).unwrap();
        let mut zip = zip::ZipWriter::new(f);
        let opts = zip::write::SimpleFileOptions::default();
        for (name, data) in entries {
            if name.ends_with('/') {
                zip.add_directory(*name, opts).unwrap();
            } else {
                zip.start_file(*name, opts).unwrap();
                zip.write_all(data).unwrap();
            }
        }
        zip.finish().unwrap();
    }

    fn open_archive(path: &Path) -> zip::ZipArchive<fs::File> {
        zip::ZipArchive::new(fs::File::open(path).unwrap()).unwrap()
    }

    #[test]
    fn extract_rejects_zip_slip_traversal() {
        let root = unique_temp_dir("slip");
        let zip_path = root.join("evil.zip");
        build_zip(&zip_path, &[("../escape.txt", b"pwned")]);

        let dest = root.join("staging");
        fs::create_dir_all(&dest).unwrap();
        let mut archive = open_archive(&zip_path);

        let result = extract_archive_to(&mut archive, &dest);
        assert!(result.is_err(), "traversal entry must be rejected");
        // Nothing may have been written outside the staging dir.
        assert!(!root.join("escape.txt").exists());
    }

    fn assert_rejected(tag: &str, entry: &str) {
        let root = unique_temp_dir(tag);
        let zip_path = root.join("evil.zip");
        build_zip(&zip_path, &[(entry, b"pwned")]);
        let dest = root.join("staging");
        fs::create_dir_all(&dest).unwrap();
        let mut archive = open_archive(&zip_path);
        assert!(
            extract_archive_to(&mut archive, &dest).is_err(),
            "{entry:?} must be rejected"
        );
        assert_eq!(
            fs::read_dir(&dest).unwrap().count(),
            0,
            "nothing extracted for {entry:?}"
        );
    }

    #[test]
    fn extract_rejects_absolute_and_prefixed_names() {
        assert_rejected("abs", "/abs.txt");
        assert_rejected("backslash_root", "\\\\server\\share.txt");
        assert_rejected("drive", "C:/windows.txt");
    }

    #[test]
    fn extract_rejects_backslash_traversal() {
        assert_rejected("bs_dotdot", "..\\win.txt");
        assert_rejected("mixed_dotdot", "images/..\\..\\x.txt");
    }

    #[test]
    fn extract_rejects_symlink_entries() {
        let root = unique_temp_dir("symlink");
        let zip_path = root.join("link.zip");
        {
            let f = fs::File::create(&zip_path).unwrap();
            let mut zip = zip::ZipWriter::new(f);
            zip.add_symlink(
                "link",
                "/etc/passwd",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
            zip.finish().unwrap();
        }
        let dest = root.join("staging");
        fs::create_dir_all(&dest).unwrap();
        let mut archive = open_archive(&zip_path);
        assert!(extract_archive_to(&mut archive, &dest).is_err());
        assert!(!dest.join("link").exists());
    }

    #[test]
    fn plain_relative_names_are_accepted() {
        assert!(is_plain_relative_entry_name(b"embroidery_shop.db"));
        assert!(is_plain_relative_entry_name(b"images/logo.png"));
        assert!(is_plain_relative_entry_name(b"files/a..b.dst"));
        assert!(!is_plain_relative_entry_name(b""));
    }

    #[test]
    fn extract_writes_nested_entries() {
        let root = unique_temp_dir("nested");
        let zip_path = root.join("good.zip");
        build_zip(
            &zip_path,
            &[("db.sqlite", b"DATA"), ("images/logo.png", b"PNG")],
        );

        let dest = root.join("staging");
        fs::create_dir_all(&dest).unwrap();
        let mut archive = open_archive(&zip_path);

        extract_archive_to(&mut archive, &dest).unwrap();
        assert_eq!(fs::read(dest.join("db.sqlite")).unwrap(), b"DATA");
        assert_eq!(fs::read(dest.join("images/logo.png")).unwrap(), b"PNG");
    }

    #[test]
    fn swap_overwrites_snapshots_and_preserves_extras() {
        let root = unique_temp_dir("swap");
        let app_data = root.join("app");
        let staging = root.join("staging");
        let pre_restore = app_data.join("backups/pre-restore-test");
        fs::create_dir_all(&app_data).unwrap();
        fs::create_dir_all(&staging).unwrap();
        fs::create_dir_all(&pre_restore).unwrap();

        // Live: db with old data + a file absent from the backup.
        fs::write(app_data.join("db.sqlite"), b"OLD").unwrap();
        fs::write(app_data.join("keep.txt"), b"KEEP").unwrap();

        // Staged: replacement db + a brand-new nested file.
        fs::write(staging.join("db.sqlite"), b"NEW").unwrap();
        fs::create_dir_all(staging.join("images")).unwrap();
        fs::write(staging.join("images/logo.png"), b"PNG").unwrap();

        swap_staged_into_place(&staging, &app_data, &pre_restore).unwrap();

        // Overwritten file holds new content; old content preserved in snapshot.
        assert_eq!(fs::read(app_data.join("db.sqlite")).unwrap(), b"NEW");
        assert_eq!(fs::read(pre_restore.join("db.sqlite")).unwrap(), b"OLD");
        // New file applied.
        assert_eq!(fs::read(app_data.join("images/logo.png")).unwrap(), b"PNG");
        // A live file not present in the backup is left intact (merge semantics).
        assert_eq!(fs::read(app_data.join("keep.txt")).unwrap(), b"KEEP");
    }

    #[test]
    fn swap_rolls_back_live_data_on_failure() {
        let root = unique_temp_dir("rollback");
        let app_data = root.join("app");
        let staging = root.join("staging");
        let pre_restore = app_data.join("backups/pre-restore-test");
        fs::create_dir_all(&app_data).unwrap();
        fs::create_dir_all(&staging).unwrap();
        fs::create_dir_all(&pre_restore).unwrap();

        // Live db to be replaced.
        fs::write(app_data.join("db.sqlite"), b"OLD").unwrap();
        // Live "blocker" is a FILE, so staging's "blocker/" dir cannot be created
        // there -> the swap fails partway.
        fs::write(app_data.join("blocker"), b"x").unwrap();

        fs::write(staging.join("db.sqlite"), b"NEW").unwrap();
        fs::create_dir_all(staging.join("blocker")).unwrap();
        fs::write(staging.join("blocker/child.txt"), b"C").unwrap();

        let result = swap_staged_into_place(&staging, &app_data, &pre_restore);
        assert!(
            result.is_err(),
            "swap should fail when a dir collides with a file"
        );

        // Invariant: on failure the live db is left as it was (rolled back or
        // never touched, depending on iteration order).
        assert_eq!(fs::read(app_data.join("db.sqlite")).unwrap(), b"OLD");
    }
}
