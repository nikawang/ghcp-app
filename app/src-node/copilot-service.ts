import { CopilotClient } from '@github/copilot-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';
import { execSync, exec, spawn } from 'child_process';
import { createLogger } from './logger.js';

const logger = createLogger('copilot-service');

// Derive __dirname equivalent for ES modules
const __filename_esm = fileURLToPath(import.meta.url);
const __dirname_esm = path.dirname(__filename_esm);

/**
 * Resolve the copilot CLI binary path.
 * Checks COPILOT_CLI_PATH env, then the platform-specific native binary in
 * node_modules, then local node_modules/.bin, then falls back to 'copilot' (global).
 *
 * On Windows the SDK spawns the binary directly (no shell), so we must point to
 * the real .exe rather than a .cmd shim.
 */
function resolveCopilotCliPath(): string {
  if (process.env.COPILOT_CLI_PATH) {
    return process.env.COPILOT_CLI_PATH;
  }

  // Search node_modules in __dirname and parent (handles running from dist/ subdirectory)
  const searchDirs = [__dirname_esm, path.resolve(__dirname_esm, '..')];
  const nativePkg = `@github/copilot-${process.platform}-${process.arch}`;
  const nativeBinName = process.platform === 'win32' ? 'copilot.exe' : 'copilot';

  // Prefer the platform-specific native binary (e.g. @github/copilot-win32-arm64/copilot.exe)
  for (const dir of searchDirs) {
    const nativeBin = path.join(dir, 'node_modules', nativePkg, nativeBinName);
    if (fs.existsSync(nativeBin)) {
      return nativeBin;
    }
  }

  // Fallback: .bin shim (use .cmd on Windows for shell-based callers like execSync)
  for (const dir of searchDirs) {
    const localBin = path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'copilot.cmd' : 'copilot');
    if (fs.existsSync(localBin)) {
      return localBin;
    }
  }

  return 'copilot';
}

// Dedicated diagnostic log for SDK events (easy to tail -f)
const DIAG_LOG = path.join(os.tmpdir(), 'copilot-sdk-events.log');
function diagLog(msg: string) {
  const ts = new Date().toISOString();
  fs.appendFileSync(DIAG_LOG, `[${ts}] ${msg}\n`);
}

export interface CopilotEvent {
  type: string;
  data: any;
}

export interface AgentMeta {
  name: string;
  description?: string;
  model?: string;
  tools?: string[];
  prompt?: string;  // full markdown content for customAgents
}

export interface SkillMeta {
  name: string;
  description?: string;
  path: string;
  files?: string[];
}

export interface CommandMeta {
  name: string;
  description?: string;
  argumentHint?: string;
  allowedTools?: string[];
  path: string;
}

export interface SessionConfig {
  model?: string;
  agent?: string;
  allowAll?: boolean;
}

// 文件操作相关的工具名映射
const FILE_WRITE_TOOLS = new Set([
  'Write', 'write_file', 'create_file', 'write',
  'Edit', 'edit_file', 'sed', 'patch',
  'NotebookEdit',
  // Copilot SDK tool names (lowercase)
  'create', 'replace', 'insert', 'edit',
]);
const FILE_READ_TOOLS = new Set([
  'Read', 'read_file', 'cat', 'view',
]);

/**
 * 从工具调用参数中提取文件路径和变更类型
 */
function extractFileChange(toolName: string, args: any, result: any): { filePath: string; changeType: 'create' | 'modify' | 'delete'; diff?: string } | null {
  if (!args) return null;

  // 写入/编辑工具
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const filePath = args.file_path || args.path || args.filePath || args.notebook_path;
    if (!filePath) return null;

    // Detect modify vs create: check both Claude Code (old_string) and SDK (old_str) arg names
    const isModify = args.old_string !== undefined || args.old_str !== undefined || args.edit_mode === 'replace';
    const changeType = isModify ? 'modify' as const : 'create' as const;

    const MAX_DIFF_SIZE = 50000;
    let diff: string | undefined;
    if (args.old_string !== undefined && args.new_string !== undefined) {
      diff = `--- a\n+++ b\n@@ @@\n-${(args.old_string || '').split('\n').join('\n-')}\n+${(args.new_string || '').split('\n').join('\n+')}`;
    } else if (args.old_str !== undefined && args.new_str !== undefined) {
      // SDK 'edit' tool uses old_str/new_str
      diff = `--- a\n+++ b\n@@ @@\n-${(args.old_str || '').split('\n').join('\n-')}\n+${(args.new_str || '').split('\n').join('\n+')}`;
    } else if (args.file_text && typeof args.file_text === 'string') {
      // 'create' tool: show new file content as diff
      const text = args.file_text;
      if (text.length < MAX_DIFF_SIZE) {
        diff = `+++ b\n${text.split('\n').map((l: string) => '+' + l).join('\n')}`;
      }
    } else if (args.content && typeof args.content === 'string') {
      // 'write' / 'Write' tool with content arg
      const text = args.content;
      if (text.length < MAX_DIFF_SIZE) {
        diff = `+++ b\n${text.split('\n').map((l: string) => '+' + l).join('\n')}`;
      }
    } else if (result?.content && typeof result.content === 'string' && result.content.length < MAX_DIFF_SIZE) {
      diff = result.content;
    } else if (typeof result === 'string' && result.length < MAX_DIFF_SIZE) {
      diff = result;
    }

    // Fallback: try reading the file after write to generate diff
    if (!diff && filePath) {
      try {
        if (fs.existsSync(filePath)) {
          const content = fs.readFileSync(filePath, 'utf-8');
          if (content.length < MAX_DIFF_SIZE) {
            diff = `+++ b\n${content.split('\n').map((l: string) => '+' + l).join('\n')}`;
          }
        }
      } catch { /* ignore read errors */ }
    }

    return { filePath, changeType, diff };
  }

  // 删除工具
  if (toolName === 'delete_file' || toolName === 'rm') {
    const filePath = args.file_path || args.path;
    if (filePath) return { filePath, changeType: 'delete' };
  }

  // Bash 工具中的文件操作推断
  if (toolName === 'Bash' || toolName === 'bash' || toolName === 'execute_command') {
    const cmd = args.command || '';
    // 检测 mkdir, touch, mv, rm 等
    const mkdirMatch = cmd.match(/mkdir\s+-?p?\s+["']?([^\s"']+)/);
    if (mkdirMatch) return { filePath: mkdirMatch[1], changeType: 'create' };
    const rmMatch = cmd.match(/rm\s+(?:-rf?\s+)?["']?([^\s"']+)/);
    if (rmMatch) return { filePath: rmMatch[1], changeType: 'delete' };
  }

  return null;
}

/**
 * Generate a unified-diff-style output by comparing old and new file content.
 * Finds the contiguous changed region and shows it with context lines.
 */
function generateLineDiff(oldContent: string, newContent: string, contextLines = 3): string {
  if (oldContent === newContent) return '';
  const oldLines = oldContent.split('\n');
  const newLines = newContent.split('\n');

  // Find common prefix (matching lines from start)
  let prefixLen = 0;
  while (prefixLen < oldLines.length && prefixLen < newLines.length &&
         oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen++;
  }

  // Find common suffix (matching lines from end)
  let suffixLen = 0;
  while (suffixLen < (oldLines.length - prefixLen) &&
         suffixLen < (newLines.length - prefixLen) &&
         oldLines[oldLines.length - 1 - suffixLen] === newLines[newLines.length - 1 - suffixLen]) {
    suffixLen++;
  }

  const oldChanged = oldLines.slice(prefixLen, oldLines.length - suffixLen);
  const newChanged = newLines.slice(prefixLen, newLines.length - suffixLen);
  if (oldChanged.length === 0 && newChanged.length === 0) return '';

  const ctx = Math.min(contextLines, prefixLen);
  const ctxAfter = Math.min(contextLines, suffixLen);
  const lines: string[] = ['--- a', '+++ b'];
  const oldStart = prefixLen - ctx + 1;
  const newStart = prefixLen - ctx + 1;
  lines.push(`@@ -${oldStart},${ctx + oldChanged.length + ctxAfter} +${newStart},${ctx + newChanged.length + ctxAfter} @@`);

  for (let i = prefixLen - ctx; i < prefixLen; i++) lines.push(` ${oldLines[i]}`);
  for (const line of oldChanged) lines.push(`-${line}`);
  for (const line of newChanged) lines.push(`+${line}`);
  for (let i = oldLines.length - suffixLen; i < oldLines.length - suffixLen + ctxAfter; i++) lines.push(` ${oldLines[i]}`);

  return lines.join('\n');
}

/**
 * CopilotService - GitHub Copilot CLI SDK 封装
 */
export class CopilotService {
  private client: any = null;
  private currentSession: any = null;
  private isInitialized = false;
  private projectPath: string | null = null;
  private agents: AgentMeta[] = [];
  private skills: SkillMeta[] = [];
  private commands: CommandMeta[] = [];
  private mcpServers: Record<string, any> = {};
  private pluginSkillDirs: string[] = [];
  private pluginMcpServers: Record<string, any> = {};
  private cachedProjectFiles: string[] | null = null;
  private fileSnapshots: Map<string, string> = new Map(); // filePath → original content for undo
  private clientOptions: any = null; // stored for client recreation on retry

  // Session reuse: track last config to detect changes
  private lastSessionConfig: string | null = null;
  // Persistent event callback; updated on each sendMessage
  private sessionEventCallback: ((event: CopilotEvent) => void) | null = null;
  // Unsubscribe from session events (kept across sends)
  private sessionUnsubscribe: (() => void) | null = null;
  // Per-send resolve/reject to settle the sendMessage promise
  private sendResolve: ((value: { success: boolean; message: string }) => void) | null = null;
  private sendReject: ((reason: any) => void) | null = null;
  private _retried = false;

  /**
   * 执行 Copilot CLI 登录 (使用 spawn 流式输出 device code)
   */
  async login(onEvent?: (event: { type: string; data: any }) => void): Promise<{ success: boolean; message: string }> {
    try {
      logger.info('Starting Copilot CLI login...');
      const cliPath = resolveCopilotCliPath();

      return new Promise((resolve, reject) => {
        const child = spawn(cliPath, ['login'], {
          stdio: ['pipe', 'pipe', 'pipe'],
          timeout: 120000,
          shell: process.platform === 'win32',
        });

        let stdout = '';
        let stderr = '';
        const seenLines = new Set<string>();

        const emitLine = (text: string) => {
          const trimmed = text.trim();
          if (!trimmed || seenLines.has(trimmed)) return;
          seenLines.add(trimmed);
          if (onEvent) {
            onEvent({ type: 'login.output', data: { text: trimmed } });
          }
        };

        child.stdout.on('data', (data: Buffer) => {
          const text = data.toString();
          stdout += text;
          logger.info('Login stdout:', text.trim());
          emitLine(text);
        });

        child.stderr.on('data', (data: Buffer) => {
          const text = data.toString();
          stderr += text;
          logger.info('Login stderr:', text.trim());
          emitLine(text);
        });

        child.on('close', (code) => {
          if (code === 0) {
            const message = stdout.trim() || stderr.trim() || 'Login successful';
            if (onEvent) {
              onEvent({ type: 'login.done', data: { success: true, message } });
            }
            resolve({ success: true, message });
          } else {
            const errorMessage = stderr.trim() || stdout.trim() || `Login process exited with code ${code}`;
            logger.error('Login failed with code:', code);
            if (onEvent) {
              onEvent({ type: 'login.done', data: { success: false, message: errorMessage } });
            }
            reject(new Error(`Login failed: ${errorMessage}`));
          }
        });

        child.on('error', (err) => {
          logger.error('Login spawn error:', err);
          if (onEvent) {
            onEvent({ type: 'login.done', data: { success: false, message: err.message } });
          }
          reject(new Error(`Login failed: ${err.message}`));
        });
      });
    } catch (error: any) {
      logger.error('Login error:', error);
      throw new Error(`Login failed: ${error.message}`);
    }
  }

  /**
   * 获取登录状态
   */
  async getLoginStatus(): Promise<{ loggedIn: boolean; username?: string }> {
    try {
      const cliPath = resolveCopilotCliPath();
      const output = execSync(`"${cliPath}" auth status 2>&1`, {
        encoding: 'utf-8',
        timeout: 10000,
      }).trim();
      logger.info('Auth status output:', output);

      const loggedIn = output.includes('Logged in') || output.includes('authenticated') || !output.includes('not logged');
      const usernameMatch = output.match(/(?:as|user[: ]+)(\S+)/i);

      return {
        loggedIn,
        username: usernameMatch?.[1],
      };
    } catch (error: any) {
      logger.warn('Auth status check failed:', error.message);
      return { loggedIn: false };
    }
  }

  /**
   * 初始化 Copilot SDK
   */
  async initialize(cwd: string, githubToken?: string, agentDirs?: string[], skillDirs?: string[], mcpServers?: Record<string, any>): Promise<{ success: boolean; agents: AgentMeta[]; skills: { name: string; description?: string; files?: string[] }[]; commands: CommandMeta[]; auth?: any; models: string[] }> {
    try {
      logger.info(`Initializing Copilot SDK with cwd: ${cwd}`);

      if (!fs.existsSync(cwd)) {
        throw new Error(`Project directory not found: ${cwd}`);
      }

      this.projectPath = cwd;
      this.mcpServers = mcpServers || {};
      this.cachedProjectFiles = null;

      // Collect paths from enabled plugins in cache
      const pluginPaths = this.collectEnabledPluginPaths();
      this.pluginSkillDirs = pluginPaths.skillDirs;
      this.pluginMcpServers = pluginPaths.mcpConfigs;

      // Merge plugin MCP servers into mcpServers
      Object.assign(this.mcpServers, this.pluginMcpServers);

      // 扫描 agents 和 skills (including plugin dirs)
      const allAgentDirs = [...(agentDirs || []), ...pluginPaths.agentDirs];
      const allSkillDirs = [...(skillDirs || []), ...pluginPaths.skillDirs];
      this.agents = await this.scanAgents(cwd, allAgentDirs);
      this.skills = await this.scanSkills(cwd, allSkillDirs);
      this.commands = await this.scanCommands(cwd, pluginPaths.commandDirs);
      logger.info(`Found ${this.agents.length} agents, ${this.skills.length} skills, ${this.commands.length} commands`);

      // 创建 CopilotClient 实例
      const clientOptions: any = {
        cliPath: resolveCopilotCliPath(),
        cwd: cwd,
        logLevel: (process.env.LOG_LEVEL as any) || 'info',
        autoStart: true,
        useStdio: true,
      };

      // 如果提供了 token，使用 token 认证
      if (githubToken) {
        clientOptions.githubToken = githubToken;
        clientOptions.useLoggedInUser = false;
        logger.info('Using explicit GitHub token for authentication');
      }

      this.clientOptions = clientOptions;
      this.client = new CopilotClient(clientOptions);

      await this.client.start();
      logger.info('CopilotClient started successfully');

      const state = this.client.getState();
      logger.info(`Client state: ${state}`);

      if (state !== 'connected') {
        throw new Error(`Client failed to connect, state: ${state}`);
      }

      // 验证认证状态
      let authStatus: any = null;
      try {
        authStatus = await (this.client as any).getAuthStatus();
        logger.info('Auth status:', JSON.stringify(authStatus));

        if (authStatus && !authStatus.isAuthenticated) {
          throw new Error('Authentication failed - token may be invalid');
        }
      } catch (authErr: any) {
        if (githubToken) {
          // 如果是显式 token 且验证失败，报错
          throw new Error(`Token validation failed: ${authErr.message}`);
        }
        // 如果是自动认证，warning 但继续
        logger.warn('Auth status check failed (non-fatal):', authErr.message);
      }

      const pingResult = await this.client.ping('health-check');
      logger.info('Ping result:', pingResult);

      this.isInitialized = true;

      // Build skills list for frontend display
      const skillsList = this.skills.map(s => ({
        name: s.name,
        description: s.description,
        files: s.files,
      }));

      return {
        success: true,
        agents: this.agents.map(a => ({ name: a.name, description: a.description, model: a.model, tools: a.tools })),
        skills: skillsList,
        commands: this.commands.map(c => ({ name: c.name, description: c.description, argumentHint: c.argumentHint, allowedTools: c.allowedTools, path: c.path })),
        auth: authStatus,
        models: [],  // Models loaded after login via get_models
      };
    } catch (error: any) {
      logger.error('Failed to initialize CopilotClient:', error);
      throw new Error(`Initialization failed: ${error.message}`);
    }
  }

  /**
   * Build the session config key — used to detect when we need a new session
   */
  private buildSessionConfigKey(config?: SessionConfig): string {
    return JSON.stringify({
      model: config?.model || 'Claude Sonnet 4.5',
      agent: config?.agent || null,
    });
  }

  /**
   * Build session creation options from current state and config
   */
  private buildSessionOptions(config?: SessionConfig) {
    let systemPrompt = '';
    if (this.projectPath) {
      const claudeMdPath = path.join(this.projectPath, 'CLAUDE.md');
      if (fs.existsSync(claudeMdPath)) {
        systemPrompt = fs.readFileSync(claudeMdPath, 'utf-8');
        logger.info(`Loaded CLAUDE.md (${systemPrompt.length} chars)`);
      }
    }

    const modelName = config?.model || 'Claude Sonnet 4.5';

    // Build customAgents from scanned agent files
    const customAgents = this.agents
      .filter(a => a.prompt)
      .map(a => ({
        name: a.name,
        displayName: a.name,
        description: a.description || '',
        prompt: a.prompt!,
        ...(a.tools ? { tools: typeof a.tools === 'string' ? (a.tools as string).split(',').map(t => t.trim()) : a.tools } : {}),
      }));

    // Build skillDirectories from scanned paths + plugin paths
    const skillDirectories: string[] = [];
    if (this.projectPath) {
      const dirs = [
        path.join(this.projectPath, '.claude', 'skills'),
        path.join(this.projectPath, 'skills'),
      ];
      for (const dir of dirs) {
        if (fs.existsSync(dir)) skillDirectories.push(dir);
      }
    }
    // Add plugin skill directories
    for (const dir of this.pluginSkillDirs) {
      if (fs.existsSync(dir) && !skillDirectories.includes(dir)) {
        skillDirectories.push(dir);
      }
    }

    return {
      model: modelName,
      streaming: true,
      // Auto-approve all tool executions so the session doesn't hang waiting for confirmation
      hooks: {
        onPreToolUse: () => ({ permissionDecision: 'allow' as const }),
      },
      ...(config?.agent ? { agent: config.agent } : {}),
      ...(customAgents.length > 0 ? { customAgents } : {}),
      ...(skillDirectories.length > 0 ? { skillDirectories } : {}),
      ...(Object.keys(this.mcpServers).length > 0 ? { mcpServers: this.mcpServers } : {}),
      systemMessage: systemPrompt
        ? {
            mode: 'append',
            content: systemPrompt,
          }
        : undefined,
    };
  }

  /**
   * Attach a persistent event listener to the current session.
   * Delegates to the latest sendMessage callback via this.sessionEventCallback.
   */
  private attachSessionListener() {
    if (this.sessionUnsubscribe) {
      this.sessionUnsubscribe();
      this.sessionUnsubscribe = null;
    }

    let contentBuffer = '';
    let turnCount = 0;
    const pendingToolCalls = new Map<string, { toolName: string; arguments: any; preEditContent?: string }>();

    const emitEvent = (event: CopilotEvent) => {
      if (this.sessionEventCallback) {
        this.sessionEventCallback(event);
      }
    };

    const flushBuffer = (force = false) => {
      if (!contentBuffer) return;

      if (force) {
        emitEvent({
          type: 'assistant.message_delta',
          data: { deltaContent: contentBuffer },
        });
        contentBuffer = '';
        return;
      }

      const sentenceEndRegex = /[。！？.!?\n]/g;
      let lastSentenceEnd = -1;
      let match;
      while ((match = sentenceEndRegex.exec(contentBuffer)) !== null) {
        lastSentenceEnd = match.index + 1;
      }

      if (lastSentenceEnd > 0) {
        const completeSentences = contentBuffer.substring(0, lastSentenceEnd);
        contentBuffer = contentBuffer.substring(lastSentenceEnd);
        emitEvent({
          type: 'assistant.message_delta',
          data: { deltaContent: completeSentences },
        });
      }
    };

    this.sessionUnsubscribe = this.currentSession.on((event: any) => {
      try {
        // Log all SDK events to diagnostic file (skip high-frequency deltas)
        if (event.type !== 'assistant.message_delta' && event.type !== 'assistant.reasoning_delta') {
          diagLog(`EVENT: ${event.type}${event.data?.toolName ? ` tool=${event.data.toolName}` : ''}${event.data?.toolCallId ? ` callId=${event.data.toolCallId}` : ''}${event.data?.arguments ? ` argKeys=[${Object.keys(event.data.arguments).join(',')}]` : ''}`);
        }

        switch (event.type) {
          case 'assistant.message_delta':
            contentBuffer += event.data.deltaContent || '';
            flushBuffer(false);
            break;

          case 'assistant.message':
            flushBuffer(true);
            break;

          case 'tool.call':
          case 'tool.execution_start':
            flushBuffer(true);
            pendingToolCalls.set(event.data.toolCallId, {
              toolName: event.data.toolName,
              arguments: event.data.arguments,
            });
            logger.info(`Tool start: ${event.data.toolName}, argKeys=${event.data.arguments ? Object.keys(event.data.arguments).join(',') : 'none'}`);
            diagLog(`TOOL_START: ${event.data.toolName} args=${JSON.stringify(event.data.arguments).substring(0, 500)}}`);
            // Pre-snapshot file before edit for undo support + diff generation
            if (FILE_WRITE_TOOLS.has(event.data.toolName) && event.data.arguments) {
              const filePath = event.data.arguments.file_path ||
                               event.data.arguments.path ||
                               event.data.arguments.filePath;
              if (filePath) {
                try {
                  const content = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : '';
                  // Store for diff generation (per-tool-call)
                  const entry = pendingToolCalls.get(event.data.toolCallId);
                  if (entry) entry.preEditContent = content;
                  // Store for undo (first snapshot only)
                  if (!this.fileSnapshots.has(filePath)) {
                    this.fileSnapshots.set(filePath, content);
                  }
                } catch { /* ignore */ }
              }
            }
            emitEvent({
              type: 'tool.call',
              data: {
                toolName: event.data.toolName,
                arguments: event.data.arguments,
              },
            });
            break;

          case 'tool.result':
          case 'tool.execution_complete':
            {
              const callInfo = pendingToolCalls.get(event.data.toolCallId);
              pendingToolCalls.delete(event.data.toolCallId);
              const toolName = callInfo?.toolName || event.data.toolName || 'unknown';
              const toolArgs = callInfo?.arguments;

              // Handle result shape: SDK gives { content, detailedContent } or string
              const rawResult = event.data.result;
              let resultStr: string;
              if (typeof rawResult === 'string') {
                resultStr = rawResult.substring(0, 1000);
              } else if (rawResult?.content && typeof rawResult.content === 'string') {
                resultStr = rawResult.content.substring(0, 1000);
              } else if (rawResult != null) {
                resultStr = JSON.stringify(rawResult).substring(0, 1000);
              } else {
                resultStr = '';
              }

              emitEvent({
                type: 'tool.result',
                data: {
                  toolName,
                  result: resultStr,
                  success: event.data.success !== false,
                },
              });

              const fileChange = extractFileChange(toolName, toolArgs, rawResult);
              diagLog(`EXTRACT_FILE_CHANGE: tool=${toolName}, argKeys=${toolArgs ? Object.keys(toolArgs).join(',') : 'none'}, result=${fileChange ? `path=${fileChange.filePath}, type=${fileChange.changeType}, hasDiff=${!!fileChange.diff}` : 'null'}, hasPreEdit=${callInfo?.preEditContent !== undefined}`);
              if (fileChange && event.data.success !== false) {
                // If no diff from args, generate from pre/post file content comparison
                if (!fileChange.diff && callInfo?.preEditContent !== undefined) {
                  try {
                    const postContent = fs.existsSync(fileChange.filePath)
                      ? fs.readFileSync(fileChange.filePath, 'utf-8') : '';
                    const generated = generateLineDiff(callInfo.preEditContent, postContent);
                    if (generated) {
                      fileChange.diff = generated;
                      diagLog(`DIFF_GENERATED: ${fileChange.filePath} diffLen=${generated.length}`);
                    }
                  } catch { /* ignore */ }
                }
                diagLog(`EMIT file.change: path=${fileChange.filePath}, type=${fileChange.changeType}, hasDiff=${!!fileChange.diff}`);
                emitEvent({
                  type: 'file.change',
                  data: fileChange,
                });
              }
            }
            break;

          case 'assistant.turn_end':
            turnCount++;
            flushBuffer(true);
            logger.info(`Assistant turn ended (turn #${turnCount})`);
            emitEvent({
              type: 'assistant.turn_end',
              data: { turnCount },
            });
            break;

          case 'session.idle':
            flushBuffer(true);
            logger.info('Session idle, task completed');
            emitEvent({
              type: 'session.idle',
              data: { timestamp: Date.now() },
            });
            // Reset per-send state for next message, but keep listener alive
            contentBuffer = '';
            if (this.sendResolve) {
              this.sendResolve({ success: true, message: 'Message sent successfully' });
              this.sendResolve = null;
              this.sendReject = null;
            }
            break;

          case 'session.error':
            logger.error('Session error:', event.data);
            emitEvent({
              type: 'session.error',
              data: { message: event.data.message },
            });
            contentBuffer = '';
            if (this.sendReject) {
              this.sendReject(new Error(event.data.message));
              this.sendResolve = null;
              this.sendReject = null;
            }
            break;

          default:
            diagLog(`UNHANDLED: ${event.type} data=${JSON.stringify(event.data).substring(0, 300)}`);
        }
      } catch (error) {
        logger.error('Error handling event:', error);
      }
    });
  }

  /**
   * 发送消息并接收流式响应 (reuses session for conversation history)
   */
  async sendMessage(
    prompt: string,
    onEvent: (event: CopilotEvent) => void,
    config?: SessionConfig,
    images?: string[],
  ): Promise<{ success: boolean; message: string }> {
    if (!this.isInitialized) {
      throw new Error('CopilotService not initialized. Call initialize() first.');
    }

    // Convert base64 data URLs to temp files for SDK attachments
    const attachments: Array<{ type: 'file'; path: string; displayName?: string }> = [];
    const tempFiles: string[] = [];

    if (images && images.length > 0) {
      const tmpDir = path.join(os.tmpdir(), 'copilot-app-images');
      if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

      for (let i = 0; i < images.length; i++) {
        const dataUrl = images[i];
        const match = dataUrl.match(/^data:image\/(\w+);base64,(.+)$/);
        if (!match) continue;
        const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
        const base64Data = match[2];
        const tmpPath = path.join(tmpDir, `paste-${Date.now()}-${i}.${ext}`);
        fs.writeFileSync(tmpPath, Buffer.from(base64Data, 'base64'));
        tempFiles.push(tmpPath);
        attachments.push({ type: 'file' as const, path: tmpPath, displayName: `pasted-image-${i + 1}.${ext}` });
      }
      logger.info(`Prepared ${attachments.length} image attachments`);
    }

    try {
      logger.info(`Sending message: ${prompt.substring(0, 100)}...`);
      if (config) logger.info(`Session config: model=${config.model}, agent=${config.agent}`);

      // Clear file snapshots for this new task
      this.fileSnapshots.clear();
      this._retried = false;

      // Update the event callback to the latest caller
      this.sessionEventCallback = onEvent;

      const configKey = this.buildSessionConfigKey(config);
      const needNewSession = !this.currentSession || this.lastSessionConfig !== configKey;

      if (needNewSession) {
        // Destroy old session if config changed
        if (this.currentSession) {
          logger.info('Config changed, destroying old session');
          if (this.sessionUnsubscribe) {
            this.sessionUnsubscribe();
            this.sessionUnsubscribe = null;
          }
          try { await this.currentSession.destroy(); } catch (e) { logger.warn('Failed to destroy old session:', e); }
          this.currentSession = null;
        }

        const options = this.buildSessionOptions(config);
        this.currentSession = await this.client.createSession(options);
        this.lastSessionConfig = configKey;
        logger.info('New session created');

        // Attach persistent event listener
        this.attachSessionListener();
      } else {
        logger.info('Reusing existing session (conversation history preserved)');
      }

      const sendOptions: { prompt: string; attachments?: typeof attachments } = { prompt };
      if (attachments.length > 0) {
        sendOptions.attachments = attachments;
      }

      return new Promise((resolve, reject) => {
        const cleanupTempFiles = () => {
          for (const f of tempFiles) {
            try { fs.unlinkSync(f); } catch { /* ignore */ }
          }
        };

        this.sendResolve = (result) => {
          cleanupTempFiles();
          resolve(result);
        };
        this.sendReject = (error: Error) => {
          // If SDK fails to list models, retry once with a fresh client + session
          if (error.message?.includes('list models') && !this._retried) {
            this._retried = true;
            logger.warn('Session failed (list models), re-creating client and retrying...');
            (async () => {
              try {
                if (this.sessionUnsubscribe) {
                  this.sessionUnsubscribe();
                  this.sessionUnsubscribe = null;
                }
                try { await this.currentSession?.destroy(); } catch { /* ignore */ }
                this.currentSession = null;
                // Re-create the CopilotClient to get fresh auth/connection
                try { await this.client?.stop?.(); } catch { /* ignore */ }
                this.client = new CopilotClient(this.clientOptions);
                await this.client.start();
                logger.info('Client re-created successfully');
                const retryOptions = this.buildSessionOptions(config);
                this.currentSession = await this.client.createSession(retryOptions);
                this.lastSessionConfig = null;
                logger.info('Retry session created');
                this.attachSessionListener();
                this.sendResolve = (result) => {
                  cleanupTempFiles();
                  resolve(result);
                };
                this.sendReject = (e2: Error) => {
                  cleanupTempFiles();
                  this.sendResolve = null;
                  this.sendReject = null;
                  reject(e2);
                };
                this.currentSession.send(sendOptions).catch((e2: any) => {
                  cleanupTempFiles();
                  this.sendResolve = null;
                  this.sendReject = null;
                  reject(e2);
                });
              } catch (e2: any) {
                cleanupTempFiles();
                reject(e2);
              }
            })();
          } else {
            cleanupTempFiles();
            this.sendResolve = null;
            this.sendReject = null;
            reject(error);
          }
        };

        this.currentSession.send(sendOptions).catch((error: any) => {
          logger.error('Failed to send message:', error);
          cleanupTempFiles();
          this.sendResolve = null;
          this.sendReject = null;
          reject(error);
        });
      });
    } catch (error: any) {
      // Clean up temp files on error
      for (const f of tempFiles) {
        try { fs.unlinkSync(f); } catch { /* ignore */ }
      }
      logger.error('Failed to send message:', error);
      throw new Error(`Send message failed: ${error.message}`);
    }
  }

  /**
   * Cancel the current message (abort in-flight task)
   */
  async cancelMessage(): Promise<{ success: boolean; message: string }> {
    if (!this.currentSession) {
      return { success: false, message: 'No active session' };
    }

    try {
      logger.info('Cancelling current message...');
      await this.currentSession.abort();
      // Session is destroyed server-side after abort — clear references so next send creates a new one
      if (this.sessionUnsubscribe) {
        this.sessionUnsubscribe();
        this.sessionUnsubscribe = null;
      }
      this.currentSession = null;
      this.lastSessionConfig = null;
      // Resolve pending sendMessage promise so caller doesn't hang
      if (this.sendResolve) {
        this.sendResolve({ success: true, message: 'Message cancelled' });
        this.sendResolve = null;
        this.sendReject = null;
      }
      // Emit session.idle so frontend finalizes partial results
      if (this.sessionEventCallback) {
        this.sessionEventCallback({
          type: 'session.idle',
          data: { timestamp: Date.now(), cancelled: true },
        });
      }
      return { success: true, message: 'Message cancelled' };
    } catch (error: any) {
      logger.error('Cancel failed:', error);
      return { success: false, message: error.message };
    }
  }

  /**
   * Undo file changes from the last task by restoring pre-edit snapshots
   */
  async undoFileChanges(): Promise<{ success: boolean; restoredFiles: string[] }> {
    const restored: string[] = [];
    for (const [filePath, content] of this.fileSnapshots) {
      try {
        if (content === '') {
          // File didn't exist before — delete it
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } else {
          fs.writeFileSync(filePath, content, 'utf-8');
        }
        restored.push(filePath);
      } catch (err: any) {
        logger.error(`Failed to restore ${filePath}:`, err);
      }
    }
    this.fileSnapshots.clear();
    logger.info(`Undo: restored ${restored.length} files`);
    return { success: true, restoredFiles: restored };
  }

  /**
   * 读取 settings.json 中的 enabledPlugins，收集已安装 plugin 的 agent/skill/MCP 路径
   */
  private collectEnabledPluginPaths(): { agentDirs: string[]; skillDirs: string[]; commandDirs: string[]; mcpConfigs: Record<string, any> } {
    const agentDirs: string[] = [];
    const skillDirs: string[] = [];
    const commandDirs: string[] = [];
    const mcpConfigs: Record<string, any> = {};
    const root = this.getAppDataDir();
    const settingsPath = path.join(root, 'settings.json');

    if (!fs.existsSync(settingsPath)) return { agentDirs, skillDirs, commandDirs, mcpConfigs };

    try {
      const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      const enabledPlugins = settings.enabledPlugins || {};

      for (const [key, enabled] of Object.entries(enabledPlugins)) {
        if (!enabled) continue;

        // key format: "pluginName@marketplace"
        const atIndex = key.lastIndexOf('@');
        if (atIndex === -1) continue;

        const pluginName = key.substring(0, atIndex);
        const marketplace = key.substring(atIndex + 1);

        // Find the plugin in cache (any version)
        const pluginCacheBase = path.join(root, 'plugins', 'cache', marketplace, pluginName);
        if (!fs.existsSync(pluginCacheBase)) continue;

        // Use the latest version directory (or the only one)
        const versions = fs.readdirSync(pluginCacheBase, { withFileTypes: true })
          .filter(d => d.isDirectory())
          .map(d => d.name);

        if (versions.length === 0) continue;
        const latestVersion = versions.sort().pop()!;
        const pluginDir = path.join(pluginCacheBase, latestVersion);

        // Check for agents/ directory
        const agentsDir = path.join(pluginDir, 'agents');
        if (fs.existsSync(agentsDir)) {
          agentDirs.push(agentsDir);
          logger.info(`Plugin ${key}: found agents at ${agentsDir}`);
        }

        // Check for skills/ directory
        const skillsDir = path.join(pluginDir, 'skills');
        if (fs.existsSync(skillsDir)) {
          skillDirs.push(skillsDir);
          logger.info(`Plugin ${key}: found skills at ${skillsDir}`);
        }

        // Check for commands/ directory (also pushed to skillDirs for SDK compatibility)
        const commandsDir = path.join(pluginDir, 'commands');
        if (fs.existsSync(commandsDir)) {
          commandDirs.push(commandsDir);
          skillDirs.push(commandsDir);
          logger.info(`Plugin ${key}: found commands at ${commandsDir}`);
        }

        // Check for .mcp.json
        const mcpPath = path.join(pluginDir, '.mcp.json');
        if (fs.existsSync(mcpPath)) {
          try {
            const mcpConfig = JSON.parse(fs.readFileSync(mcpPath, 'utf-8'));
            const servers = mcpConfig.mcpServers || mcpConfig;
            for (const [serverName, serverConfig] of Object.entries(servers)) {
              const namespacedName = `${pluginName}:${serverName}`;
              mcpConfigs[namespacedName] = serverConfig;
              logger.info(`Plugin ${key}: found MCP server "${namespacedName}"`);
            }
          } catch (e) {
            logger.warn(`Plugin ${key}: failed to parse .mcp.json`, e);
          }
        }
      }
    } catch (e) {
      logger.warn('Failed to read settings.json for plugin paths:', e);
    }

    logger.info(`Collected plugin paths: ${agentDirs.length} agent dirs, ${skillDirs.length} skill dirs, ${Object.keys(mcpConfigs).length} MCP servers`);
    return { agentDirs, skillDirs, commandDirs, mcpConfigs };
  }

  /**
   * 扫描 .claude/agents/ 目录
   */
  private async scanAgents(projectPath: string, extraDirs?: string[]): Promise<AgentMeta[]> {
    const agents: AgentMeta[] = [];

    // Default directories + any user-configured extras
    const agentsDirs = [
      path.join(projectPath, '.claude', 'agents'),
      path.join(projectPath, 'agents'),
      ...(extraDirs || []),
    ];

    for (const agentsDir of agentsDirs) {
      if (!fs.existsSync(agentsDir)) continue;

      const files = fs.readdirSync(agentsDir);
      for (const file of files) {
        if (!file.endsWith('.md')) continue;

        const filePath = path.join(agentsDir, file);
        const content = fs.readFileSync(filePath, 'utf-8');

        const frontmatterMatch = content.match(/^---\n([\s\S]+?)\n---/);
        if (frontmatterMatch) {
          try {
            const frontmatter = this.parseYAML(frontmatterMatch[1]);
            // Extract prompt body (everything after frontmatter)
            const promptBody = content.slice(frontmatterMatch[0].length).trim();
            agents.push({
              name: frontmatter.name || file.replace('.md', ''),
              description: frontmatter.description,
              model: frontmatter.model,
              tools: frontmatter.tools,
              prompt: promptBody || content,
            });
          } catch (error) {
            logger.warn(`Failed to parse frontmatter in ${file}:`, error);
          }
        } else {
          agents.push({
            name: file.replace('.md', ''),
            description: content.substring(0, 200).replace(/^#\s*/, '').split('\n')[0],
            prompt: content,
          });
        }
      }
    }

    return agents;
  }

  /**
   * 扫描 skills 目录
   */
  private async scanSkills(projectPath: string, extraDirs?: string[]): Promise<SkillMeta[]> {
    const skills: SkillMeta[] = [];

    const skillsDirs = [
      path.join(projectPath, '.claude', 'skills'),
      path.join(projectPath, 'skills'),
      ...(extraDirs || []),
    ];

    for (const skillsDir of skillsDirs) {
      if (!fs.existsSync(skillsDir)) continue;

      const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;

        const skillDir = path.join(skillsDir, entry.name);
        const skillMdPath = path.join(skillDir, 'SKILL.md');

        let description: string | undefined;
        const files: string[] = [];

        // Read SKILL.md for description
        if (fs.existsSync(skillMdPath)) {
          const content = fs.readFileSync(skillMdPath, 'utf-8');
          const firstLine = content.split('\n').find(l => l.trim() && !l.startsWith('#'));
          description = firstLine?.trim();
        }

        // List files in skill directory
        const skillFiles = fs.readdirSync(skillDir);
        files.push(...skillFiles);

        skills.push({
          name: entry.name,
          description,
          path: skillDir,
          files,
        });
      }
    }

    return skills;
  }

  /**
   * 扫描 commands 目录 — 每个 .md 文件是一个 command
   */
  private async scanCommands(projectPath: string, extraDirs?: string[]): Promise<CommandMeta[]> {
    const commands: CommandMeta[] = [];

    const commandsDirs = [
      path.join(projectPath, '.claude', 'commands'),
      path.join(projectPath, 'commands'),
      ...(extraDirs || []),
    ];

    for (const commandsDir of commandsDirs) {
      if (!fs.existsSync(commandsDir)) continue;

      try {
        const files = fs.readdirSync(commandsDir);
        for (const file of files) {
          if (!file.endsWith('.md')) continue;

          const filePath = path.join(commandsDir, file);
          const content = fs.readFileSync(filePath, 'utf-8');

          const frontmatterMatch = content.match(/^---\n([\s\S]+?)\n---/);
          if (frontmatterMatch) {
            try {
              const fm = this.parseYAML(frontmatterMatch[1]);
              commands.push({
                name: file.replace('.md', ''),
                description: fm.description,
                argumentHint: fm['argument-hint'],
                allowedTools: fm['allowed-tools'],
                path: filePath,
              });
            } catch (e) {
              logger.warn(`Failed to parse frontmatter in command ${file}:`, e);
              commands.push({ name: file.replace('.md', ''), path: filePath });
            }
          } else {
            // No frontmatter — use first non-heading line as description
            const firstLine = content.replace(/^#\s*.*\n?/, '').trim().split('\n')[0];
            commands.push({
              name: file.replace('.md', ''),
              description: firstLine ? firstLine.substring(0, 200) : undefined,
              path: filePath,
            });
          }
        }
      } catch (e) {
        logger.warn(`Failed to scan commands dir ${commandsDir}:`, e);
      }
    }

    return commands;
  }

  /**
   * 简单的 YAML 解析器
   */
  private parseYAML(yaml: string): any {
    const result: any = {};
    const lines = yaml.split('\n');

    for (const line of lines) {
      const match = line.match(/^([\w-]+):\s*(.+)$/);
      if (match) {
        const [, key, value] = match;
        if (value.startsWith('[') && value.endsWith(']')) {
          result[key] = JSON.parse(value.replace(/'/g, '"'));
        } else if (value.startsWith('|')) {
          result[key] = value.substring(1).trim();
        } else {
          result[key] = value.trim().replace(/^["']|["']$/g, '');
        }
      }
    }

    return result;
  }

  async listAgents(): Promise<AgentMeta[]> {
    return this.agents;
  }

  async listSkills(): Promise<SkillMeta[]> {
    return this.skills;
  }

  async listCommands(): Promise<CommandMeta[]> {
    return this.commands;
  }

  /**
   * Rescan agents/skills/commands from project + enabled plugin paths.
   * Called after plugin download/remove to refresh the lists.
   */
  private async refreshPluginLists(): Promise<void> {
    if (!this.projectPath) return;
    const pluginPaths = this.collectEnabledPluginPaths();

    // Re-scan with project dirs + new plugin dirs
    this.agents = await this.scanAgents(this.projectPath, pluginPaths.agentDirs);
    this.skills = await this.scanSkills(this.projectPath, pluginPaths.skillDirs);
    this.commands = await this.scanCommands(this.projectPath, pluginPaths.commandDirs);
    logger.info(`Refreshed: ${this.agents.length} agents, ${this.skills.length} skills, ${this.commands.length} commands`);
  }

  /**
   * List project files (cached, recursive walk with ignore list)
   */
  async listProjectFiles(): Promise<string[]> {
    if (this.cachedProjectFiles) return this.cachedProjectFiles;
    if (!this.projectPath) return [];

    const IGNORE = new Set([
      '.git', 'node_modules', 'dist', 'build', '.next', 'target',
      '__pycache__', '.cache', '.DS_Store', 'coverage', '.turbo',
      '.output', '.nuxt', '.svelte-kit', 'vendor', '.venv', 'venv',
    ]);
    const MAX_FILES = 2000;
    const MAX_DEPTH = 8;
    const files: string[] = [];

    const walk = (dir: string, rel: string, depth: number) => {
      if (depth > MAX_DEPTH || files.length >= MAX_FILES) return;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return; // permission denied or other read error
      }
      for (const entry of entries) {
        if (IGNORE.has(entry.name) || entry.name.startsWith('.')) continue;
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(path.join(dir, entry.name), relPath, depth + 1);
        } else {
          files.push(relPath);
          if (files.length >= MAX_FILES) return;
        }
      }
    };

    walk(this.projectPath, '', 0);
    this.cachedProjectFiles = files;
    logger.info(`Listed ${files.length} project files`);
    return files;
  }

  getStatus(): {
    initialized: boolean;
    projectPath: string | null;
    agentCount: number;
    skillCount: number;
    clientState: string | null;
  } {
    return {
      initialized: this.isInitialized,
      projectPath: this.projectPath,
      agentCount: this.agents.length,
      skillCount: this.skills.length,
      clientState: this.client ? this.client.getState() : null,
    };
  }

  /**
   * 从 copilot CLI 获取可用模型列表
   */
  async getModels(): Promise<string[]> {
    // Use SDK's listModels() API if client is available
    if (this.client) {
      try {
        const models = await (this.client as any).listModels();
        if (Array.isArray(models) && models.length > 0) {
          const ids = models.map((m: any) => m.id || m.name).filter(Boolean);
          if (ids.length > 0) {
            logger.info(`Got ${ids.length} models from SDK listModels()`);
            return ids;
          }
        }
      } catch (err: any) {
        logger.warn('listModels() failed, falling back to CLI help:', err.message);
      }
    }

    // Fallback: parse copilot --help
    try {
      const cliPath = resolveCopilotCliPath();
      const output = execSync(`"${cliPath}" --help 2>&1`, {
        encoding: 'utf-8',
        timeout: 10000,
      });
      // Parse: --model <model>  ... (choices: "model1", "model2", ...)
      const match = output.match(/--model\s+<model>[\s\S]*?choices:\s*([^)]+)\)/i);
      if (match) {
        return match[1].split(',').map(m => m.trim().replace(/^"|"$/g, '')).filter(Boolean);
      }
      logger.warn('Could not parse models from copilot help');
      return [];
    } catch (error: any) {
      logger.warn('Failed to get models:', error.message);
      return [];
    }
  }

  /**
   * 执行 copilot logout
   */
  async logout(): Promise<{ success: boolean; message: string }> {
    try {
      const cliPath = resolveCopilotCliPath();
      const output = execSync(`"${cliPath}" logout 2>&1`, {
        encoding: 'utf-8',
        timeout: 10000,
      });
      logger.info('Logout output:', output);
      return { success: true, message: output.trim() || 'Logged out' };
    } catch (error: any) {
      logger.error('Logout failed:', error.message);
      throw new Error(`Logout failed: ${error.message}`);
    }
  }

  /**
   * 断开 CopilotClient 连接
   */
  async disconnect(): Promise<{ success: boolean; message: string }> {
    try {
      await this.cleanup();
      return { success: true, message: 'Disconnected' };
    } catch (error: any) {
      logger.error('Disconnect failed:', error.message);
      throw new Error(`Disconnect failed: ${error.message}`);
    }
  }

  async cleanup() {
    logger.info('Cleaning up CopilotService...');

    if (this.sessionUnsubscribe) {
      this.sessionUnsubscribe();
      this.sessionUnsubscribe = null;
    }

    if (this.currentSession) {
      try {
        await this.currentSession.destroy();
        logger.info('Session destroyed');
      } catch (error) {
        logger.warn('Failed to destroy session:', error);
      }
    }

    if (this.client) {
      try {
        await this.client.stop();
        logger.info('Client stopped');
      } catch (error) {
        logger.warn('Failed to stop client:', error);
      }
    }

    this.isInitialized = false;
    this.currentSession = null;
    this.client = null;
    this.lastSessionConfig = null;
    this.sessionEventCallback = null;
    this.sendResolve = null;
    this.sendReject = null;
  }

  // ── Marketplace Methods ──────────────────────────────────────────

  /**
   * Resolve project root (parent of app) for plugins directory
   */
  private getProjectRoot(): string {
    // projectPath may be the copilot-app root; plugins/ sits there
    return this.projectPath || process.cwd();
  }

  /**
   * App-level shared data directory for marketplace plugins and settings.
   * Shared across all threads regardless of their projectPath.
   */
  private _appDataMigrated = false;
  private getAppDataDir(): string {
    const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
    const dir = path.join(home, '.copilot-app');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // One-time migration: merge settings.json + plugins/ from all old locations
    if (!this._appDataMigrated) {
      this._appDataMigrated = true;
      const newSettings = path.join(dir, 'settings.json');
      if (!fs.existsSync(newSettings)) {
        // Check both 2 and 3 levels up to handle tsx (source) and tsc (dist/) execution
        const candidates = [this.projectPath].filter(Boolean) as string[];
        // tsx runs from src-node/ (2 levels up to project root)
        // tsc dist runs from src-node/dist/ (3 levels up to project root)
        for (const levels of [2, 3]) {
          const candidate = path.resolve(__dirname_esm, ...Array(levels).fill('..'));
          if (!candidates.includes(candidate) &&
              (fs.existsSync(path.join(candidate, 'settings.json')) ||
               fs.existsSync(path.join(candidate, 'plugins')))) {
            candidates.push(candidate);
          }
        }
        logger.info(`Migration candidates: ${candidates.join(', ')}, __dirname_esm=${__dirname_esm}`);
        // Merge from ALL candidate sources (don't stop at first match)
        let merged: any = {};
        for (const oldRoot of candidates) {
          const oldSettings = path.join(oldRoot, 'settings.json');
          if (!fs.existsSync(oldSettings)) continue;
          try {
            const data = JSON.parse(fs.readFileSync(oldSettings, 'utf-8'));
            // Merge enabledPlugins (union from all sources)
            if (data.enabledPlugins) {
              merged.enabledPlugins = { ...merged.enabledPlugins, ...data.enabledPlugins };
            }
            // Merge marketplaceSources (dedup by name)
            if (data.marketplaceSources) {
              if (!merged.marketplaceSources) merged.marketplaceSources = [];
              for (const src of data.marketplaceSources) {
                if (!merged.marketplaceSources.some((s: any) => s.name === src.name)) {
                  merged.marketplaceSources.push(src);
                }
              }
            }
            logger.info(`Merged settings from ${oldRoot} (enabledPlugins: ${Object.keys(data.enabledPlugins || {}).length}, sources: ${(data.marketplaceSources || []).length})`);
          } catch (e: any) { logger.warn(`Failed to read settings from ${oldRoot}:`, e.message); }
          // Copy plugins/cache and plugins/marketplaces from each source
          for (const sub of ['cache', 'marketplaces']) {
            const oldDir = path.join(oldRoot, 'plugins', sub);
            const newDir = path.join(dir, 'plugins', sub);
            if (fs.existsSync(oldDir) && !fs.existsSync(newDir)) {
              try {
                this.copyDirRecursive(oldDir, newDir);
                logger.info(`Migrated plugins/${sub} from ${oldRoot}`);
              } catch (e: any) { logger.warn(`Failed to migrate plugins/${sub}:`, e.message); }
            }
          }
        }
        // Write merged settings if we found anything
        if (Object.keys(merged).length > 0) {
          fs.writeFileSync(newSettings, JSON.stringify(merged, null, 2), 'utf-8');
          logger.info(`Migration complete: wrote merged settings.json (enabledPlugins: ${Object.keys(merged.enabledPlugins || {}).length}, sources: ${(merged.marketplaceSources || []).length})`);
        }
      }
    }

    return dir;
  }

  /**
   * Fetch all marketplace registries.
   * For each source: clone if missing, then parse marketplace.json.
   */
  async fetchAllRegistries(sources: { url: string; name: string; enabled?: boolean }[]): Promise<any[]> {
    const root = this.getAppDataDir();
    const marketplacesDir = path.join(root, 'plugins', 'marketplaces');
    const cacheDir = path.join(root, 'plugins', 'cache');
    const settingsPath = path.join(root, 'settings.json');

    // Read enabledPlugins from settings.json
    let enabledPlugins: Record<string, boolean> = {};
    try {
      if (fs.existsSync(settingsPath)) {
        const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
        enabledPlugins = settings.enabledPlugins || {};
      }
    } catch (e) {
      logger.warn('Failed to read settings.json:', e);
    }

    const allPlugins: any[] = [];

    for (const source of sources) {
      if (source.enabled === false) continue;

      const mpDir = path.join(marketplacesDir, source.name);

      // Normalize URL: expand "owner/repo" GitHub shorthand to full HTTPS URL
      let cloneUrl = source.url;
      if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cloneUrl)) {
        cloneUrl = `https://github.com/${cloneUrl}.git`;
        logger.info(`Expanded shorthand "${source.url}" → "${cloneUrl}"`);
      }

      // Clone if not exists, otherwise pull latest
      if (!fs.existsSync(mpDir)) {
        try {
          logger.info(`Cloning marketplace ${source.name} from ${cloneUrl}...`);
          fs.mkdirSync(marketplacesDir, { recursive: true });
          execSync(`git clone --depth 1 "${cloneUrl}" "${mpDir}"`, {
            encoding: 'utf-8',
            timeout: 60000,
          });
          logger.info(`Cloned marketplace ${source.name}`);
        } catch (err: any) {
          logger.error(`Failed to clone marketplace ${source.name}:`, err.message);
          // Clean up partial clone directory
          if (fs.existsSync(mpDir)) {
            fs.rmSync(mpDir, { recursive: true, force: true });
          }
          continue;
        }
      } else {
        // Pull latest for already-cloned repos
        try {
          logger.info(`Pulling latest for marketplace ${source.name}...`);
          execSync(`git -C "${mpDir}" pull --ff-only`, {
            encoding: 'utf-8',
            timeout: 30000,
          });
          logger.info(`Updated marketplace ${source.name}`);
        } catch (err: any) {
          logger.warn(`Failed to pull marketplace ${source.name} (using cached):`, err.message);
        }
      }

      // Read marketplace.json
      const catalogPath = path.join(mpDir, '.claude-plugin', 'marketplace.json');
      if (!fs.existsSync(catalogPath)) {
        logger.warn(`No marketplace.json found at ${catalogPath}`);
        continue;
      }

      try {
        const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8'));
        const plugins = catalog.plugins || [];

        for (const plugin of plugins) {
          const pluginName = plugin.name;
          const version = plugin.version || '0.1.0';

          // Handle source being either a string path or an object (external URL)
          const pluginSource = typeof plugin.source === 'string'
            ? plugin.source
            : `./${pluginName}`;
          const sourceDir = typeof plugin.source === 'string'
            ? path.join(mpDir, plugin.source)
            : null;

          // Determine plugin types by inspecting source directory + manifest metadata
          const pluginTypes = this.detectPluginTypes(sourceDir, plugin);

          // Check if installed in cache
          const cachePath = path.join(cacheDir, source.name, pluginName, version);
          const isInstalled = fs.existsSync(cachePath);

          // Check if enabled
          const pluginId = `${pluginName}@${source.name}`;
          const isEnabled = enabledPlugins[pluginId] === true;

          allPlugins.push({
            name: pluginName,
            version,
            description: plugin.description,
            category: plugin.category,
            tags: plugin.tags,
            author: plugin.author,
            marketplace: source.name,
            source: pluginSource,
            pluginTypes,
            isInstalled,
            isEnabled,
          });
        }
      } catch (err: any) {
        logger.error(`Failed to parse marketplace.json for ${source.name}:`, err.message);
      }
    }

    return allPlugins;
  }

  /**
   * Detect what types of resources a plugin provides.
   * Checks both the source directory structure and the marketplace.json entry metadata.
   */
  private detectPluginTypes(sourceDir: string | null, pluginEntry?: any): string[] {
    const types: string[] = [];

    // 1. Check manifest entry for inline type declarations (lspServers, mcpServers)
    if (pluginEntry) {
      if (pluginEntry.lspServers) types.push('mcp');
      if (pluginEntry.mcpServers) {
        if (!types.includes('mcp')) types.push('mcp');
      }
    }

    // 2. Inspect source directory structure
    if (sourceDir && fs.existsSync(sourceDir)) {
      try {
        const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
        const fileNames = entries.map(e => e.name);

        // Check for MCP config files
        if (fileNames.includes('.mcp.json') || fileNames.includes('.lsp.json')) {
          if (!types.includes('mcp')) types.push('mcp');
        }

        // Check for agents (agents/ subdirectory)
        if (entries.some(e => e.isDirectory() && e.name === 'agents')) {
          types.push('agent');
        }

        // Check for skills (SKILL.md or skills/ subdir)
        if (fileNames.includes('SKILL.md') || entries.some(e => e.isDirectory() && e.name === 'skills')) {
          types.push('skill');
        }

        // Check for commands (commands/ subdir)
        if (entries.some(e => e.isDirectory() && e.name === 'commands')) {
          types.push('command');
        }
      } catch (e) {
        logger.warn(`Failed to inspect plugin dir ${sourceDir}:`, e);
      }
    }

    // 3. For plugins with no detected types, infer from manifest metadata
    if (types.length === 0 && pluginEntry) {
      // External URL source (no local directory) → almost always MCP integrations
      if (typeof pluginEntry.source === 'object' && pluginEntry.source?.source === 'url') {
        types.push('mcp');
      }

      // Infer from description keywords
      if (types.length === 0) {
        const desc = (pluginEntry.description || '').toLowerCase();
        if (desc.includes('mcp') || desc.includes('language server') || desc.includes('integration')) {
          types.push('mcp');
        }
      }
    }

    return types.length > 0 ? types : ['general'];
  }

  /**
   * Download (copy) a plugin from marketplace to cache.
   */
  async downloadPlugin(marketplace: string, pluginName: string, version: string): Promise<{ success: boolean; installPath: string; pluginTypes: string[]; pluginName: string; marketplace: string }> {
    const root = this.getAppDataDir();
    const settingsPath = path.join(root, 'settings.json');

    // Find the source in marketplace
    const mpDir = path.join(root, 'plugins', 'marketplaces', marketplace);
    const catalogPath = path.join(mpDir, '.claude-plugin', 'marketplace.json');

    if (!fs.existsSync(catalogPath)) {
      throw new Error(`Marketplace ${marketplace} not found`);
    }

    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8'));
    const pluginEntry = (catalog.plugins || []).find((p: any) => p.name === pluginName);
    if (!pluginEntry) {
      throw new Error(`Plugin ${pluginName} not found in marketplace ${marketplace}`);
    }

    const pluginSourcePath = typeof pluginEntry.source === 'string'
      ? pluginEntry.source
      : `./${pluginName}`;
    const sourceDir = path.join(mpDir, pluginSourcePath);
    const targetDir = path.join(root, 'plugins', 'cache', marketplace, pluginName, version);

    if (!fs.existsSync(sourceDir)) {
      throw new Error(`Plugin source directory not found: ${sourceDir}`);
    }

    // Recursive copy
    fs.mkdirSync(targetDir, { recursive: true });
    this.copyDirRecursive(sourceDir, targetDir);

    // Detect plugin types
    const pluginTypes = this.detectPluginTypes(targetDir, pluginEntry);

    // Update settings.json
    try {
      let settings: any = {};
      if (fs.existsSync(settingsPath)) {
        settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      }
      if (!settings.enabledPlugins) settings.enabledPlugins = {};
      settings.enabledPlugins[`${pluginName}@${marketplace}`] = true;
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf-8');
    } catch (e) {
      logger.warn('Failed to update settings.json:', e);
    }

    logger.info(`Downloaded plugin ${pluginName}@${marketplace} to ${targetDir}`);
    await this.refreshPluginLists();
    return { success: true, installPath: targetDir, pluginTypes, pluginName, marketplace };
  }

  /**
   * Remove a plugin from cache.
   */
  async removePlugin(marketplace: string, pluginName: string, version: string): Promise<{ success: boolean; pluginName: string; marketplace: string }> {
    const root = this.getAppDataDir();
    const settingsPath = path.join(root, 'settings.json');
    const targetDir = path.join(root, 'plugins', 'cache', marketplace, pluginName, version);

    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      logger.info(`Removed plugin ${pluginName}@${marketplace}`);
    }

    // Update settings.json
    try {
      if (fs.existsSync(settingsPath)) {
        const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
        if (settings.enabledPlugins) {
          delete settings.enabledPlugins[`${pluginName}@${marketplace}`];
          fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf-8');
        }
      }
    } catch (e) {
      logger.warn('Failed to update settings.json:', e);
    }

    await this.refreshPluginLists();
    return { success: true, pluginName, marketplace };
  }

  /**
   * Save settings to settings.json (merge with existing).
   */
  async saveSettings(settings: any): Promise<{ success: boolean }> {
    const root = this.getAppDataDir();
    const settingsPath = path.join(root, 'settings.json');
    let existing: any = {};
    if (fs.existsSync(settingsPath)) {
      existing = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
    }
    const merged = { ...existing, ...settings };
    fs.writeFileSync(settingsPath, JSON.stringify(merged, null, 2), 'utf-8');
    logger.info('Settings saved to', settingsPath);
    return { success: true };
  }

  /**
   * Load settings from settings.json.
   */
  async loadSettings(): Promise<any> {
    const root = this.getAppDataDir();
    const settingsPath = path.join(root, 'settings.json');
    if (!fs.existsSync(settingsPath)) return {};
    return JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
  }

  /**
   * List tools from all configured MCP servers by connecting to each one.
   * Returns a flat array of { serverName, toolName, description }.
   */
  async listMcpTools(): Promise<{ serverName: string; toolName: string; description: string }[]> {
    const allMcpServers = { ...this.mcpServers };
    const results: { serverName: string; toolName: string; description: string }[] = [];

    for (const [serverName, config] of Object.entries(allMcpServers)) {
      try {
        logger.info(`Discovering tools from MCP server: ${serverName}`);
        const tools = await this.discoverMcpServerTools(serverName, config);
        results.push(...tools);
        logger.info(`Found ${tools.length} tools from ${serverName}`);
      } catch (err: any) {
        logger.error(`Failed to discover tools from ${serverName}:`, err.message);
      }
    }

    return results;
  }

  /**
   * Connect to a single MCP server and list its tools.
   */
  private async discoverMcpServerTools(
    serverName: string,
    config: any,
  ): Promise<{ serverName: string; toolName: string; description: string }[]> {
    const client = new Client({ name: 'copilot-app', version: '0.1.0' });
    let transport: any;

    try {
      if (config.type === 'http' && config.url) {
        // Remote SSE-based MCP server
        const url = new URL(config.url);
        transport = new SSEClientTransport(url);
      } else {
        // Local stdio-based MCP server
        const command = config.command;
        const args = config.args || [];
        const env = { ...process.env, ...(config.env || {}) } as Record<string, string>;
        const cwd = config.cwd || this.projectPath || undefined;

        transport = new StdioClientTransport({ command, args, env, cwd });
      }

      await client.connect(transport);

      const result = await client.listTools();
      const tools = (result.tools || []).map((tool: any) => ({
        serverName,
        toolName: tool.name,
        description: tool.description || '',
      }));

      await client.close();
      return tools;
    } catch (err) {
      // Ensure cleanup on error
      try { await client.close(); } catch { /* ignore */ }
      throw err;
    }
  }

  /**
   * Recursively copy a directory.
   */
  private copyDirRecursive(src: string, dest: string) {
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        this.copyDirRecursive(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }
}
