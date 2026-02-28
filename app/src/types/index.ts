// 消息内容块类型 - 支持富内容展示（工具调用、步骤、文件修改等嵌入对话流中）
export type MessageBlock =
  | { type: 'text'; content: string }
  | { type: 'image'; dataUrl: string }
  | { type: 'file_mention'; filePath: string }
  | { type: 'tool_mention'; toolLabel: string }
  | { type: 'tool_call'; toolName: string; arguments?: any; status: 'calling' | 'completed' | 'failed'; result?: string; startedAt?: number; completedAt?: number }
  | { type: 'file_change'; filePath: string; changeType: 'create' | 'modify' | 'delete'; diff?: string }
  | { type: 'turn_end'; turnCount: number; timestamp?: number };

// 消息类型定义
export interface Message {
  id: string;
  role: 'user' | 'assistant';
  blocks: MessageBlock[];
  timestamp: Date;
}

// Thread - 对话线程
export interface Thread {
  id: string;
  title: string;
  projectPath: string;
  createdAt: Date;
  updatedAt: Date;
}

// Agent 元数据
export interface AgentMeta {
  name: string;
  description?: string;
  model?: string;
  tools?: string[];
}

// Skill 元数据
export interface SkillMeta {
  name: string;
  description?: string;
  path: string;
  files?: string[];
}

// Command 元数据
export interface CommandMeta {
  name: string;
  description?: string;
  argumentHint?: string;
  allowedTools?: string[];
  path: string;
}

// Automation 定义
export interface Automation {
  id: string;
  name: string;
  prompt: string;
  schedule?: string;
  cwds?: string[];
  status: 'active' | 'paused' | 'disabled';
  lastRunAt?: Date;
  nextRunAt?: Date;
}

// Copilot 事件类型
export interface CopilotEvent {
  type: string;
  data: any;
}

// IPC 消息类型
export interface IPCMessage {
  id: string;
  type: 'request' | 'response' | 'event';
  method?: string;
  params?: any;
  result?: any;
  error?: string;
}

// 工具调用信息
export interface ToolCallInfo {
  toolName: string;
  status: 'calling' | 'completed' | 'failed';
  arguments?: any;
  result?: string;
  timestamp: Date;
}

// 登录状态
export interface LoginStatus {
  loggedIn: boolean;
  username?: string;
}

// 侧边栏导航页面
export type SidebarPage = 'chat' | 'agents' | 'skills' | 'commands' | 'mcp' | 'automations' | 'discover' | 'settings';

// 会话配置
export interface SessionConfig {
  model: string;
  agent?: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  allowAll?: boolean;
  skillDirectories?: string[];
  disabledSkills?: string[];
}

// 文件变更记录
export interface FileChange {
  filePath: string;
  changeType: 'create' | 'modify' | 'delete';
  diff?: string;
  timestamp: Date;
}

// Marketplace 源配置
export interface MarketplaceSource {
  url: string;        // git repo URL
  name: string;       // 从 marketplace.json 读取或用户自定义
  enabled: boolean;   // 可以关闭不删除
}

// Marketplace 插件条目
export interface MarketplacePlugin {
  name: string;
  version?: string;
  description?: string;
  category?: string;
  tags?: string[];
  author?: { name: string; email?: string };
  marketplace: string;       // 来源 marketplace 名称
  source: string;            // 相对路径
  pluginTypes: PluginType[]; // 插件提供哪些类型的资源
  isInstalled: boolean;      // 是否已在 cache 中
  isEnabled: boolean;        // settings.json 中是否启用
}

export type PluginType = 'agent' | 'skill' | 'command' | 'mcp';
export type PluginInstallStatus = 'idle' | 'downloading' | 'installed' | 'error';
