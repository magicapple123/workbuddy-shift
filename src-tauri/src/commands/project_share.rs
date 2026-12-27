//! Settings for the opt-in local-project mirror (WorkBuddy AI only). Business
//! rules live in core; this is only an async IPC boundary.
use serde_json::Value;
use wb_shift_core::modules::{project_share, variant::WbVariant};

#[tauri::command]
pub async fn get_local_project_share() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| project_share::status().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_local_project_share_candidates() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        project_share::discover_projects(WbVariant::Ai)
            .map(|projects| serde_json::json!({ "projects": projects }))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "camelCase")]
pub async fn save_local_project_share(
    enabled: bool,
    projects: Vec<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = serde_json::json!({ "enabled": enabled, "projects": projects });
        project_share::configure(WbVariant::Ai, input).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
