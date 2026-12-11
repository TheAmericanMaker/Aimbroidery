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
use std::path::PathBuf;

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
    pub passphrase: String,
}

#[derive(Serialize)]
pub struct CloudBackupResult {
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
    pub prefix: String,
}

#[derive(Serialize)]
pub struct CloudBackupEntry {
    pub key: String,
    pub size_bytes: i64,
    pub last_modified: String,
}

#[derive(Deserialize)]
pub struct RestoreRequest {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    pub passphrase: String,
    pub object_key: String,
    pub restore_path: String,
}

// ── S3 client builder ───────────────────────────────────────────────────────

fn build_s3_client(endpoint: &str, region: &str, access_key: &str, secret_key: &str) -> S3Client {
    let creds = Credentials::new(access_key, secret_key, None, None, "bobbinboss");
    let mut builder = S3ConfigBuilder::new()
        .region(Region::new(region.to_string()))
        .credentials_provider(creds)
        .force_path_style(true); // Required for S3-compatible providers (Backblaze, Wasabi, MinIO)

    if !endpoint.is_empty() {
        builder = builder.endpoint_url(endpoint);
    }

    S3Client::from_conf(builder.build())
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
    config: CloudConfig,
    db_path: String,
) -> Result<CloudBackupResult, String> {
    // Create a consistent snapshot using VACUUM INTO (D3.2)
    // This ensures the backup is a clean, self-contained SQLite file
    // even when the main database is in WAL mode with active connections.
    let snapshot_path = format!("{db_path}.backup-snapshot");

    // Remove any stale snapshot from a previous interrupted backup
    let _ = tokio::fs::remove_file(&snapshot_path).await;

    // VACUUM INTO must run synchronously on a new connection to avoid
    // interfering with the app's active connection pool.
    let snap = snapshot_path.clone();
    let src = db_path.clone();
    let vacuum_result = tokio::task::spawn_blocking(move || {
        let conn = rusqlite::Connection::open_with_flags(
            &src,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| format!("Failed to open database for snapshot: {e}"))?;

        conn.execute_batch(&format!("VACUUM INTO '{snap}';"))
            .map_err(|e| format!("VACUUM INTO failed: {e}"))?;

        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("Snapshot task panicked: {e}"))?;

    vacuum_result?;

    // Read the clean snapshot (not the live DB file)
    let data = tokio::fs::read(&snapshot_path)
        .await
        .map_err(|e| format!("Failed to read snapshot: {e}"))?;

    // Clean up snapshot file
    let _ = tokio::fs::remove_file(&snapshot_path).await;

    // Encrypt
    let encrypted = encrypt_data(&data, &config.passphrase)?;
    let size = encrypted.len() as u64;

    // Generate object key with timestamp
    let now = chrono_timestamp();
    let object_key = format!("bobbinboss/backup_{now}.db.enc");

    // Upload to S3
    let client = build_s3_client(
        &config.endpoint,
        &config.region,
        &config.access_key,
        &config.secret_key,
    );

    client
        .put_object()
        .bucket(&config.bucket)
        .key(&object_key)
        .body(ByteStream::from(encrypted))
        .content_type("application/octet-stream")
        .send()
        .await
        .map_err(|e| format!("S3 upload error: {e}"))?;

    Ok(CloudBackupResult {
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
    let client = build_s3_client(
        &request.endpoint,
        &request.region,
        &request.access_key,
        &request.secret_key,
    );

    let resp = client
        .list_objects_v2()
        .bucket(&request.bucket)
        .prefix(&request.prefix)
        .send()
        .await
        .map_err(|e| format!("S3 list error: {e}"))?;

    let entries = resp
        .contents()
        .iter()
        .filter(|obj| obj.key().unwrap_or("").ends_with(".db.enc"))
        .map(|obj| CloudBackupEntry {
            key: obj.key().unwrap_or("").to_string(),
            size_bytes: obj.size().unwrap_or(0),
            last_modified: obj
                .last_modified()
                .map(|d| d.to_string())
                .unwrap_or_default(),
        })
        .collect();

    Ok(entries)
}

/// Download and decrypt a backup from cloud storage.
/// IMPORTANT: The caller (TypeScript) must close the active database connection
/// before calling this command, and reopen it after.
///
/// Order of operations (important for tamper resistance): download → decrypt
/// → validate the SQLite magic bytes in memory → only then write to a staging
/// file → rename into place. A forged/corrupt payload is rejected before any
/// bytes touch disk.
#[tauri::command]
pub async fn cloud_backup_restore(request: RestoreRequest) -> Result<CloudBackupResult, String> {
    let client = build_s3_client(
        &request.endpoint,
        &request.region,
        &request.access_key,
        &request.secret_key,
    );

    // Download from S3
    let resp = client
        .get_object()
        .bucket(&request.bucket)
        .key(&request.object_key)
        .send()
        .await
        .map_err(|e| format!("S3 download error: {e}"))?;

    let encrypted = resp
        .body
        .collect()
        .await
        .map_err(|e| format!("Failed to read S3 response: {e}"))?
        .into_bytes();

    // Decrypt
    let decrypted = decrypt_data(&encrypted, &request.passphrase)?;

    // Validate: decrypted data must be a valid SQLite file (header: "SQLite format 3\0")
    if decrypted.len() < 16 || &decrypted[..16] != b"SQLite format 3\0" {
        return Err(
            "Decrypted data is not a valid SQLite database file. The backup may be corrupted."
                .to_string(),
        );
    }

    let restore_path = PathBuf::from(&request.restore_path);
    if let Some(parent) = restore_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("Failed to create directory: {e}"))?;
    }

    // Write to a staging file first, then rename into place.
    // This avoids partial writes to the live DB file.
    let staging_path = restore_path.with_extension("db.restoring");
    tokio::fs::write(&staging_path, &decrypted)
        .await
        .map_err(|e| format!("Failed to write staging file: {e}"))?;

    // Create a pre-restore backup of the current database (if it exists)
    if restore_path.exists() {
        let backup_path = restore_path.with_extension("db.pre-restore-backup");
        if let Err(e) = tokio::fs::copy(&restore_path, &backup_path).await {
            // Non-fatal: warn but proceed
            eprintln!("Warning: could not create pre-restore backup: {e}");
        }
        // Also remove WAL and SHM files if present (stale WAL from old connection)
        let wal_path = restore_path.with_extension("db-wal");
        let shm_path = restore_path.with_extension("db-shm");
        let _ = tokio::fs::remove_file(&wal_path).await;
        let _ = tokio::fs::remove_file(&shm_path).await;
    }

    // Atomic-ish rename from staging to live path
    tokio::fs::rename(&staging_path, &restore_path)
        .await
        .map_err(|e| format!("Failed to move restored file into place: {e}"))?;

    Ok(CloudBackupResult {
        success: true,
        message: "Backup restored successfully. Please restart the application for changes to take effect.".to_string(),
        object_key: Some(request.object_key),
        size_bytes: Some(decrypted.len() as u64),
    })
}

/// Test S3 connection by listing bucket contents.
#[tauri::command]
pub async fn cloud_backup_test_connection(
    endpoint: String,
    region: String,
    bucket: String,
    access_key: String,
    secret_key: String,
) -> Result<CloudBackupResult, String> {
    let client = build_s3_client(&endpoint, &region, &access_key, &secret_key);

    match client
        .list_objects_v2()
        .bucket(&bucket)
        .max_keys(1)
        .send()
        .await
    {
        Ok(_) => Ok(CloudBackupResult {
            success: true,
            message: "Connection successful".to_string(),
            object_key: None,
            size_bytes: None,
        }),
        Err(e) => Ok(CloudBackupResult {
            success: false,
            message: format!("Connection failed: {e}"),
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
