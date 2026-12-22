use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Nonce};
use aws_credential_types::Credentials;
use aws_sdk_s3::config::{Builder as S3ConfigBuilder, Region};
use aws_sdk_s3::primitives::ByteStream;
use aws_sdk_s3::Client as S3Client;
use pbkdf2::pbkdf2_hmac;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::io::Write;
use std::path::Path;
use std::time::Duration;
use tauri::Manager;

use crate::{backup_security, DB_FILENAME, DB_FILES};

#[path = "aws_login.rs"]
mod aws_login;
#[path = "recovery.rs"]
mod recovery;

const PBKDF2_ITERATIONS: u32 = 600_000;
const SALT_LEN: usize = 32;
const NONCE_LEN: usize = 12;

// ── Types ───────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct CloudConfig {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub aws_profile: Option<String>,
    pub passphrase: String,
}

#[derive(Serialize)]
pub struct ShopCounts {
    customers: u64,
    orders: u64,
    designs: u64,
}

#[derive(Serialize)]
pub struct CloudBackupResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub records: Option<ShopCounts>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery: Option<recovery::Coverage>,
    pub success: bool,
    pub message: String,
    pub object_key: Option<String>,
    pub size_bytes: Option<u64>,
}

#[derive(Deserialize)]
pub struct ListBackupsRequest {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub aws_profile: Option<String>,
    pub prefix: String,
}

#[derive(Serialize)]
pub struct CloudBackupEntry {
    pub key: String,
    pub size_bytes: i64,
    pub last_modified: String,
}

#[derive(Deserialize)]
pub struct DownloadRequest {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub aws_profile: Option<String>,
    pub passphrase: String,
    pub object_key: String,
}

#[derive(Deserialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum RestoreRequest {
    Download(DownloadRequest),
    Apply { rid: tauri::ResourceId },
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum RestoreResponse {
    Downloaded {
        rid: tauri::ResourceId,
        records: ShopCounts,
        #[serde(skip_serializing_if = "Option::is_none")]
        recovery: Option<recovery::Coverage>,
    },
    Applied {
        report: backup_security::RestoreReport,
        previous_database: String,
        size_bytes: u64,
    },
    Refused {
        refused: String,
    },
}

// A download cannot write to the shop. The initiating webview must explicitly
// consume its one-shot handle after closing the database. No bytes cross IPC.
struct Download(Vec<u8>);
impl tauri::Resource for Download {}

// ── S3 client builder ───────────────────────────────────────────────────────

async fn build_s3_client(
    endpoint: &str,
    region: &str,
    bucket: &str,
    access_key: &str,
    secret_key: &str,
    aws_profile: Option<&str>,
) -> Result<(S3Client, Option<String>), String> {
    let (creds, owner) = match aws_profile {
        Some(name) => {
            if !endpoint.is_empty() || !access_key.is_empty() || !secret_key.is_empty() {
                return Err("AWS login cannot be combined with keys or a custom endpoint.".into());
            }
            let (creds, owner) = aws_login::credentials(name, region, bucket).await?;
            (creds, Some(owner))
        }
        None => (
            Credentials::new(access_key, secret_key, None, None, "self-managed"),
            None,
        ),
    };
    let mut builder = S3ConfigBuilder::new()
        .behavior_version_latest()
        .region(Region::new(region.to_string()))
        .credentials_provider(creds)
        .force_path_style(true); // Required for S3-compatible providers (Backblaze, Wasabi, MinIO)

    if !endpoint.is_empty() {
        builder = builder.endpoint_url(endpoint);
    }

    Ok((S3Client::from_conf(builder.build()), owner))
}

// Never persist provider responses, signed request details or profile cache errors.
fn storage_error(operation: &str, login: bool) -> String {
    if login {
        format!("Amazon S3 {operation} failed. Check your AWS login, region, bucket ownership and permissions.")
    } else {
        format!("S3 {operation} failed. Check your connection and storage settings.")
    }
}

// ── Encryption ──────────────────────────────────────────────────────────────

/// Encrypt data with AES-256-GCM using a passphrase-derived key (PBKDF2).
/// Output format: [32 bytes salt][12 bytes nonce][ciphertext...]
fn encrypt_data(data: &[u8], passphrase: &str) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);

    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), &salt, PBKDF2_ITERATIONS, &mut key);

    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("Cipher init error: {e}"))?;

    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, data)
        .map_err(|e| format!("Encryption error: {e}"))?;

    // Prepend salt + nonce
    let mut output = Vec::with_capacity(SALT_LEN + NONCE_LEN + ciphertext.len());
    output.extend_from_slice(&salt);
    output.extend_from_slice(&nonce_bytes);
    output.extend_from_slice(&ciphertext);
    Ok(output)
}

/// Decrypt data encrypted with encrypt_data.
fn decrypt_data(data: &[u8], passphrase: &str) -> Result<Vec<u8>, String> {
    if data.len() < SALT_LEN + NONCE_LEN + 16 {
        return Err("Data too short to be a valid encrypted backup".to_string());
    }

    let salt = &data[..SALT_LEN];
    let nonce_bytes = &data[SALT_LEN..SALT_LEN + NONCE_LEN];
    let ciphertext = &data[SALT_LEN + NONCE_LEN..];

    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, PBKDF2_ITERATIONS, &mut key);

    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("Cipher init error: {e}"))?;

    let nonce = Nonce::from_slice(nonce_bytes);

    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "Decryption failed — wrong passphrase or corrupted data".to_string())
}

// ── Tauri commands ──────────────────────────────────────────────────────────

/// Upload an encrypted backup of the database to S3-compatible storage.
///
/// Uses VACUUM INTO to produce a WAL-consistent snapshot (D3.2 fix).
/// This avoids reading a potentially inconsistent file while SQLite's
/// WAL mode has uncommitted pages.
#[tauri::command]
pub async fn cloud_backup_upload(
    app: tauri::AppHandle,
    config: CloudConfig,
    db_path: String,
    recovery: Option<bool>,
) -> Result<CloudBackupResult, String> {
    let dir = crate::database_dir(&app)?;
    let data = crate::app_data_dir(&app)?;
    let live = dir.join(DB_FILENAME);
    if live != Path::new(&db_path) || config.passphrase.trim().is_empty() {
        return Err("Select the default SQLite shop and a non-empty backup passphrase.".into());
    }
    let (client, owner) = build_s3_client(
        &config.endpoint,
        &config.region,
        &config.bucket,
        &config.access_key,
        &config.secret_key,
        config.aws_profile.as_deref(),
    )
    .await?;
    let (encrypted, coverage, records) = tokio::task::spawn_blocking(move || {
        let staging = backup_security::SnapshotDir::create(&dir)?;
        let snapshot = staging.0.join(DB_FILENAME);
        backup_security::snapshot_sqlite(&live, &snapshot)?;
        let records = snapshot_counts(&snapshot)?;
        let (plain, coverage) = if recovery == Some(true) {
            let (bytes, coverage) = recovery::pack(&snapshot, &data)?;
            (bytes, Some(coverage))
        } else {
            (std::fs::read(snapshot).map_err(|e| e.to_string())?, None)
        };
        Ok::<_, String>((encrypt_data(&plain, &config.passphrase)?, coverage, records))
    })
    .await
    .map_err(|_| "Snapshot interrupted before upload.")??;
    let size = encrypted.len() as u64;

    // Generate object key with timestamp
    let now = chrono_timestamp();
    let suffix = if coverage.is_some() {
        format!("_{:016x}.recovery.enc", OsRng.next_u64())
    } else {
        ".db.enc".into()
    };
    let object_key = format!("bobbinboss/backup_{now}{suffix}");

    // Upload to S3
    client
        .put_object()
        .set_expected_bucket_owner(owner)
        .set_if_none_match(config.aws_profile.as_ref().map(|_| "*".into()))
        .bucket(&config.bucket)
        .key(&object_key)
        .body(ByteStream::from(encrypted))
        .content_type("application/octet-stream")
        .send()
        .await
        .map_err(|_| storage_error("upload", config.aws_profile.is_some()))?;

    Ok(CloudBackupResult {
        records: Some(records),
        recovery: coverage,
        success: true,
        message: "Backup uploaded successfully".to_string(),
        object_key: Some(object_key),
        size_bytes: Some(size),
    })
}

/// List cloud backups in the bucket.
#[tauri::command]
pub async fn cloud_backup_list(
    request: ListBackupsRequest,
) -> Result<Vec<CloudBackupEntry>, String> {
    let (client, owner) = build_s3_client(
        &request.endpoint,
        &request.region,
        &request.bucket,
        &request.access_key,
        &request.secret_key,
        request.aws_profile.as_deref(),
    )
    .await?;

    let mut pages = client
        .list_objects_v2()
        .set_expected_bucket_owner(owner)
        .bucket(&request.bucket)
        .prefix(&request.prefix)
        .into_paginator()
        .send();
    let mut entries = Vec::new();
    while let Some(page) = pages.next().await {
        let page = page.map_err(|_| storage_error("list", request.aws_profile.is_some()))?;
        for obj in page.contents() {
            let key = obj.key().unwrap_or_default();
            if key.ends_with(".db.enc") || key.ends_with(".recovery.enc") {
                entries.push(CloudBackupEntry {
                    key: key.to_string(),
                    size_bytes: obj.size().unwrap_or(0),
                    last_modified: obj
                        .last_modified()
                        .map(|d| d.to_string())
                        .unwrap_or_default(),
                });
            }
        }
    }

    Ok(entries)
}

/// Only the read-only network phase has a deadline. Never detach a writer
/// behind a timeout: the caller must know when it is safe to reopen the shop.
#[tauri::command]
pub async fn cloud_backup_restore(
    webview: tauri::Webview,
    request: RestoreRequest,
) -> Result<RestoreResponse, String> {
    match request {
        RestoreRequest::Download(request) => {
            let download = download_backup(request, Duration::from_secs(120)).await?;
            let dir = crate::database_dir(webview.app_handle())?;
            let (download, records, recovery) = tokio::task::spawn_blocking(move || {
                let (records, coverage) = download.preview(&dir)?;
                Ok::<_, String>((download, records, coverage))
            })
            .await
            .map_err(|_| "Preview interrupted. Nothing was changed.")??;
            let rid = webview.resources_table().add(download);
            Ok(RestoreResponse::Downloaded {
                rid,
                records,
                recovery,
            })
        }
        RestoreRequest::Apply { rid } => {
            let download = webview
                .resources_table()
                .take::<Download>(rid)
                .map_err(|_| "This download is no longer available. Please try again.")?;
            let db_dir = crate::database_dir(webview.app_handle())?;
            let app_data = crate::app_data_dir(webview.app_handle())?;
            // A returned refusal means the writer finished without committing.
            // A panic or lost IPC reply cannot establish this and must stay an error.
            let outcome =
                tokio::task::spawn_blocking(move || apply_download(&download, &db_dir, &app_data))
                    .await
                    .map_err(|_| "Restore interrupted. Restart and check your database.")?;
            Ok(outcome.unwrap_or_else(|refused| RestoreResponse::Refused { refused }))
        }
    }
}

async fn download_backup(request: DownloadRequest, timeout: Duration) -> Result<Download, String> {
    let (client, owner) = build_s3_client(
        &request.endpoint,
        &request.region,
        &request.bucket,
        &request.access_key,
        &request.secret_key,
        request.aws_profile.as_deref(),
    )
    .await?;

    let is_recovery = request.object_key.ends_with(".recovery.enc");
    let encrypted = tokio::time::timeout(timeout, async {
        let mut resp = client
            .get_object()
            .set_expected_bucket_owner(owner)
            .bucket(&request.bucket)
            .key(&request.object_key)
            .send()
            .await
            .map_err(|_| storage_error("download", request.aws_profile.is_some()))?;
        let mut bytes = Vec::new();
        while let Some(chunk) = resp.body.next().await {
            let chunk =
                chunk.map_err(|_| storage_error("download", request.aws_profile.is_some()))?;
            if is_recovery
                && bytes.len() + chunk.len() > recovery::LIMIT + SALT_LEN + NONCE_LEN + 16
            {
                return Err("Recovery package exceeds the 128 MiB limit.".to_string());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    })
    .await
    .map_err(|_| "Cloud download timed out. Nothing was changed.")??;

    let bytes = decrypt_data(&encrypted, &request.passphrase)?;
    // Never let a renamed object choose a different restore policy.
    if is_recovery != bytes.starts_with(recovery::MAGIC)
        || (!is_recovery && !bytes.starts_with(b"SQLite format 3\0"))
    {
        return Err("Unexpected backup format or version. Nothing was changed.".into());
    }
    Ok(Download(bytes))
}

// Count records visible in the shop, not allocated pages or items in Trash.
// Pre-Trash shops have no deleted_at column until the app migrates them.
fn snapshot_counts(path: &Path) -> Result<ShopCounts, String> {
    let read = || -> rusqlite::Result<ShopCounts> {
        let db = rusqlite::Connection::open_with_flags(
            path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        db.execute_batch("PRAGMA trusted_schema=OFF;")?;
        let count = |table: &str| {
            // Require ordinary tables before running any count on an incoming shop.
            let has_trash: bool = db.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name='deleted_at')
                 FROM pragma_table_list WHERE schema='main' AND type='table' AND name=?1",
                [table],
                |row| row.get(0),
            )?;
            let filter = if has_trash {
                " WHERE deleted_at IS NULL"
            } else {
                ""
            };
            db.query_row(
                &format!("SELECT count(*) FROM {table}{filter}"),
                [],
                |row| row.get(0),
            )
        };
        Ok(ShopCounts {
            customers: count("customers")?,
            orders: count("orders")?,
            designs: count("designs")?,
        })
    };
    read().map_err(|_| {
        "Could not read the shop records in this snapshot. Nothing was replaced.".into()
    })
}

impl Download {
    fn package(&self) -> Result<Option<recovery::Package<'_>>, String> {
        self.0
            .starts_with(recovery::MAGIC)
            .then(|| recovery::Package::parse(&self.0))
            .transpose()
    }

    fn stage<'a>(&'a self, path: &Path) -> Result<Option<recovery::Package<'a>>, String> {
        let package = self.package()?;
        backup_security::create_private_file(path)?
            .write_all(package.as_ref().map_or(&self.0[..], |p| p.database))
            .map_err(|e| format!("Failed to stage the database: {e}"))?;
        Ok(package)
    }

    // Only the authenticated bytes stay in the one-shot resource during review.
    // Discard the private SQLite copy before returning control to the operator.
    fn preview(&self, dir: &Path) -> Result<(ShopCounts, Option<recovery::Coverage>), String> {
        let staging = backup_security::SnapshotDir::create(dir)?;
        let path = staging.0.join(DB_FILENAME);
        let package = self.stage(&path)?;
        Ok((snapshot_counts(&path)?, package.map(|p| p.coverage())))
    }
}

fn apply_download(
    download: &Download,
    db_dir: &Path,
    app_data: &Path,
) -> Result<RestoreResponse, String> {
    let staging = backup_security::SnapshotDir::create(db_dir)?;
    let staged = staging.0.join(DB_FILENAME);
    let package = download.stage(&staged)?;
    let vault = backup_security::decide_vault_key(&staging.0, app_data, true)?;
    let key = backup_security::effective_vault_key(&staging.0, app_data, vault);
    let scan = backup_security::prepare_staged_database(&staging.0, &DB_FILES, key.as_deref())?;
    let assets = package.map(|p| p.prepare(&staged, app_data)).transpose()?;

    let source =
        rusqlite::Connection::open_with_flags(&staged, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| format!("Could not open the staged database: {e}"))?;
    validate_shop(&source)?;
    let mut dest = rusqlite::Connection::open_with_flags(
        db_dir.join(DB_FILENAME),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE,
    )
    .map_err(|e| format!("Could not open the local database: {e}"))?;
    let previous = replace_database(&source, &mut dest, db_dir)?;
    if let Some(files) = assets {
        files.commit();
    }
    Ok(RestoreResponse::Applied {
        report: backup_security::finish_restore(app_data, db_dir, &DB_FILES, Some(scan), vault),
        previous_database: previous.display().to_string(),
        size_bytes: download.0.len() as u64,
    })
}

fn validate_shop(source: &rusqlite::Connection) -> Result<(), String> {
    // A structurally intact SQLite file with a settings table alone isn't a shop.
    source
        .prepare(
            "SELECT o.order_number, o.customer_id, c.name, i.order_id, i.design_file_id,
                    i.design_version_id, v.design_id, d.name, f.file_path, f.design_version_id,
                    a.status, a.design_version_id, m.file_path, u.username, u.password_hash
             FROM orders o, customers c, order_line_items i, design_versions v, designs d,
                  design_files f, design_approvals a, images m, users u LIMIT 0",
        )
        .map_err(|_| "Incomplete Aimbroidery shop database. Nothing was changed.")?;
    if !matches!(
        source.query_row("PRAGMA foreign_key_check", [], |_| Ok(())),
        Err(rusqlite::Error::QueryReturnedNoRows)
    ) {
        return Err("Broken database references in this backup. Nothing was changed.".into());
    }
    Ok(())
}

/// Keep SQLite in charge of the WAL and crash recovery. A zero-page step
/// reserves the write transaction before a separate reader snapshots the old
/// WAL-mode database. Dropping an unfinished Backup rolls the transaction back.
fn replace_database(
    source: &rusqlite::Connection,
    dest: &mut rusqlite::Connection,
    db_dir: &Path,
) -> Result<std::path::PathBuf, String> {
    use rusqlite::backup::{Backup, StepResult};
    let live = db_dir.join(DB_FILENAME);
    // The connection's message can still be "not an error" until backup_finish.
    let failure = |e: rusqlite::Error| match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::DiskFull) => "Restore stopped: the disk is full.".to_string(),
        Some(code) => format!("Could not restore the local database (SQLite {code:?})."),
        None => format!("Could not restore the local database: {e}"),
    };
    let restore = Backup::new(source, dest).map_err(failure)?;
    if restore.step(0).map_err(failure)? != StepResult::More {
        return Err("The local database is busy. Close other instances and retry.".into());
    }

    let dir = db_dir.join(format!(".pre-restore-cloud-{:016x}", OsRng.next_u64()));
    std::fs::create_dir(&dir).map_err(|e| format!("Could not create a recovery folder: {e}"))?;
    backup_security::restrict_dir(&dir)?;
    let staging = backup_security::SnapshotDir::create(&dir)?;
    let snapshot = staging.0.join(DB_FILENAME);
    backup_security::snapshot_sqlite(&live, &snapshot)?;
    backup_security::restrict_file(&snapshot)?;
    let previous = dir.join(DB_FILENAME);
    std::fs::OpenOptions::new()
        .write(true)
        .open(&snapshot)
        .and_then(|file| file.sync_all())
        .and_then(|_| std::fs::rename(&snapshot, &previous))
        .map_err(|e| format!("Could not save the previous database: {e}"))?;
    #[cfg(unix)]
    for path in [dir.as_path(), db_dir] {
        std::fs::File::open(path)
            .and_then(|d| d.sync_all())
            .map_err(|e| format!("Could not sync the recovery folder: {e}"))?;
    }
    if restore.step(-1).map_err(failure)? != StepResult::Done {
        return Err("The database was busy. Restore rolled back.".into());
    }
    Ok(previous)
}

/// Test S3 connection by listing bucket contents.
#[tauri::command]
pub async fn cloud_backup_test_connection(
    endpoint: String,
    region: String,
    bucket: String,
    access_key: String,
    secret_key: String,
    aws_profile: Option<String>,
) -> Result<CloudBackupResult, String> {
    let (client, owner) = build_s3_client(
        &endpoint,
        &region,
        &bucket,
        &access_key,
        &secret_key,
        aws_profile.as_deref(),
    )
    .await?;

    match client
        .list_objects_v2()
        .set_expected_bucket_owner(owner)
        .bucket(&bucket)
        .max_keys(1)
        .send()
        .await
    {
        Ok(_) => Ok(CloudBackupResult {
            records: None,
            recovery: None,
            success: true,
            message: "Connection successful".to_string(),
            object_key: None,
            size_bytes: None,
        }),
        Err(_) => Ok(CloudBackupResult {
            records: None,
            recovery: None,
            success: false,
            message: storage_error("connection test", aws_profile.is_some()),
            object_key: None,
            size_bytes: None,
        }),
    }
}

/// Timestamp generator for backup object keys.
/// Correctly converts Unix epoch seconds to YYYY-MM-DD_HH-mm-ss format
/// using proper leap year and month-length calculations.
fn chrono_timestamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock before UNIX epoch")
        .as_secs();

    let remaining_secs = secs % 86400;
    let hours = remaining_secs / 3600;
    let minutes = (remaining_secs % 3600) / 60;
    let seconds = remaining_secs % 60;

    // Convert total days since epoch to date using correct calendar math
    let mut days = (secs / 86400) as i64;
    let mut year: i64 = 1970;

    loop {
        let days_in_year = if is_leap_year(year) { 366 } else { 365 };
        if days < days_in_year {
            break;
        }
        days -= days_in_year;
        year += 1;
    }

    let month_days = if is_leap_year(year) {
        [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    } else {
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    };

    let mut month: usize = 0;
    for (i, &md) in month_days.iter().enumerate() {
        if days < md as i64 {
            month = i;
            break;
        }
        days -= md as i64;
    }

    let day = days + 1; // 1-based
    let month = month + 1; // 1-based

    format!("{year}-{month:02}-{day:02}_{hours:02}-{minutes:02}-{seconds:02}")
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

#[cfg(test)]
#[path = "cloud_backup_tests.rs"]
mod tests;
