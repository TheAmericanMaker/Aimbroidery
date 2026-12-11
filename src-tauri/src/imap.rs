use async_imap::types::Fetch;
use base64::Engine;
use futures::TryStreamExt;
use mailparse::{parse_mail, MailHeaderMap, ParsedMail};
use serde::{Deserialize, Serialize};
use std::fmt;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite, ReadBuf};
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_rustls::TlsConnector;
use tokio_util::compat::{Compat, TokioAsyncReadCompatExt};

/// Connection + login timeout (TCP, TLS handshake, IMAP login)
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
/// Timeout for fetch/select operations that may transfer large payloads
const FETCH_TIMEOUT: Duration = Duration::from_secs(60);
/// Timeout for quick operations (flag changes, expunge, logout)
const OP_TIMEOUT: Duration = Duration::from_secs(15);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct ImapConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    pub tls: bool,
}

#[derive(Serialize, Clone)]
pub struct EmailEnvelope {
    pub uid: u32,
    pub from_address: String,
    pub from_name: String,
    pub to_address: String,
    pub subject: String,
    pub date: String,
    pub is_read: bool,
    pub has_attachments: bool,
    pub folder: String,
    pub snippet: String,
}

#[derive(Serialize)]
pub struct AttachmentInfo {
    pub filename: String,
    pub mime_type: String,
    pub size: usize,
    pub part_index: usize,
}

#[derive(Serialize)]
pub struct EmailFull {
    pub uid: u32,
    pub from_address: String,
    pub from_name: String,
    pub to_address: String,
    pub subject: String,
    pub date: String,
    pub is_read: bool,
    pub body_text: String,
    pub body_html: String,
    pub attachments: Vec<AttachmentInfo>,
    pub folder: String,
}

#[derive(Deserialize)]
pub struct FetchEmailsRequest {
    pub config: ImapConfig,
    pub folder: String,
    pub page: u32,
    pub page_size: u32,
}

#[derive(Serialize)]
pub struct FetchEmailsResult {
    pub emails: Vec<EmailEnvelope>,
    pub total_count: u32,
}

#[derive(Serialize)]
pub struct ImapResult {
    pub success: bool,
    pub message: String,
}

// ---------------------------------------------------------------------------
// Stream wrapper (allows a single Session type for both TLS and plain TCP)
// ---------------------------------------------------------------------------

enum ImapStream {
    Tls(Box<tokio_rustls::client::TlsStream<TcpStream>>),
    Plain(TcpStream),
}

impl fmt::Debug for ImapStream {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Tls(_) => write!(f, "ImapStream::Tls"),
            Self::Plain(_) => write!(f, "ImapStream::Plain"),
        }
    }
}

impl Unpin for ImapStream {}

impl AsyncRead for ImapStream {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tls(s) => Pin::new(&mut **s).poll_read(cx, buf),
            Self::Plain(s) => Pin::new(s).poll_read(cx, buf),
        }
    }
}

impl AsyncWrite for ImapStream {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        match self.get_mut() {
            Self::Tls(s) => Pin::new(&mut **s).poll_write(cx, buf),
            Self::Plain(s) => Pin::new(s).poll_write(cx, buf),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tls(s) => Pin::new(&mut **s).poll_flush(cx),
            Self::Plain(s) => Pin::new(s).poll_flush(cx),
        }
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tls(s) => Pin::new(&mut **s).poll_shutdown(cx),
            Self::Plain(s) => Pin::new(s).poll_shutdown(cx),
        }
    }
}

// ---------------------------------------------------------------------------
// TLS connection helper
// ---------------------------------------------------------------------------

async fn connect_imap(
    config: &ImapConfig,
) -> Result<async_imap::Session<Compat<ImapStream>>, String> {
    timeout(CONNECT_TIMEOUT, connect_imap_inner(config))
        .await
        .map_err(|_| {
            format!(
                "IMAP connection timed out after {}s",
                CONNECT_TIMEOUT.as_secs()
            )
        })?
}

async fn connect_imap_inner(
    config: &ImapConfig,
) -> Result<async_imap::Session<Compat<ImapStream>>, String> {
    let addr = format!("{}:{}", config.host, config.port);

    if config.tls {
        let tcp = TcpStream::connect(&addr)
            .await
            .map_err(|e| format!("TCP connect failed: {e}"))?;

        let mut root_store = rustls::RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());

        let tls_config = rustls::ClientConfig::builder()
            .with_root_certificates(root_store)
            .with_no_client_auth();

        let connector = TlsConnector::from(Arc::new(tls_config));
        let server_name = rustls::pki_types::ServerName::try_from(config.host.clone())
            .map_err(|e| format!("Invalid server name: {e}"))?;
        let tls_stream = connector
            .connect(server_name, tcp)
            .await
            .map_err(|e| format!("TLS handshake failed: {e}"))?;

        let client = async_imap::Client::new(ImapStream::Tls(Box::new(tls_stream)).compat());
        let session = client
            .login(&config.username, &config.password)
            .await
            .map_err(|e| format!("IMAP login failed: {}", e.0))?;
        Ok(session)
    } else {
        let tcp = TcpStream::connect(&addr)
            .await
            .map_err(|e| format!("TCP connect failed: {e}"))?;

        let client = async_imap::Client::new(ImapStream::Plain(tcp).compat());
        let session = client
            .login(&config.username, &config.password)
            .await
            .map_err(|e| format!("IMAP login failed: {}", e.0))?;
        Ok(session)
    }
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

fn extract_address(headers: &[mailparse::MailHeader], key: &str) -> (String, String) {
    let raw = headers.get_first_value(key).unwrap_or_default();
    // Try to parse "Name <email>" format
    if let Some(lt) = raw.find('<') {
        if let Some(gt) = raw.find('>') {
            let email = raw[lt + 1..gt].trim().to_string();
            let name = raw[..lt].trim().trim_matches('"').to_string();
            return (email, name);
        }
    }
    (raw.trim().to_string(), String::new())
}

fn snippet_from_text(text: &str, max_chars: usize) -> String {
    let clean: String = text
        .chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect();
    let trimmed = clean.trim();
    // Use char count (not byte count) to avoid panicking on multi-byte UTF-8
    let char_count = trimmed.chars().count();
    if char_count <= max_chars {
        trimmed.to_string()
    } else {
        let truncated: String = trimmed.chars().take(max_chars).collect();
        format!("{truncated}…")
    }
}

fn has_attachments(parsed: &ParsedMail) -> bool {
    for part in &parsed.subparts {
        let disposition = part
            .headers
            .get_first_value("Content-Disposition")
            .unwrap_or_default();
        if disposition.starts_with("attachment") {
            return true;
        }
        if has_attachments(part) {
            return true;
        }
    }
    false
}

fn extract_body_text(parsed: &ParsedMail) -> String {
    if parsed.subparts.is_empty() {
        let ct = parsed.ctype.mimetype.to_lowercase();
        if ct.starts_with("text/plain") {
            return parsed.get_body().unwrap_or_default();
        }
        return String::new();
    }
    for part in &parsed.subparts {
        let result = extract_body_text(part);
        if !result.is_empty() {
            return result;
        }
    }
    String::new()
}

fn extract_body_html(parsed: &ParsedMail) -> String {
    if parsed.subparts.is_empty() {
        let ct = parsed.ctype.mimetype.to_lowercase();
        if ct.starts_with("text/html") {
            return parsed.get_body().unwrap_or_default();
        }
        return String::new();
    }
    for part in &parsed.subparts {
        let result = extract_body_html(part);
        if !result.is_empty() {
            return result;
        }
    }
    String::new()
}

fn collect_attachments(parsed: &ParsedMail, index: &mut usize, out: &mut Vec<AttachmentInfo>) {
    for part in &parsed.subparts {
        let disposition = part
            .headers
            .get_first_value("Content-Disposition")
            .unwrap_or_default();
        if disposition.starts_with("attachment") || disposition.starts_with("inline") {
            let filename = part
                .ctype
                .params
                .get("name")
                .cloned()
                .or_else(|| {
                    // Try Content-Disposition filename param
                    disposition.split(';').find_map(|p| {
                        let p = p.trim();
                        if p.starts_with("filename=") {
                            Some(
                                p.trim_start_matches("filename=")
                                    .trim_matches('"')
                                    .to_string(),
                            )
                        } else {
                            None
                        }
                    })
                })
                .unwrap_or_else(|| format!("attachment_{index}"));

            // Only include if it looks like an actual attachment (skip inline text parts)
            let ct = part.ctype.mimetype.to_lowercase();
            if disposition.starts_with("attachment") || !ct.starts_with("text/") {
                let body = part.get_body_raw().unwrap_or_default();
                out.push(AttachmentInfo {
                    filename,
                    mime_type: part.ctype.mimetype.clone(),
                    size: body.len(),
                    part_index: *index,
                });
            }
        }
        *index += 1;
        collect_attachments(part, index, out);
    }
}

fn envelope_from_fetch(fetch: &Fetch, folder: &str) -> Option<EmailEnvelope> {
    let uid = fetch.uid?;
    let body = fetch.body()?;
    let parsed = parse_mail(body).ok()?;
    let headers = &parsed.headers;

    let (from_address, from_name) = extract_address(headers, "From");
    let (to_address, _) = extract_address(headers, "To");
    let subject = headers.get_first_value("Subject").unwrap_or_default();
    let date = headers.get_first_value("Date").unwrap_or_default();

    let mut flags = fetch.flags();
    let is_read = flags.any(|f| matches!(f, async_imap::types::Flag::Seen));

    let body_text = extract_body_text(&parsed);
    let snippet = snippet_from_text(&body_text, 120);

    Some(EmailEnvelope {
        uid,
        from_address,
        from_name,
        to_address,
        subject,
        date,
        is_read,
        has_attachments: has_attachments(&parsed),
        folder: folder.to_string(),
        snippet,
    })
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn test_imap_connection(config: ImapConfig) -> Result<ImapResult, String> {
    match connect_imap(&config).await {
        Ok(mut session) => {
            let _ = timeout(OP_TIMEOUT, session.logout()).await;
            Ok(ImapResult {
                success: true,
                message: "IMAP connection successful".to_string(),
            })
        }
        Err(e) => Ok(ImapResult {
            success: false,
            message: format!("Connection failed: {e}"),
        }),
    }
}

#[tauri::command]
pub async fn fetch_emails(request: FetchEmailsRequest) -> Result<FetchEmailsResult, String> {
    let mut session = connect_imap(&request.config).await?;

    let mailbox = timeout(FETCH_TIMEOUT, session.select(&request.folder))
        .await
        .map_err(|_| format!("Selecting folder '{}' timed out", request.folder))?
        .map_err(|e| format!("Failed to select folder '{}': {e}", request.folder))?;

    let total = mailbox.exists;
    if total == 0 {
        let _ = timeout(OP_TIMEOUT, session.logout()).await;
        return Ok(FetchEmailsResult {
            emails: vec![],
            total_count: 0,
        });
    }

    // Calculate range for pagination (IMAP sequence numbers are 1-based, newest last)
    let end = total as i64 - (request.page * request.page_size) as i64;
    let start = (end - request.page_size as i64 + 1).max(1);
    if end < 1 {
        let _ = timeout(OP_TIMEOUT, session.logout()).await;
        return Ok(FetchEmailsResult {
            emails: vec![],
            total_count: total,
        });
    }

    let range = format!("{}:{}", start, end);

    let fetch_future = async {
        let fetches: Vec<Fetch> = session
            .fetch(&range, "(UID FLAGS BODY.PEEK[])")
            .await
            .map_err(|e| format!("Fetch failed: {e}"))?
            .try_collect()
            .await
            .map_err(|e| format!("Stream error: {e}"))?;
        Ok::<_, String>(fetches)
    };

    let fetches = timeout(FETCH_TIMEOUT, fetch_future)
        .await
        .map_err(|_| "Fetching emails timed out".to_string())??;

    let mut emails: Vec<EmailEnvelope> = Vec::new();
    for fetch in fetches.iter() {
        if let Some(env) = envelope_from_fetch(fetch, &request.folder) {
            emails.push(env);
        }
    }

    // Sort newest first
    emails.reverse();

    let _ = timeout(OP_TIMEOUT, session.logout()).await;
    Ok(FetchEmailsResult {
        emails,
        total_count: total,
    })
}

#[tauri::command]
pub async fn fetch_email_body(
    config: ImapConfig,
    folder: String,
    uid: u32,
) -> Result<EmailFull, String> {
    let mut session = connect_imap(&config).await?;

    timeout(FETCH_TIMEOUT, session.select(&folder))
        .await
        .map_err(|_| "Selecting folder timed out".to_string())?
        .map_err(|e| format!("Failed to select folder: {e}"))?;

    let fetch_future = async {
        let fetches: Vec<Fetch> = session
            .uid_fetch(uid.to_string(), "(UID FLAGS BODY[])")
            .await
            .map_err(|e| format!("Fetch failed: {e}"))?
            .try_collect()
            .await
            .map_err(|e| format!("Stream error: {e}"))?;
        Ok::<_, String>(fetches)
    };

    let fetches = timeout(FETCH_TIMEOUT, fetch_future)
        .await
        .map_err(|_| "Fetching email body timed out".to_string())??;

    let fetch = fetches
        .first()
        .ok_or_else(|| "Email not found".to_string())?;

    let body_raw = fetch.body().ok_or("No body in email")?;
    let parsed = parse_mail(body_raw).map_err(|e| format!("Parse error: {e}"))?;

    let headers = &parsed.headers;
    let (from_address, from_name) = extract_address(headers, "From");
    let (to_address, _) = extract_address(headers, "To");
    let subject = headers.get_first_value("Subject").unwrap_or_default();
    let date = headers.get_first_value("Date").unwrap_or_default();

    let mut flags = fetch.flags();
    let is_read = flags.any(|f| matches!(f, async_imap::types::Flag::Seen));

    let body_text = extract_body_text(&parsed);
    let body_html = extract_body_html(&parsed);

    let mut part_index = 0usize;
    let mut attachments = Vec::new();
    collect_attachments(&parsed, &mut part_index, &mut attachments);

    // Mark as seen
    let mark_seen = async {
        let _: Vec<Fetch> = session
            .uid_store(uid.to_string(), "+FLAGS (\\Seen)")
            .await
            .map_err(|e| format!("Store flags error: {e}"))?
            .try_collect()
            .await
            .unwrap_or_default();
        Ok::<_, String>(())
    };
    let _ = timeout(OP_TIMEOUT, mark_seen).await;

    let _ = timeout(OP_TIMEOUT, session.logout()).await;

    Ok(EmailFull {
        uid,
        from_address,
        from_name,
        to_address,
        subject,
        date,
        is_read,
        body_text,
        body_html,
        attachments,
        folder,
    })
}

#[tauri::command]
pub async fn download_attachment(
    config: ImapConfig,
    folder: String,
    uid: u32,
    part_index: usize,
) -> Result<String, String> {
    let mut session = connect_imap(&config).await?;

    timeout(FETCH_TIMEOUT, session.select(&folder))
        .await
        .map_err(|_| "Selecting folder timed out".to_string())?
        .map_err(|e| format!("Failed to select folder: {e}"))?;

    let fetch_future = async {
        let fetches: Vec<Fetch> = session
            .uid_fetch(uid.to_string(), "BODY[]")
            .await
            .map_err(|e| format!("Fetch failed: {e}"))?
            .try_collect()
            .await
            .map_err(|e| format!("Stream error: {e}"))?;
        Ok::<_, String>(fetches)
    };

    let fetches = timeout(FETCH_TIMEOUT, fetch_future)
        .await
        .map_err(|_| "Downloading attachment timed out".to_string())??;

    let fetch = fetches
        .first()
        .ok_or_else(|| "Email not found".to_string())?;

    let body_raw = fetch.body().ok_or("No body")?;
    let parsed = parse_mail(body_raw).map_err(|e| format!("Parse error: {e}"))?;

    // Flatten all parts and find the one at the given index
    fn find_part_at_index<'a>(
        parsed: &'a ParsedMail<'a>,
        target: usize,
        current: &mut usize,
    ) -> Option<&'a ParsedMail<'a>> {
        for part in &parsed.subparts {
            let disposition = part
                .headers
                .get_first_value("Content-Disposition")
                .unwrap_or_default();
            if disposition.starts_with("attachment") || disposition.starts_with("inline") {
                let ct = part.ctype.mimetype.to_lowercase();
                if (disposition.starts_with("attachment") || !ct.starts_with("text/"))
                    && *current == target
                {
                    return Some(part);
                }
            }
            *current += 1;
            if let Some(found) = find_part_at_index(part, target, current) {
                return Some(found);
            }
        }
        None
    }

    let mut idx = 0usize;
    let part = find_part_at_index(&parsed, part_index, &mut idx).ok_or("Attachment not found")?;

    let raw = part
        .get_body_raw()
        .map_err(|e| format!("Body decode error: {e}"))?;

    let _ = timeout(OP_TIMEOUT, session.logout()).await;

    // Return as base64
    Ok(base64::engine::general_purpose::STANDARD.encode(&raw))
}

#[tauri::command]
pub async fn delete_email(
    config: ImapConfig,
    folder: String,
    uid: u32,
) -> Result<ImapResult, String> {
    let mut session = connect_imap(&config).await?;

    timeout(OP_TIMEOUT, session.select(&folder))
        .await
        .map_err(|_| "Selecting folder timed out".to_string())?
        .map_err(|e| format!("Failed to select folder: {e}"))?;

    // Set the \Deleted flag
    let delete_future = async {
        let _: Vec<Fetch> = session
            .uid_store(uid.to_string(), "+FLAGS (\\Deleted)")
            .await
            .map_err(|e| format!("Failed to delete: {e}"))?
            .try_collect()
            .await
            .map_err(|e| format!("Stream error: {e}"))?;
        Ok::<_, String>(())
    };

    timeout(OP_TIMEOUT, delete_future)
        .await
        .map_err(|_| "Delete operation timed out".to_string())??;

    // Expunge to actually remove
    let expunge_future = async {
        let _: Vec<u32> = session
            .expunge()
            .await
            .map_err(|e| format!("Expunge failed: {e}"))?
            .try_collect()
            .await
            .map_err(|e| format!("Stream error: {e}"))?;
        Ok::<_, String>(())
    };

    timeout(OP_TIMEOUT, expunge_future)
        .await
        .map_err(|_| "Expunge timed out".to_string())??;

    let _ = timeout(OP_TIMEOUT, session.logout()).await;

    Ok(ImapResult {
        success: true,
        message: "Email deleted".to_string(),
    })
}

#[tauri::command]
pub async fn mark_email_read(
    config: ImapConfig,
    folder: String,
    uid: u32,
    read: bool,
) -> Result<ImapResult, String> {
    let mut session = connect_imap(&config).await?;

    timeout(OP_TIMEOUT, session.select(&folder))
        .await
        .map_err(|_| "Selecting folder timed out".to_string())?
        .map_err(|e| format!("Failed to select folder: {e}"))?;

    let flag_op = if read {
        "+FLAGS (\\Seen)"
    } else {
        "-FLAGS (\\Seen)"
    };

    let store_future = async {
        let _: Vec<Fetch> = session
            .uid_store(uid.to_string(), flag_op)
            .await
            .map_err(|e| format!("Failed to update flags: {e}"))?
            .try_collect()
            .await
            .map_err(|e| format!("Stream error: {e}"))?;
        Ok::<_, String>(())
    };

    timeout(OP_TIMEOUT, store_future)
        .await
        .map_err(|_| "Flag update timed out".to_string())??;

    let _ = timeout(OP_TIMEOUT, session.logout()).await;

    Ok(ImapResult {
        success: true,
        message: if read {
            "Marked as read".to_string()
        } else {
            "Marked as unread".to_string()
        },
    })
}
