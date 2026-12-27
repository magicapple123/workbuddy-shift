//! HTTP boundary for the same local-project settings surface as the desktop.
use crate::api::*;
use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use axum::response::Response;
use axum::Json;
use serde_json::json;
use wb_shift_core::modules::{project_share, variant::WbVariant};

pub(crate) async fn api_local_project_share() -> Response {
    match tokio::task::spawn_blocking(project_share::status).await {
        Ok(Ok(value)) => json_ok(value),
        Ok(Err(e)) => json_err(e, StatusCode::BAD_REQUEST),
        Err(e) => json_err(e.to_string(), StatusCode::INTERNAL_SERVER_ERROR),
    }
}

pub(crate) async fn api_local_project_share_candidates() -> Response {
    match tokio::task::spawn_blocking(|| project_share::discover_projects(WbVariant::Ai)).await {
        Ok(Ok(projects)) => json_ok(json!({ "projects": projects })),
        Ok(Err(e)) => json_err(e, StatusCode::BAD_REQUEST),
        Err(e) => json_err(e.to_string(), StatusCode::INTERNAL_SERVER_ERROR),
    }
}

pub(crate) async fn api_save_local_project_share(
    payload: Result<Json<LocalProjectShareSaveRequest>, JsonRejection>,
) -> Response {
    let request = match parse_body(payload) {
        Ok(request) => request,
        Err(rejection) => return invalid_body(rejection),
    };
    let input = json!({"enabled": request.enabled, "projects": request.projects});
    match tokio::task::spawn_blocking(move || project_share::configure(WbVariant::Ai, input)).await
    {
        Ok(Ok(value)) => json_ok(value),
        Ok(Err(e)) => json_err(e, StatusCode::BAD_REQUEST),
        Err(e) => json_err(e.to_string(), StatusCode::INTERNAL_SERVER_ERROR),
    }
}
