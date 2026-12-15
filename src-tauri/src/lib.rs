mod backup_security;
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

/// File name of the shop database. tauri-plugin-sql opens `sqlite:<name>`;
/// must match `DB_FILENAME` in `src/lib/databaseAdapter.ts`.
pub(crate) const DB_FILENAME: &str = "embroidery_shop.db";

/// The database plus its SQLite WAL-mode companion files.
const DB_FILES: [&str; 3] = [
    "embroidery_shop.db",
    "embroidery_shop.db-wal",
    "embroidery_shop.db-shm",
];

/// Directory that holds the shop database.
///
/// tauri-plugin-sql resolves `sqlite:<name>` against `app_config_dir()`, not
/// `app_data_dir()`. On Windows and macOS those are the same folder; on Linux
/// they differ (`~/.config/<id>` vs `~/.local/share/<id>`). Anything that
/// copies, backs up or replaces the database file must use this directory.
pub(crate) fn database_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_config_dir()
        .map_err(|e| format!("Failed to get app config dir: {}", e))
}

pub(crate) fn app_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get AppData dir: {}", e))
}

fn is_same_dir(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

/// Create a zip archive of the entire AppData directory plus the database.
/// Includes: database (+ WAL/SHM), images, designs, stitch files, settings.
/// Excludes: backups/ and restore working directories.
#[tauri::command]
fn export_full_backup(app: tauri::AppHandle, destination: String) -> Result<(), String> {
    let app_data = app_data_dir(&app)?;
    let db_dir = database_dir(&app)?;
    write_full_backup(&app_data, &db_dir, Path::new(&destination))
}

/// Archive layout: everything under `app_data` keeps its relative path, and
/// the database sits at the archive root as a single self-contained file (a
/// `VACUUM INTO` snapshot, so no -wal/-shm). Archives are therefore the same
/// on every platform.
///
/// The credential vault key (`vault/`) is never included (GHSA-72fj-j5w2-7m8m):
/// a backup file alone must not be able to decrypt stored credentials. The
/// zip is created owner-only on Unix and replaces the destination only after
/// it is complete.
fn write_full_backup(app_data: &Path, db_dir: &Path, destination: &Path) -> Result<(), String> {
    let parent = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let parent = fs::canonicalize(parent)
        .map_err(|e| format!("Failed to open the backup destination folder: {e}"))?;
    for source in [app_data, db_dir] {
        if fs::canonicalize(source).is_ok_and(|dir| parent.starts_with(dir)) {
            return Err("Save the full backup outside the app data and database folders.".into());
        }
    }
    // Use the destination filesystem so the final replacement is a rename.
    // On any failure the guard removes only our temporary archive.
    let staging = backup_security::SnapshotDir::create(&parent)?;
    let archive = staging.0.join("backup.zip");
    write_full_backup_inner(app_data, db_dir, &archive)?;
    fs::rename(&archive, destination).map_err(|e| format!("Failed to replace backup file: {e}"))
}

/// True for AppData-relative paths a full backup must not contain.
fn excluded_from_full_backup(relative_str: &str) -> bool {
    let first = relative_str.split('/').next().unwrap_or("");
    relative_str.is_empty()
        || relative_str.starts_with("backups")
        || relative_str.starts_with(".restore-staging")
        || relative_str.starts_with(".pre-restore-")
        || relative_str.starts_with(".backup-snapshot-")
        || first == backup_security::VAULT_DIR
        // The database is added below from a consistent snapshot. With a
        // separate database directory (Linux), a database-named file in
        // AppData is a stale copy the app never reads.
        || DB_FILES.contains(&relative_str)
}

fn write_full_backup_inner(
    app_data: &Path,
    db_dir: &Path,
    destination: &Path,
) -> Result<(), String> {
    // Snapshot first so a database problem fails before anything is written.
    let live_db = db_dir.join(DB_FILENAME);
    let snapshot = if live_db.is_file() {
        let dir = backup_security::SnapshotDir::create(db_dir)?;
        let path = dir.0.join(DB_FILENAME);
        backup_security::snapshot_sqlite(&live_db, &path)?;
        Some((dir, path))
    } else {
        None
    };

    let dest_file = backup_security::create_private_file(destination)
        .map_err(|e| format!("Failed to create zip file: {}", e))?;
    let mut zip = zip::ZipWriter::new(dest_file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    for entry in walkdir::WalkDir::new(app_data)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        let path = entry.path();
        let relative = path
            .strip_prefix(app_data)
            .map_err(|e| format!("Path error: {}", e))?;
        let relative_str = relative.to_string_lossy().replace('\\', "/");
        if excluded_from_full_backup(&relative_str) {
            continue;
        }

        if path.is_dir() {
            zip.add_directory(&relative_str, options)
                .map_err(|e| format!("Failed to add directory to zip: {}", e))?;
        } else {
            add_file_to_zip(&mut zip, &relative_str, path, options)?;
        }
    }

    if let Some((_dir, path)) = &snapshot {
        add_file_to_zip(&mut zip, DB_FILENAME, path, options)?;
    }

    zip.finish()
        .map_err(|e| format!("Failed to finalize zip: {}", e))?;
    Ok(())
}

fn add_file_to_zip(
    zip: &mut zip::ZipWriter<fs::File>,
    name: &str,
    path: &Path,
    options: zip::write::SimpleFileOptions,
) -> Result<(), String> {
    zip.start_file(name, options)
        .map_err(|e| format!("Failed to start file in zip: {}", e))?;
    let mut file = fs::File::open(path).map_err(|e| format!("Failed to open {}: {}", name, e))?;
    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer)
        .map_err(|e| format!("Failed to read {}: {}", name, e))?;
    zip.write_all(&buffer)
        .map_err(|e| format!("Failed to write {}: {}", name, e))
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
///   timestamped pre-restore snapshot for recovery.
/// - **Rollback:** if the swap phase fails partway, already-applied changes are
///   rolled back from the pre-restore snapshot so live data is left intact.
/// - **Database location:** the database files at the archive root are
///   restored into the database directory (see `database_dir`). When the
///   archive has a database, live WAL/SHM files it doesn't include are moved
///   aside so SQLite can't replay a stale log onto the restored database.
#[tauri::command]
fn import_full_backup(
    app: tauri::AppHandle,
    source: String,
) -> Result<backup_security::RestoreReport, String> {
    let app_data = app_data_dir(&app)?;
    let db_dir = database_dir(&app)?;
    restore_full_backup(&app_data, &db_dir, Path::new(&source))
}

fn restore_full_backup(
    app_data: &Path,
    db_dir: &Path,
    source: &Path,
) -> Result<backup_security::RestoreReport, String> {
    let file = fs::File::open(source).map_err(|e| format!("Failed to open zip file: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Failed to read zip archive: {}", e))?;

    // 1. Extract fully into a fresh staging dir. It lives inside AppData so the
    //    later renames stay on one filesystem (atomic, no EXDEV). Nothing live
    //    is touched during extraction, so an extract failure is fully recoverable.
    let staging = app_data.join(".restore-staging");
    fresh_dir(&staging)?;
    if let Err(e) = extract_archive_to(&mut archive, &staging) {
        let _ = fs::remove_dir_all(&staging);
        return Err(e);
    }

    // 2. Move the database files out of the general staging area into one in
    //    the database directory, so their final renames are same-filesystem too.
    let separate_db_dir = !is_same_dir(app_data, db_dir);
    let db_staging = if separate_db_dir {
        db_dir.join(".restore-staging")
    } else {
        app_data.join(".restore-staging-db")
    };
    let has_db = staging.join(DB_FILENAME).is_file();
    let cleanup = |db_staging: &Path| {
        let _ = fs::remove_dir_all(&staging);
        let _ = fs::remove_dir_all(db_staging);
    };
    let staged_db = (|| -> Result<(), String> {
        fresh_dir(&db_staging)?;
        for name in DB_FILES {
            let src = staging.join(name);
            if !src.is_file() {
                continue;
            }
            if has_db {
                move_file(&src, &db_staging.join(name))?;
            } else {
                // A WAL/SHM without its database is meaningless; never apply it.
                fs::remove_file(&src)
                    .map_err(|e| format!("Failed to discard stray {}: {}", name, e))?;
            }
        }
        Ok(())
    })();
    if let Err(e) = staged_db {
        cleanup(&db_staging);
        return Err(e);
    }

    // 2a. Credential vault key: new backups have none; an older backup's key
    //     is applied only when it belongs with the restored data. Decided
    //     before anything live changes (see `decide_vault_key`).
    let vault_key = match backup_security::decide_vault_key(&staging, app_data, has_db) {
        Ok(outcome) => outcome,
        Err(e) => {
            cleanup(&db_staging);
            return Err(e);
        }
    };

    // 2b. Validate the backup's database, fold any WAL into it and check its
    //     credentials against the key that will be in effect.
    let scan = if has_db {
        let key = backup_security::effective_vault_key(&staging, app_data, vault_key);
        match backup_security::prepare_staged_database(&db_staging, &DB_FILES, key.as_deref()) {
            Ok(scan) => Some(scan),
            Err(e) => {
                cleanup(&db_staging);
                return Err(e);
            }
        }
    } else {
        None
    };

    // 3. Timestamped pre-restore snapshots to hold overwritten live files for
    //    recovery/rollback: AppData/backups/pre-restore-<ts> (excluded from
    //    exports) and, when the database has its own directory (Linux),
    //    <database dir>/.pre-restore-<ts> so its renames stay same-filesystem.
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let pre_restore = app_data
        .join("backups")
        .join(format!("pre-restore-{}", stamp));
    let db_pre_restore = if separate_db_dir {
        db_dir.join(format!(".pre-restore-{}", stamp))
    } else {
        pre_restore.clone()
    };
    // On failure, also drop snapshot dirs left empty after rollback.
    // `remove_dir` refuses non-empty dirs, so anything not restored is kept.
    let cleanup_failed = |db_staging: &Path| {
        cleanup(db_staging);
        let _ = fs::remove_dir(&db_pre_restore);
        let _ = fs::remove_dir(&pre_restore);
    };
    // Snapshots hold the replaced database and key: owner-only on Unix.
    let made = fs::create_dir_all(&pre_restore)
        .and_then(|_| fs::create_dir_all(&db_pre_restore))
        .map_err(|e| format!("Failed to create pre-restore snapshot dir: {}", e))
        .and_then(|_| backup_security::restrict_dir(&pre_restore))
        .and_then(|_| backup_security::restrict_dir(&db_pre_restore));
    if let Err(e) = made {
        cleanup_failed(&db_staging);
        return Err(e);
    }

    // 4. Swap the database first, then everything else. If the second swap
    //    fails, the database swap is rolled back as well.
    let db_applied = if has_db {
        match swap_database_files(&db_staging, db_dir, &db_pre_restore) {
            Ok(applied) => applied,
            Err(e) => {
                cleanup_failed(&db_staging);
                return Err(e);
            }
        }
    } else {
        AppliedSwap::default()
    };
    if let Err(e) = swap_staged_into_place(&staging, app_data, &pre_restore) {
        let db_failures = db_applied.roll_back();
        cleanup_failed(&db_staging);
        if db_failures.is_empty() {
            return Err(e);
        }
        return Err(format!(
            "{} The database could not be fully rolled back either: {}. \
             The previous database is kept in {}.",
            e,
            db_failures.join("; "),
            db_pre_restore.display()
        ));
    }

    // 5. Success: drop the staging dirs. Snapshots are retained (an empty
    //    database snapshot dir is removed).
    cleanup(&db_staging);
    if separate_db_dir {
        let _ = fs::remove_dir(&db_pre_restore);
    }
    Ok(backup_security::finish_restore(
        app_data, db_dir, &DB_FILES, scan, vault_key,
    ))
}

/// Empty, owner-only (Unix) working directory: staged files include the
/// database and possibly an older backup's vault key.
fn fresh_dir(dir: &Path) -> Result<(), String> {
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|e| format!("Failed to clear staging dir: {}", e))?;
    }
    fs::create_dir_all(dir).map_err(|e| format!("Failed to create staging dir: {}", e))?;
    backup_security::restrict_dir(dir)
}

/// Rename, falling back to copy + delete when the directories are on
/// different filesystems.
fn move_file(src: &Path, dest: &Path) -> Result<(), String> {
    if fs::rename(src, dest).is_ok() {
        return Ok(());
    }
    fs::copy(src, dest).map_err(|e| format!("Failed to stage {}: {}", src.display(), e))?;
    fs::remove_file(src).map_err(|e| format!("Failed to clean up {}: {}", src.display(), e))
}

/// Changes applied to live files, recorded so they can be undone.
#[derive(Default)]
struct AppliedSwap {
    /// (live_path, snapshot_path) for live files moved aside.
    overwritten: Vec<(PathBuf, PathBuf)>,
    /// Live files that did not exist before.
    created: Vec<PathBuf>,
}

impl AppliedSwap {
    /// Undo the recorded changes. Returns a description of every step that
    /// failed (empty when fully rolled back). A snapshot is renamed straight
    /// over the live file (atomic replace), so a file is never deleted unless
    /// its previous version is back in place.
    fn roll_back(&self) -> Vec<String> {
        let mut failures = Vec::new();
        for live in self.created.iter().rev() {
            if let Err(e) = fs::remove_file(live) {
                if live.exists() {
                    failures.push(format!("could not remove {}: {}", live.display(), e));
                }
            }
        }
        for (live, snapshot) in self.overwritten.iter().rev() {
            if let Err(e) = fs::rename(snapshot, live) {
                failures.push(format!(
                    "could not put back {} from {}: {}",
                    live.display(),
                    snapshot.display(),
                    e
                ));
            }
        }
        failures
    }
}

/// Error for a failed restore, saying honestly whether rollback completed.
fn rollback_error(error: &str, failures: &[String], snapshot_dir: &Path) -> String {
    if failures.is_empty() {
        format!("Restore failed and was rolled back: {}", error)
    } else {
        format!(
            "Restore failed ({}) and could not be fully rolled back: {}. \
             Your previous files are kept in {}. Do not delete that folder.",
            error,
            failures.join("; "),
            snapshot_dir.display()
        )
    }
}

/// Put the staged database files in place. Every live database file is moved
/// to `pre_restore` first, including WAL/SHM files the backup doesn't have, so
/// a stale log is never replayed onto the restored database.
fn swap_database_files(
    db_staging: &Path,
    db_dir: &Path,
    pre_restore: &Path,
) -> Result<AppliedSwap, String> {
    let mut applied = AppliedSwap::default();
    let result = (|| -> Result<(), String> {
        fs::create_dir_all(db_dir).map_err(|e| format!("Failed to create database dir: {}", e))?;
        for name in DB_FILES {
            let live = db_dir.join(name);
            let existed = live.exists();
            if existed {
                let snapshot = pre_restore.join(name);
                fs::rename(&live, &snapshot)
                    .map_err(|e| format!("Failed to snapshot {}: {}", name, e))?;
                applied.overwritten.push((live.clone(), snapshot));
            }
            let staged = db_staging.join(name);
            if staged.is_file() {
                if !existed {
                    applied.created.push(live.clone());
                }
                fs::rename(&staged, &live)
                    .map_err(|e| format!("Failed to apply {}: {}", name, e))?;
            }
        }
        Ok(())
    })();
    match result {
        Ok(()) => Ok(applied),
        Err(e) => {
            let failures = applied.roll_back();
            Err(rollback_error(&e, &failures, pre_restore))
        }
    }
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
    let mut applied = AppliedSwap::default();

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
                applied.overwritten.push((live.clone(), snapshot));
            } else {
                applied.created.push(live.clone());
            }

            // Atomic on the same filesystem.
            fs::rename(src, &live)
                .map_err(|e| format!("Failed to apply {}: {}", rel.display(), e))?;
        }
        Ok(())
    })();

    if let Err(e) = apply {
        let failures = applied.roll_back();
        return Err(rollback_error(&e, &failures, pre_restore));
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
mod backup_security_tests;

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

    // ── Database location (issue #25) ──────────────────────────────────────

    fn zip_names(path: &Path) -> Vec<String> {
        let mut archive = open_archive(path);
        (0..archive.len())
            .map(|i| archive.by_index(i).unwrap().name().unwrap().into_owned())
            .collect()
    }

    fn zip_read(path: &Path, name: &str) -> Vec<u8> {
        let mut archive = open_archive(path);
        let mut f = archive.by_name(name).unwrap();
        let mut out = Vec::new();
        f.read_to_end(&mut out).unwrap();
        out
    }

    /// A real (synthetic) SQLite database whose `settings` table holds `marker`.
    fn make_marker_db(path: &Path, marker: &str) {
        let conn = rusqlite::Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )
        .unwrap();
        conn.execute(
            "INSERT OR REPLACE INTO settings (key, value) VALUES ('marker', ?1)",
            [marker],
        )
        .unwrap();
    }

    fn read_marker(path: &Path) -> String {
        let conn =
            rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .unwrap();
        conn.query_row("SELECT value FROM settings WHERE key = 'marker'", [], |r| {
            r.get(0)
        })
        .unwrap()
    }

    /// Bytes of a synthetic database holding `marker`, for building archives.
    fn marker_db_bytes(marker: &str) -> Vec<u8> {
        let dir = unique_temp_dir("marker_db");
        let path = dir.join("m.db");
        make_marker_db(&path, marker);
        fs::read(&path).unwrap()
    }

    /// AppData and a separate database dir, as on Linux.
    fn linux_layout(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        let root = unique_temp_dir(tag);
        let data = root.join("share/app");
        let db = root.join("config/app");
        fs::create_dir_all(data.join("images")).unwrap();
        fs::create_dir_all(data.join("vault")).unwrap();
        fs::create_dir_all(data.join("backups")).unwrap();
        fs::create_dir_all(&db).unwrap();
        (root, data, db)
    }

    #[test]
    fn export_includes_database_from_separate_dir() {
        let (root, data, db) = linux_layout("export_sep");
        fs::write(data.join("images/logo.png"), b"PNG").unwrap();
        fs::write(data.join("backups/old.db"), b"SKIP").unwrap();
        // A stale copy in AppData must not shadow the live database.
        fs::write(data.join(DB_FILENAME), b"STALE").unwrap();
        make_marker_db(&db.join(DB_FILENAME), "LIVE");

        let zip_path = root.join("backup.zip");
        write_full_backup(&data, &db, &zip_path).unwrap();

        let names = zip_names(&zip_path);
        assert_eq!(names.iter().filter(|n| *n == DB_FILENAME).count(), 1);
        let extracted = root.join("extracted.db");
        fs::write(&extracted, zip_read(&zip_path, DB_FILENAME)).unwrap();
        assert_eq!(read_marker(&extracted), "LIVE");
        assert_eq!(zip_read(&zip_path, "images/logo.png"), b"PNG");
        assert!(!names.iter().any(|n| n.starts_with("backups")), "{names:?}");
    }

    #[test]
    fn export_same_dir_layout_is_unchanged() {
        let root = unique_temp_dir("export_same");
        let data = root.join("app");
        fs::create_dir_all(data.join("images")).unwrap();
        make_marker_db(&data.join(DB_FILENAME), "LIVE");
        fs::write(data.join("images/logo.png"), b"PNG").unwrap();

        let zip_path = root.join("backup.zip");
        write_full_backup(&data, &data, &zip_path).unwrap();

        let names = zip_names(&zip_path);
        assert_eq!(names.iter().filter(|n| *n == DB_FILENAME).count(), 1);
        let extracted = root.join("extracted.db");
        fs::write(&extracted, zip_read(&zip_path, DB_FILENAME)).unwrap();
        assert_eq!(read_marker(&extracted), "LIVE");
        assert_eq!(zip_read(&zip_path, "images/logo.png"), b"PNG");
    }

    #[test]
    fn backup_round_trips_database_with_separate_dirs() {
        let (root, data, db) = linux_layout("roundtrip_src");
        fs::write(data.join("images/logo.png"), b"PNG").unwrap();
        make_marker_db(&db.join(DB_FILENAME), "SHOP-DATA");
        let zip_path = root.join("backup.zip");
        write_full_backup(&data, &db, &zip_path).unwrap();

        // Restore on a fresh machine.
        let (_r2, data2, db2) = linux_layout("roundtrip_dst");
        restore_full_backup(&data2, &db2, &zip_path).unwrap();

        assert_eq!(read_marker(&db2.join(DB_FILENAME)), "SHOP-DATA");
        assert_eq!(fs::read(data2.join("images/logo.png")).unwrap(), b"PNG");
        assert!(
            !data2.join(DB_FILENAME).exists(),
            "DB must not land in AppData"
        );
        assert!(!data2.join(".restore-staging").exists());
        assert!(!db2.join(".restore-staging").exists());
    }

    #[test]
    fn restore_routes_db_and_moves_stale_wal_aside() {
        let (root, data, db) = linux_layout("restore_route");
        fs::write(db.join(DB_FILENAME), b"OLD").unwrap();
        fs::write(db.join("embroidery_shop.db-wal"), b"STALE-WAL").unwrap();
        fs::write(db.join("embroidery_shop.db-shm"), b"STALE-SHM").unwrap();
        // Archive as written by Windows/macOS (or this fix): DB at the root, no WAL.
        let zip_path = root.join("win.zip");
        let new_db = marker_db_bytes("NEW");
        build_zip(
            &zip_path,
            &[(DB_FILENAME, &new_db), ("images/logo.png", b"PNG")],
        );

        restore_full_backup(&data, &db, &zip_path).unwrap();

        assert_eq!(read_marker(&db.join(DB_FILENAME)), "NEW");
        assert!(
            !db.join("embroidery_shop.db-wal").exists(),
            "stale WAL must not be replayed"
        );
        assert!(!db.join("embroidery_shop.db-shm").exists());
        assert_eq!(fs::read(data.join("images/logo.png")).unwrap(), b"PNG");
        // The old database and its WAL are kept in the snapshot.
        let snap = fs::read_dir(&db)
            .unwrap()
            .filter_map(|e| e.ok())
            .find(|e| e.file_name().to_string_lossy().starts_with(".pre-restore-"))
            .expect("database snapshot dir")
            .path();
        assert_eq!(fs::read(snap.join(DB_FILENAME)).unwrap(), b"OLD");
        assert_eq!(
            fs::read(snap.join("embroidery_shop.db-wal")).unwrap(),
            b"STALE-WAL"
        );
    }

    #[test]
    fn restore_without_database_leaves_live_database_alone() {
        // Archives made by 1.1.3 and earlier on Linux have no database.
        let (root, data, db) = linux_layout("restore_nodb");
        fs::write(db.join(DB_FILENAME), b"LIVE").unwrap();
        fs::write(db.join("embroidery_shop.db-wal"), b"WAL").unwrap();
        let zip_path = root.join("old-linux.zip");
        build_zip(
            &zip_path,
            &[
                ("images/logo.png", b"PNG"),
                ("embroidery_shop.db-shm", b"STRAY"),
            ],
        );

        restore_full_backup(&data, &db, &zip_path).unwrap();

        assert_eq!(fs::read(db.join(DB_FILENAME)).unwrap(), b"LIVE");
        assert_eq!(fs::read(db.join("embroidery_shop.db-wal")).unwrap(), b"WAL");
        assert!(!db.join("embroidery_shop.db-shm").exists());
        assert!(!data.join("embroidery_shop.db-shm").exists());
        assert_eq!(fs::read(data.join("images/logo.png")).unwrap(), b"PNG");
    }

    #[test]
    fn restore_same_dir_replaces_db_and_drops_stale_wal() {
        let root = unique_temp_dir("restore_same");
        let data = root.join("app");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join(DB_FILENAME), b"OLD").unwrap();
        fs::write(data.join("embroidery_shop.db-wal"), b"STALE").unwrap();
        let zip_path = root.join("b.zip");
        build_zip(&zip_path, &[(DB_FILENAME, &marker_db_bytes("NEW"))]);

        restore_full_backup(&data, &data, &zip_path).unwrap();

        assert_eq!(read_marker(&data.join(DB_FILENAME)), "NEW");
        assert!(!data.join("embroidery_shop.db-wal").exists());
        assert!(!data.join(".restore-staging-db").exists());
    }

    #[test]
    fn failed_restore_rolls_back_the_database_too() {
        let (root, data, db) = linux_layout("restore_rollback");
        fs::write(db.join(DB_FILENAME), b"OLD").unwrap();
        fs::write(db.join("embroidery_shop.db-wal"), b"WAL").unwrap();
        // Live "blocker" is a file, so the archive's "blocker/" dir can't be
        // created and the AppData swap fails after the database swap.
        fs::write(data.join("blocker"), b"x").unwrap();
        let zip_path = root.join("b.zip");
        let new_db = marker_db_bytes("NEW");
        build_zip(
            &zip_path,
            &[(DB_FILENAME, &new_db), ("blocker/child.txt", b"C")],
        );

        let err = restore_full_backup(&data, &db, &zip_path).unwrap_err();
        assert!(err.contains("rolled back"), "{err}");

        assert_eq!(fs::read(db.join(DB_FILENAME)).unwrap(), b"OLD");
        assert_eq!(fs::read(db.join("embroidery_shop.db-wal")).unwrap(), b"WAL");
        // Rolled-back snapshot dirs are empty and removed.
        let leftovers: Vec<_> = fs::read_dir(&db)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with('.'))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }
}
