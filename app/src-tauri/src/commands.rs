use crate::copilot_bridge::CopilotBridge;
use serde_json::json;
use std::sync::Mutex;
use tauri::State;

/// 应用状态
pub struct AppState {
    pub bridge: Mutex<CopilotBridge>,
}

/// Ping 测试命令
#[tauri::command]
pub fn ping_sidecar(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] ping_sidecar called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("ping", None)?;

    Ok(request_id)
}

/// 初始化 Copilot SDK
#[tauri::command]
pub fn initialize_copilot(
    state: State<'_, AppState>,
    project_path: String,
    github_token: Option<String>,
    agent_dirs: Option<Vec<String>>,
    skill_dirs: Option<Vec<String>>,
    mcp_servers: Option<serde_json::Value>,
) -> Result<String, String> {
    println!("[Command] initialize_copilot called with path: {}", project_path);

    let bridge = state.bridge.lock().unwrap();
    let mut params = json!({ "cwd": project_path });
    if let Some(token) = github_token {
        params["githubToken"] = json!(token);
    }
    if let Some(dirs) = agent_dirs {
        params["agentDirs"] = json!(dirs);
    }
    if let Some(dirs) = skill_dirs {
        params["skillDirs"] = json!(dirs);
    }
    if let Some(servers) = mcp_servers {
        params["mcpServers"] = servers;
    }
    let request_id = bridge.send_request("initialize", Some(params))?;

    Ok(request_id)
}

/// 发送消息到 AI (带会话配置)
#[tauri::command]
pub fn send_message(
    state: State<'_, AppState>,
    prompt: String,
    config: Option<serde_json::Value>,
    images: Option<Vec<String>>,
) -> Result<String, String> {
    println!("[Command] send_message called with prompt length: {}", prompt.len());

    let bridge = state.bridge.lock().unwrap();
    let mut params = json!({ "prompt": prompt });
    if let Some(cfg) = config {
        params["config"] = cfg;
    }
    if let Some(imgs) = images {
        params["images"] = json!(imgs);
    }
    let request_id = bridge.send_request("send_message", Some(params))?;

    Ok(request_id)
}

/// 取消当前正在执行的消息
#[tauri::command]
pub fn cancel_message(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] cancel_message called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("cancel_message", None)?;

    Ok(request_id)
}

/// 打开系统文件（在编辑器中）
#[tauri::command]
pub fn open_file_in_editor(file_path: String) -> Result<(), String> {
    println!("[Command] open_file_in_editor: {}", file_path);

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-t")
            .arg(&file_path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&file_path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &file_path])
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    Ok(())
}

/// 列出所有可用的 agents
#[tauri::command]
pub fn list_agents(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] list_agents called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("list_agents", None)?;

    Ok(request_id)
}

/// 获取 Copilot 服务状态
#[tauri::command]
pub fn get_copilot_status(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] get_copilot_status called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("get_status", None)?;

    Ok(request_id)
}

/// 执行 Copilot CLI 登录
#[tauri::command]
pub fn copilot_login(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] copilot_login called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("login", None)?;

    Ok(request_id)
}

/// 获取登录状态
#[tauri::command]
pub fn get_login_status(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] get_login_status called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("get_login_status", None)?;

    Ok(request_id)
}

/// 列出 skills
#[tauri::command]
pub fn list_skills(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] list_skills called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("list_skills", None)?;

    Ok(request_id)
}

/// 登出 Copilot
#[tauri::command]
pub fn copilot_logout(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] copilot_logout called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("logout", None)?;

    Ok(request_id)
}

/// 断开 Copilot 连接
#[tauri::command]
pub fn copilot_disconnect(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] copilot_disconnect called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("disconnect", None)?;

    Ok(request_id)
}

/// 获取可用模型列表
#[tauri::command]
pub fn get_models(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] get_models called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("get_models", None)?;

    Ok(request_id)
}

/// 拉取 marketplace 注册表
#[tauri::command]
pub fn fetch_registries(
    state: State<'_, AppState>,
    sources: serde_json::Value,
) -> Result<String, String> {
    println!("[Command] fetch_registries called");

    let bridge = state.bridge.lock().unwrap();
    let params = json!({ "sources": sources });
    let request_id = bridge.send_request("fetch_registries", Some(params))?;

    Ok(request_id)
}

/// 下载插件到 cache
#[tauri::command]
pub fn download_plugin(
    state: State<'_, AppState>,
    marketplace: String,
    plugin_name: String,
    version: String,
) -> Result<String, String> {
    println!("[Command] download_plugin called: {}@{}", plugin_name, marketplace);

    let bridge = state.bridge.lock().unwrap();
    let params = json!({
        "marketplace": marketplace,
        "pluginName": plugin_name,
        "version": version,
    });
    let request_id = bridge.send_request("download_plugin", Some(params))?;

    Ok(request_id)
}

/// 移除已安装的插件
#[tauri::command]
pub fn remove_plugin(
    state: State<'_, AppState>,
    marketplace: String,
    plugin_name: String,
    version: String,
) -> Result<String, String> {
    println!("[Command] remove_plugin called: {}@{}", plugin_name, marketplace);

    let bridge = state.bridge.lock().unwrap();
    let params = json!({
        "marketplace": marketplace,
        "pluginName": plugin_name,
        "version": version,
    });
    let request_id = bridge.send_request("remove_plugin", Some(params))?;

    Ok(request_id)
}

/// 保存设置到 settings.json
#[tauri::command]
pub fn save_settings(
    state: State<'_, AppState>,
    settings: serde_json::Value,
) -> Result<String, String> {
    println!("[Command] save_settings called");

    let bridge = state.bridge.lock().unwrap();
    let params = json!({ "settings": settings });
    let request_id = bridge.send_request("save_settings", Some(params))?;

    Ok(request_id)
}

/// 从 settings.json 加载设置
#[tauri::command]
pub fn load_settings(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] load_settings called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("load_settings", None)?;

    Ok(request_id)
}

/// 列出 commands
#[tauri::command]
pub fn list_commands(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] list_commands called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("list_commands", None)?;

    Ok(request_id)
}

/// 列出项目文件
#[tauri::command]
pub fn list_files(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] list_files called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("list_files", None)?;

    Ok(request_id)
}

/// 撤销文件修改
#[tauri::command]
pub fn undo_changes(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] undo_changes called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("undo_changes", None)?;

    Ok(request_id)
}

/// 列出 MCP 服务器的所有可用 tools
#[tauri::command]
pub fn list_mcp_tools(state: State<'_, AppState>) -> Result<String, String> {
    println!("[Command] list_mcp_tools called");

    let bridge = state.bridge.lock().unwrap();
    let request_id = bridge.send_request("list_mcp_tools", None)?;

    Ok(request_id)
}
