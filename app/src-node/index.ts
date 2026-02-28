#!/usr/bin/env node

/**
 * Copilot App Node.js Sidecar
 *
 * 这个 sidecar 进程负责：
 * 1. 初始化 GitHub Copilot CLI SDK
 * 2. 通过 stdio 与 Tauri Rust 进程通信
 * 3. 管理 AI 会话和事件流
 */

import { createLogger } from './logger.js';
import { CopilotService } from './copilot-service.js';

const logger = createLogger('sidecar');

// 消息协议定义
interface IPCMessage {
  id: string;
  type: 'request' | 'response' | 'event';
  method?: string;
  params?: any;
  result?: any;
  error?: string;
}

class SidecarBridge {
  private copilotService: CopilotService;
  private pendingRequests: Map<string, (result: any) => void> = new Map();
  private messageQueue: Promise<void> = Promise.resolve();

  constructor() {
    this.copilotService = new CopilotService();
  }

  async start() {
    logger.info('Sidecar starting...');

    // 监听 stdin 接收来自 Rust 的消息
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (data: string) => {
      this.handleIncomingMessage(data);
    });

    // 处理进程退出
    process.on('SIGTERM', () => {
      logger.info('Received SIGTERM, shutting down...');
      this.shutdown();
    });

    process.on('SIGINT', () => {
      logger.info('Received SIGINT, shutting down...');
      this.shutdown();
    });

    logger.info('Sidecar ready, waiting for commands...');

    // 发送就绪信号
    this.sendEvent('sidecar.ready', { timestamp: Date.now() });
  }

  private handleIncomingMessage(data: string) {
    const lines = data.trim().split('\n');

    for (const line of lines) {
      if (!line) continue;

      try {
        const message: IPCMessage = JSON.parse(line);
        // cancel_message bypasses the queue so it can interrupt in-flight sends
        if (message.method === 'cancel_message') {
          this.processMessage(message).catch(err => {
            logger.error('Error processing cancel:', err);
          });
          continue;
        }
        // Serialize message processing to prevent race conditions
        // (e.g. cancel_message + send_message arriving back-to-back)
        this.messageQueue = this.messageQueue
          .then(() => this.processMessage(message))
          .catch(err => {
            logger.error('Error in message queue:', err);
          });
      } catch (error) {
        logger.error('Failed to parse message:', error);
      }
    }
  }

  private async processMessage(message: IPCMessage) {
    const { id, type, method, params } = message;

    if (type !== 'request') {
      logger.warn('Unexpected message type:', type);
      return;
    }

    try {
      let result: any;

      switch (method) {
        case 'ping':
          result = { pong: true, timestamp: Date.now() };
          break;

        case 'initialize':
          result = await this.copilotService.initialize(params.cwd, params.githubToken, params.agentDirs, params.skillDirs, params.mcpServers);
          break;

        case 'send_message':
          result = await this.copilotService.sendMessage(
            params.prompt,
            (event) => {
              this.sendEvent('copilot.event', event);
            },
            params.config,
            params.images,
          );
          break;

        case 'cancel_message':
          result = await this.copilotService.cancelMessage();
          break;

        case 'list_agents':
          result = await this.copilotService.listAgents();
          break;

        case 'get_status':
          result = this.copilotService.getStatus();
          break;

        case 'login':
          result = await this.copilotService.login((event) => {
            this.sendEvent('copilot.event', event);
          });
          break;

        case 'get_login_status':
          result = await this.copilotService.getLoginStatus();
          break;

        case 'list_skills':
          result = await this.copilotService.listSkills();
          break;

        case 'get_models':
          result = await this.copilotService.getModels();
          break;

        case 'logout':
          result = await this.copilotService.logout();
          break;

        case 'disconnect':
          result = await this.copilotService.disconnect();
          break;

        case 'fetch_registries':
          result = await this.copilotService.fetchAllRegistries(params.sources);
          break;

        case 'download_plugin':
          result = await this.copilotService.downloadPlugin(params.marketplace, params.pluginName, params.version);
          break;

        case 'remove_plugin':
          result = await this.copilotService.removePlugin(params.marketplace, params.pluginName, params.version);
          break;

        case 'save_settings':
          result = await this.copilotService.saveSettings(params.settings);
          break;

        case 'load_settings':
          result = await this.copilotService.loadSettings();
          break;

        case 'list_commands':
          result = await this.copilotService.listCommands();
          break;

        case 'list_files':
          result = await this.copilotService.listProjectFiles();
          break;

        case 'list_mcp_tools':
          result = await this.copilotService.listMcpTools();
          break;

        case 'undo_changes':
          result = await this.copilotService.undoFileChanges();
          break;

        default:
          throw new Error(`Unknown method: ${method}`);
      }

      this.sendResponse(id, result);
    } catch (error: any) {
      logger.error(`Error processing ${method}:`, error);
      this.sendError(id, error.message);
    }
  }

  private sendResponse(id: string, result: any) {
    const message: IPCMessage = {
      id,
      type: 'response',
      result,
    };
    this.sendToStdout(message);
  }

  private sendError(id: string, error: string) {
    const message: IPCMessage = {
      id,
      type: 'response',
      error,
    };
    this.sendToStdout(message);
  }

  private sendEvent(eventType: string, data: any) {
    const message: IPCMessage = {
      id: `event_${Date.now()}`,
      type: 'event',
      method: eventType,
      params: data,
    };
    this.sendToStdout(message);
  }

  private sendToStdout(message: IPCMessage) {
    const json = JSON.stringify(message);
    process.stdout.write(json + '\n');
  }

  private async shutdown() {
    logger.info('Shutting down sidecar...');
    await this.copilotService.cleanup();
    process.exit(0);
  }
}

// 启动 sidecar
const bridge = new SidecarBridge();
bridge.start().catch((error) => {
  logger.error('Failed to start sidecar:', error);
  process.exit(1);
});
