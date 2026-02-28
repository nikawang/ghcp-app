import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { IPCMessage, SessionConfig, MarketplaceSource } from '../types';

/**
 * Tauri API 封装 - 与 Rust 后端通信
 */

export async function pingSidecar(): Promise<string> {
  return await invoke<string>('ping_sidecar');
}

export async function initializeCopilot(
  projectPath: string,
  githubToken?: string,
  agentDirs?: string[],
  skillDirs?: string[],
  mcpServers?: Record<string, any>,
): Promise<string> {
  return await invoke<string>('initialize_copilot', {
    projectPath,
    githubToken: githubToken || null,
    agentDirs: agentDirs || null,
    skillDirs: skillDirs || null,
    mcpServers: mcpServers || null,
  });
}

export async function sendMessage(prompt: string, config?: SessionConfig, images?: string[]): Promise<string> {
  return await invoke<string>('send_message', {
    prompt,
    config: config || null,
    images: images && images.length > 0 ? images : null,
  });
}

export async function cancelMessage(): Promise<string> {
  return await invoke<string>('cancel_message');
}

export async function listAgents(): Promise<string> {
  return await invoke<string>('list_agents');
}

export async function getCopilotStatus(): Promise<string> {
  return await invoke<string>('get_copilot_status');
}

export async function copilotLogin(): Promise<string> {
  return await invoke<string>('copilot_login');
}

export async function copilotLogout(): Promise<string> {
  return await invoke<string>('copilot_logout');
}

export async function copilotDisconnect(): Promise<string> {
  return await invoke<string>('copilot_disconnect');
}

export async function getLoginStatus(): Promise<string> {
  return await invoke<string>('get_login_status');
}

export async function listSkills(): Promise<string> {
  return await invoke<string>('list_skills');
}

export async function getModels(): Promise<string> {
  return await invoke<string>('get_models');
}

export async function openFileInEditor(filePath: string): Promise<void> {
  return await invoke<void>('open_file_in_editor', { filePath });
}

export async function fetchRegistries(sources: MarketplaceSource[]): Promise<string> {
  return await invoke<string>('fetch_registries', { sources });
}

export async function downloadPlugin(marketplace: string, pluginName: string, version: string): Promise<string> {
  return await invoke<string>('download_plugin', { marketplace, pluginName, version });
}

export async function removePlugin(marketplace: string, pluginName: string, version: string): Promise<string> {
  return await invoke<string>('remove_plugin', { marketplace, pluginName, version });
}

export async function saveSettings(settings: Record<string, any>): Promise<string> {
  return await invoke<string>('save_settings', { settings });
}

export async function loadSettings(): Promise<string> {
  return await invoke<string>('load_settings');
}

export async function listCommands(): Promise<string> {
  return await invoke<string>('list_commands');
}

export async function listFiles(): Promise<string> {
  return await invoke<string>('list_files');
}

export async function undoChanges(): Promise<string> {
  return await invoke<string>('undo_changes');
}

export async function listMcpTools(): Promise<string> {
  return await invoke<string>('list_mcp_tools');
}

export async function listenSidecarMessages(
  callback: (message: IPCMessage) => void
): Promise<() => void> {
  const unlisten = await listen<IPCMessage>('sidecar-message', (event) => {
    callback(event.payload);
  });
  return unlisten;
}
