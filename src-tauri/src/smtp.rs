use base64::Engine;
use lettre::message::header::ContentType;
use lettre::message::{Attachment, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::transport::smtp::client::{Tls, TlsParameters};
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct SmtpConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    /// "starttls" | "tls" | "none"
    pub tls: String,
    pub from_name: String,
    pub from_email: String,
}

#[derive(Deserialize)]
pub struct SendEmailRequest {
    pub config: SmtpConfig,
    pub to_email: String,
    pub to_name: Option<String>,
    pub subject: String,
    pub body: String,
}

#[derive(Serialize)]
pub struct SendEmailResult {
    pub success: bool,
    pub message: String,
}

fn build_transport(config: &SmtpConfig) -> Result<AsyncSmtpTransport<Tokio1Executor>, String> {
    let creds = Credentials::new(config.username.clone(), config.password.clone());

    let builder = match config.tls.as_str() {
        "tls" => {
            let tls_params = TlsParameters::new(config.host.clone())
                .map_err(|e| format!("TLS parameter error: {e}"))?;
            AsyncSmtpTransport::<Tokio1Executor>::relay(&config.host)
                .map_err(|e| format!("SMTP relay error: {e}"))?
                .port(config.port)
                .tls(Tls::Wrapper(tls_params))
        }
        "none" => {
            AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous(&config.host).port(config.port)
        }
        _ => {
            // Default: STARTTLS
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&config.host)
                .map_err(|e| format!("SMTP STARTTLS error: {e}"))?
                .port(config.port)
        }
    };

    Ok(builder.credentials(creds).build())
}

#[tauri::command]
pub async fn send_email(request: SendEmailRequest) -> Result<SendEmailResult, String> {
    let from = if request.config.from_name.is_empty() {
        request.config.from_email.clone()
    } else {
        format!(
            "{} <{}>",
            request.config.from_name, request.config.from_email
        )
    };

    let to = match &request.to_name {
        Some(name) if !name.is_empty() => format!("{name} <{}>", request.to_email),
        _ => request.to_email.clone(),
    };

    let email = Message::builder()
        .from(
            from.parse()
                .map_err(|e| format!("Invalid from address: {e}"))?,
        )
        .to(to.parse().map_err(|e| format!("Invalid to address: {e}"))?)
        .subject(&request.subject)
        .header(ContentType::TEXT_PLAIN)
        .body(request.body.clone())
        .map_err(|e| format!("Failed to build email: {e}"))?;

    let transport = build_transport(&request.config)?;

    match transport.send(email).await {
        Ok(_) => Ok(SendEmailResult {
            success: true,
            message: "Email sent successfully".to_string(),
        }),
        Err(e) => Ok(SendEmailResult {
            success: false,
            message: format!("SMTP error: {e}"),
        }),
    }
}

#[derive(Deserialize)]
pub struct EmailAttachment {
    pub filename: String,
    pub mime_type: String,
    /// Base64-encoded file content
    pub data: String,
}

#[derive(Deserialize)]
pub struct SendEmailWithAttachmentsRequest {
    pub config: SmtpConfig,
    pub to_email: String,
    pub to_name: Option<String>,
    pub subject: String,
    pub body: String,
    pub body_html: Option<String>,
    pub attachments: Vec<EmailAttachment>,
}

#[tauri::command]
pub async fn send_email_with_attachments(
    request: SendEmailWithAttachmentsRequest,
) -> Result<SendEmailResult, String> {
    let from = if request.config.from_name.is_empty() {
        request.config.from_email.clone()
    } else {
        format!(
            "{} <{}>",
            request.config.from_name, request.config.from_email
        )
    };

    let to = match &request.to_name {
        Some(name) if !name.is_empty() => format!("{name} <{}>", request.to_email),
        _ => request.to_email.clone(),
    };

    // Build the body part(s)
    let text_part = SinglePart::builder()
        .header(ContentType::TEXT_PLAIN)
        .body(request.body.clone());

    let mut mixed = if let Some(ref html) = request.body_html {
        let html_part = SinglePart::builder()
            .header(ContentType::TEXT_HTML)
            .body(html.clone());
        MultiPart::mixed().multipart(
            MultiPart::alternative()
                .singlepart(text_part)
                .singlepart(html_part),
        )
    } else {
        MultiPart::mixed().singlepart(text_part)
    };

    // Add attachments
    for att in &request.attachments {
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(&att.data)
            .map_err(|e| format!("Failed to decode attachment '{}': {e}", att.filename))?;

        let content_type: ContentType = att.mime_type.parse().unwrap_or(
            ContentType::parse("application/octet-stream").expect("valid MIME constant"),
        );

        let attachment = Attachment::new(att.filename.clone()).body(decoded, content_type);
        mixed = mixed.singlepart(attachment);
    }

    let email = Message::builder()
        .from(
            from.parse()
                .map_err(|e| format!("Invalid from address: {e}"))?,
        )
        .to(to.parse().map_err(|e| format!("Invalid to address: {e}"))?)
        .subject(&request.subject)
        .multipart(mixed)
        .map_err(|e| format!("Failed to build email: {e}"))?;

    let transport = build_transport(&request.config)?;

    match transport.send(email).await {
        Ok(_) => Ok(SendEmailResult {
            success: true,
            message: "Email sent successfully".to_string(),
        }),
        Err(e) => Ok(SendEmailResult {
            success: false,
            message: format!("SMTP error: {e}"),
        }),
    }
}

#[tauri::command]
pub async fn test_smtp_connection(config: SmtpConfig) -> Result<SendEmailResult, String> {
    let transport = build_transport(&config)?;

    match transport.test_connection().await {
        Ok(true) => Ok(SendEmailResult {
            success: true,
            message: "Connection successful".to_string(),
        }),
        Ok(false) => Ok(SendEmailResult {
            success: false,
            message: "Connection failed — server rejected the connection".to_string(),
        }),
        Err(e) => Ok(SendEmailResult {
            success: false,
            message: format!("Connection failed: {e}"),
        }),
    }
}
