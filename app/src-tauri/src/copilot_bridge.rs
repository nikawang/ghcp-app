use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use tauri::{AppHandle, Emitter};

/// IPC 消息类型
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageType {
    Request,
    Response,
    Event,
}

/// IPC 消息结构
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IPCMessage {
    pub id: String,
    #[serde(rename = "type")]
    pub msg_type: MessageType,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Copilot Bridge - 管理与 Node.js sidecar 的通信
pub struct CopilotBridge {
    child: Option<Child>,
    stdin: Option<Arc<Mutex<ChildStdin>>>,
    request_counter: Arc<Mutex<u64>>,
}

impl CopilotBridge {
    /// 创建新的 bridge 实例
    pub fn new() -> Self {
        Self {
            child: None,
            stdin: None,
            request_counter: Arc::new(Mutex::new(0)),
        }
    }

    /// 启动 Node.js sidecar 进程
    pub fn spawn_sidecar(&mut self, app_handle: AppHandle) -> Result<(), String> {
        println!("[CopilotBridge] Spawning Node.js sidecar...");

        // 构建 Node.js 可执行路径
        #[cfg(target_os = "windows")]
        let node_bin = "node.exe";
        #[cfg(not(target_os = "windows"))]
        let node_bin = "node";

        // 获取 sidecar 脚本路径
        // CARGO_MANIFEST_DIR 在编译时指向 src-tauri/，上一级就是 app/
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sidecar_dir = manifest_dir
            .parent()
            .unwrap()
            .join("src-node");

        // Prefer pre-compiled dist/index.js (fast startup) over tsx (slow JIT)
        let (sidecar_path, use_tsx) = {
            let compiled = sidecar_dir.join("dist").join("index.js");
            if compiled.exists() {
                (compiled, false)
            } else {
                let source = sidecar_dir.join("index.ts");
                (source, true)
            }
        };

        if !sidecar_path.exists() {
            return Err(format!("Sidecar script not found: {:?}", sidecar_path));
        }

        println!("[CopilotBridge] Sidecar path: {:?} (tsx: {})", sidecar_path, use_tsx);

        // 启动子进程
        let mut cmd = Command::new(node_bin);
        if use_tsx {
            cmd.arg("--import").arg("tsx");
        }
        let mut child = cmd
            .arg(&sidecar_path)
            .current_dir(&sidecar_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to spawn sidecar: {}", e))?;

        println!("[CopilotBridge] Sidecar process spawned (PID: {})", child.id());

        // 获取 stdin 和 stdout
        let stdin = child
            .stdin
            .take()
            .ok_or("Failed to capture sidecar stdin")?;
        let stdout = child
            .stdout
            .take()
            .ok_or("Failed to capture sidecar stdout")?;
        let stderr = child
            .stderr
            .take()
            .ok_or("Failed to capture sidecar stderr")?;

        // 创建 Arc<Mutex> 包装的 stdin
        let stdin_arc = Arc::new(Mutex::new(stdin));
        self.stdin = Some(stdin_arc.clone());

        // 启动 stdout 监听线程
        let app_handle_clone = app_handle.clone();
        thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines() {
                match line {
                    Ok(line) => {
                        if line.trim().is_empty() {
                            continue;
                        }
                        println!("[Sidecar stdout] {}", line);

                        // 解析 JSON 消息
                        match serde_json::from_str::<IPCMessage>(&line) {
                            Ok(message) => {
                                // 发送到前端
                                if let Err(e) =
                                    app_handle_clone.emit("sidecar-message", message.clone())
                                {
                                    eprintln!("[CopilotBridge] Failed to emit event: {}", e);
                                }
                            }
                            Err(e) => {
                                eprintln!("[CopilotBridge] Failed to parse message: {}", e);
                            }
                        }
                    }
                    Err(e) => {
                        eprintln!("[Sidecar stdout] Error reading line: {}", e);
                        break;
                    }
                }
            }
            println!("[CopilotBridge] Stdout thread exited");
        });

        // 启动 stderr 监听线程
        thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines() {
                match line {
                    Ok(line) => {
                        eprintln!("[Sidecar stderr] {}", line);
                    }
                    Err(e) => {
                        eprintln!("[Sidecar stderr] Error reading line: {}", e);
                        break;
                    }
                }
            }
            println!("[CopilotBridge] Stderr thread exited");
        });

        self.child = Some(child);
        println!("[CopilotBridge] Sidecar initialized successfully");

        Ok(())
    }

    /// 发送请求到 sidecar
    pub fn send_request(
        &self,
        method: &str,
        params: Option<serde_json::Value>,
    ) -> Result<String, String> {
        let stdin = self.stdin.as_ref().ok_or("Sidecar not initialized")?;

        // 生成唯一的请求 ID
        let mut counter = self.request_counter.lock().unwrap();
        *counter += 1;
        let request_id = format!("req_{}", *counter);
        drop(counter);

        // 构建请求消息
        let message = IPCMessage {
            id: request_id.clone(),
            msg_type: MessageType::Request,
            method: Some(method.to_string()),
            params,
            result: None,
            error: None,
        };

        // 序列化为 JSON
        let json = serde_json::to_string(&message)
            .map_err(|e| format!("Failed to serialize message: {}", e))?;

        // 发送到 stdin
        let mut stdin_guard = stdin.lock().unwrap();
        writeln!(stdin_guard, "{}", json)
            .map_err(|e| format!("Failed to write to sidecar stdin: {}", e))?;
        stdin_guard
            .flush()
            .map_err(|e| format!("Failed to flush stdin: {}", e))?;

        println!("[CopilotBridge] Sent request: {} - {}", request_id, method);

        Ok(request_id)
    }

    /// 停止 sidecar 进程
    pub fn stop(&mut self) -> Result<(), String> {
        println!("[CopilotBridge] Stopping sidecar...");

        if let Some(mut child) = self.child.take() {
            child
                .kill()
                .map_err(|e| format!("Failed to kill sidecar: {}", e))?;
            child
                .wait()
                .map_err(|e| format!("Failed to wait for sidecar: {}", e))?;
            println!("[CopilotBridge] Sidecar stopped");
        }

        Ok(())
    }
}

impl Drop for CopilotBridge {
    fn drop(&mut self) {
        if let Err(e) = self.stop() {
            eprintln!("[CopilotBridge] Error during cleanup: {}", e);
        }
    }
}
