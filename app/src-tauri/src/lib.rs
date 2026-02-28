mod copilot_bridge;
mod commands;

use commands::AppState;
use copilot_bridge::CopilotBridge;
use std::sync::Mutex;
use tauri::Manager;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            println!("[App] Setting up Copilot Bridge...");

            // 创建 bridge 实例
            let mut bridge = CopilotBridge::new();

            // 启动 sidecar（非致命：失败时应用仍可启动）
            let app_handle = app.handle().clone();
            if let Err(e) = bridge.spawn_sidecar(app_handle) {
                eprintln!("[App] Warning: Failed to spawn sidecar: {}", e);
                eprintln!("[App] App will start without Copilot backend.");
            }

            // 设置应用状态
            app.manage(AppState {
                bridge: Mutex::new(bridge),
            });

            println!("[App] Copilot Bridge initialized");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            commands::ping_sidecar,
            commands::initialize_copilot,
            commands::send_message,
            commands::cancel_message,
            commands::list_agents,
            commands::get_copilot_status,
            commands::copilot_login,
            commands::copilot_logout,
            commands::copilot_disconnect,
            commands::get_login_status,
            commands::list_skills,
            commands::open_file_in_editor,
            commands::get_models,
            commands::fetch_registries,
            commands::download_plugin,
            commands::remove_plugin,
            commands::save_settings,
            commands::load_settings,
            commands::list_commands,
            commands::list_files,
            commands::undo_changes,
            commands::list_mcp_tools,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
