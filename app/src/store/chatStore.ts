import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { Message, MessageBlock, AgentMeta, SkillMeta, CommandMeta, SidebarPage, LoginStatus, FileChange, SessionConfig, MarketplaceSource, MarketplacePlugin, PluginInstallStatus, Thread } from '../types';
import { saveSettings } from '../utils/tauri';

interface AppSettings {
  projectPath: string;
  agentDirs: string[];
  skillDirs: string[];
  mcpServers: MCPServerEntry[];
  marketplaceSources: MarketplaceSource[];
  githubToken?: string;
}

export interface MCPServerEntry {
  name: string;
  type: 'local' | 'remote';
  // local
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  // remote
  url?: string;
  headers?: Record<string, string>;
  // common
  tools: string[];
  timeout?: number;
}

/** Convert MCPServerEntry[] to Record<string, MCPServerConfig> for the SDK */
export function buildMCPServersConfig(entries: MCPServerEntry[]): Record<string, any> | undefined {
  if (entries.length === 0) return undefined;
  const result: Record<string, any> = {};
  for (const entry of entries) {
    const { name, type, ...rest } = entry;
    result[name] = { type: type === 'local' ? 'local' : 'http', ...rest };
  }
  return result;
}

/** Per-thread message persistence via separate localStorage keys */
function saveThreadMessages(threadId: string, messages: Message[]) {
  try {
    localStorage.setItem(`copilot-thread-msgs-${threadId}`, JSON.stringify(messages));
  } catch { /* storage full — silently ignore */ }
}

function loadThreadMessages(threadId: string): Message[] {
  const raw = localStorage.getItem(`copilot-thread-msgs-${threadId}`);
  if (!raw) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

function removeThreadMessages(threadId: string) {
  localStorage.removeItem(`copilot-thread-msgs-${threadId}`);
}

interface ChatState {
  messages: Message[];
  currentBlocks: MessageBlock[];
  currentTextBuffer: string;
  isLoading: boolean;
  agents: AgentMeta[];
  skills: SkillMeta[];
  commands: CommandMeta[];
  currentAgent: string | null;
  currentSkill: string | null;
  currentCommand: string | null;
  projectPath: string | null;
  isInitialized: boolean;
  sidebarPage: SidebarPage;
  loginStatus: LoginStatus;
  sessionConfig: SessionConfig;
  fileChanges: FileChange[];
  loginOutput: string[];
  loginInProgress: boolean;
  availableModels: string[];
  settings: AppSettings;
  marketplacePlugins: MarketplacePlugin[];
  marketplaceLoading: boolean;
  pluginInstallStatus: Record<string, PluginInstallStatus>;
  pendingRequests: Record<string, string>;
  showNewThreadDialog: boolean;
  threads: Thread[];
  currentThreadId: string | null;
  taskStartedAt: number | null;
  projectFiles: string[];
  projectFilesLoaded: boolean;
  discoveredMcpTools: { serverName: string; toolName: string; description: string }[];
  mcpToolsLoaded: boolean;

  // Actions
  addUserMessage: (blocks: MessageBlock[]) => void;
  appendTextDelta: (delta: string) => void;
  addToolCallBlock: (toolName: string, args?: any) => void;
  updateToolCallResult: (toolName: string, success: boolean, result?: string) => void;
  addFileChangeBlock: (filePath: string, changeType: 'create' | 'modify' | 'delete', diff?: string) => void;
  addTurnEndBlock: (turnCount: number) => void;
  finalizeAssistantMessage: () => void;
  setLoading: (loading: boolean) => void;
  setAgents: (agents: AgentMeta[]) => void;
  setSkills: (skills: SkillMeta[]) => void;
  setCommands: (commands: CommandMeta[]) => void;
  setCurrentAgent: (agent: string | null) => void;
  setCurrentSkill: (skill: string | null) => void;
  setCurrentCommand: (command: string | null) => void;
  setProjectPath: (path: string) => void;
  setInitialized: (initialized: boolean) => void;
  setSidebarPage: (page: SidebarPage) => void;
  setLoginStatus: (status: LoginStatus) => void;
  setSessionConfig: (config: Partial<SessionConfig>) => void;
  addFileChange: (change: FileChange) => void;
  appendLoginOutput: (line: string) => void;
  setLoginInProgress: (inProgress: boolean) => void;
  clearLoginOutput: () => void;
  setAvailableModels: (models: string[]) => void;
  handleInitResponse: (result: any) => void;
  updateSettings: (settings: Partial<AppSettings>) => void;
  clearMessages: () => void;
  removeLastRound: () => void;
  setMarketplacePlugins: (plugins: MarketplacePlugin[]) => void;
  setMarketplaceLoading: (loading: boolean) => void;
  setPluginInstallStatus: (pluginId: string, status: PluginInstallStatus) => void;
  trackRequest: (requestId: string, requestType: string) => void;
  getRequestType: (requestId: string) => string | undefined;
  clearRequest: (requestId: string) => void;
  setShowNewThreadDialog: (show: boolean) => void;
  setProjectFiles: (files: string[]) => void;
  setDiscoveredMcpTools: (tools: { serverName: string; toolName: string; description: string }[]) => void;
  createThread: (projectPath: string) => string;
  switchThread: (threadId: string) => void;
  deleteThread: (threadId: string) => void;
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
  messages: [],
  currentBlocks: [],
  currentTextBuffer: '',
  isLoading: false,
  agents: [],
  skills: [],
  commands: [],
  currentAgent: null,
  currentSkill: null,
  currentCommand: null,
  projectPath: null,
  isInitialized: false,
  sidebarPage: 'chat',
  loginStatus: { loggedIn: false },
  sessionConfig: { model: 'claude-sonnet-4.5' },
  fileChanges: [],
  loginOutput: [],
  loginInProgress: false,
  availableModels: [],
  settings: {
    projectPath: '',
    agentDirs: [],
    skillDirs: [],
    mcpServers: [],
    marketplaceSources: [],
  },
  marketplacePlugins: [],
  marketplaceLoading: false,
  pluginInstallStatus: {},
  pendingRequests: {},
  showNewThreadDialog: false,
  threads: [],
  currentThreadId: null,
  taskStartedAt: null,
  projectFiles: [],
  projectFilesLoaded: false,
  discoveredMcpTools: [],
  mcpToolsLoaded: false,

  addUserMessage: (blocks) => {
    const state = get();
    const newMessages = [
      ...state.messages,
      {
        id: `user_${Date.now()}`,
        role: 'user' as const,
        blocks,
        timestamp: new Date(),
      },
    ];
    // Update thread title on first user message & persist updatedAt
    const firstText = blocks.find(b => b.type === 'text');
    const titleContent = firstText ? (firstText as Extract<MessageBlock, { type: 'text' }>).content : '';
    let threads = state.threads;
    if (state.currentThreadId) {
      threads = state.threads.map(t =>
        t.id === state.currentThreadId
          ? {
              ...t,
              title: state.messages.length === 0 ? titleContent.slice(0, 40) : t.title,
              updatedAt: new Date(),
            }
          : t
      );
    }
    set({
      messages: newMessages,
      currentBlocks: [],
      currentTextBuffer: '',
      isLoading: true,
      threads,
      taskStartedAt: Date.now(),
    });
    // Persist messages to localStorage immediately so they survive app restart
    if (state.currentThreadId) {
      saveThreadMessages(state.currentThreadId, newMessages);
    }
  },

  appendTextDelta: (delta) =>
    set((state) => {
      const newBuffer = state.currentTextBuffer + delta;
      const blocks = [...state.currentBlocks];
      const lastBlock = blocks[blocks.length - 1];
      if (lastBlock && lastBlock.type === 'text') {
        blocks[blocks.length - 1] = { type: 'text', content: newBuffer };
      } else {
        blocks.push({ type: 'text', content: newBuffer });
      }
      return { currentBlocks: blocks, currentTextBuffer: newBuffer };
    }),

  addToolCallBlock: (toolName, args) =>
    set((state) => {
      const blocks = [...state.currentBlocks];
      blocks.push({
        type: 'tool_call',
        toolName,
        arguments: args,
        status: 'calling',
        startedAt: Date.now(),
      });
      return {
        currentBlocks: blocks,
        currentTextBuffer: '',
      };
    }),

  updateToolCallResult: (toolName, success, result) =>
    set((state) => {
      const blocks = [...state.currentBlocks];
      for (let i = blocks.length - 1; i >= 0; i--) {
        const block = blocks[i];
        if (block.type === 'tool_call' && block.status === 'calling' &&
            (!toolName || block.toolName === toolName)) {
          blocks[i] = {
            ...block,
            status: success ? 'completed' : 'failed',
            result: result,
            completedAt: Date.now(),
          };
          break;
        }
      }
      return { currentBlocks: blocks };
    }),

  addFileChangeBlock: (filePath, changeType, diff) =>
    set((state) => {
      const blocks = [...state.currentBlocks];
      blocks.push({ type: 'file_change', filePath, changeType, diff });
      const newChange: FileChange = { filePath, changeType, diff, timestamp: new Date() };
      // Deduplicate: keep latest change per file
      const changes = [...state.fileChanges.filter(c => c.filePath !== filePath), newChange];
      return { currentBlocks: blocks, fileChanges: changes };
    }),

  addTurnEndBlock: (turnCount) =>
    set((state) => {
      // Deduplicate: skip if this turnCount already exists in currentBlocks
      if (state.currentBlocks.some(b => b.type === 'turn_end' && b.turnCount === turnCount)) {
        return state;
      }
      return { currentBlocks: [...state.currentBlocks, { type: 'turn_end', turnCount, timestamp: Date.now() }] };
    }),

  finalizeAssistantMessage: () => {
      const state = get();
      if (state.currentBlocks.length === 0) return;
      // Safety net: mark any still-calling tool blocks as completed
      const finalBlocks: MessageBlock[] = state.currentBlocks.map(block =>
        block.type === 'tool_call' && block.status === 'calling'
          ? { ...block, status: 'completed' as const, completedAt: Date.now() }
          : block
      );
      // Append total task duration
      if (state.taskStartedAt) {
        const elapsed = ((Date.now() - state.taskStartedAt) / 1000);
        const formatted = elapsed >= 60
          ? `${Math.floor(elapsed / 60)}m ${(elapsed % 60).toFixed(1)}s`
          : `${elapsed.toFixed(1)}s`;
        finalBlocks.push({ type: 'text', content: `_Task completed in ${formatted}_` });
      }
      const newMessages = [
        ...state.messages,
        {
          id: `assistant_${Date.now()}`,
          role: 'assistant' as const,
          blocks: finalBlocks,
          timestamp: new Date(),
        },
      ];
      // Auto-save messages to localStorage for current thread
      if (state.currentThreadId) {
        saveThreadMessages(state.currentThreadId, newMessages);
      }
      set({
        messages: newMessages,
        currentBlocks: [],
        currentTextBuffer: '',
        isLoading: false,
        taskStartedAt: null,
      });
    },

  setLoading: (loading) => set({ isLoading: loading }),
  setAgents: (agents) => set({ agents }),
  setSkills: (skills) => set({ skills }),
  setCommands: (commands) => set({ commands }),
  setCurrentAgent: (agent) => set({ currentAgent: agent }),
  setCurrentSkill: (skill) => set({ currentSkill: skill }),
  setCurrentCommand: (command) => set({ currentCommand: command }),
  setProjectPath: (path) => set({ projectPath: path }),
  setInitialized: (initialized) => set({ isInitialized: initialized }),
  setSidebarPage: (page) => set({ sidebarPage: page }),
  setLoginStatus: (status) => set({ loginStatus: status }),
  setSessionConfig: (config) =>
    set((state) => ({ sessionConfig: { ...state.sessionConfig, ...config } })),
  addFileChange: (change) =>
    set((state) => ({
      fileChanges: [...state.fileChanges.filter(c => c.filePath !== change.filePath), change],
    })),
  appendLoginOutput: (line) =>
    set((state) => ({ loginOutput: [...state.loginOutput, line] })),
  setLoginInProgress: (inProgress) => set({ loginInProgress: inProgress }),
  clearLoginOutput: () => set({ loginOutput: [], loginInProgress: false }),
  setAvailableModels: (models) => set({ availableModels: models }),

  // Atomic init response handler — updates all init-related state in one set() call
  // to avoid partial re-renders when called from Tauri event callbacks
  handleInitResponse: (result) => {
      const updates: Partial<ChatState> = {
        isInitialized: true,
        agents: result.agents || [],
        skills: result.skills || [],
        commands: result.commands || [],
      };
      if (result.auth?.isAuthenticated) {
        updates.loginStatus = {
          loggedIn: true,
          username: result.auth.login || result.auth.statusMessage || '',
        };
      }
      if (result.models && result.models.length > 0) {
        updates.availableModels = result.models;
      }
      set(updates);
    },

  updateSettings: (partial) => {
    set((state) => ({
      settings: { ...state.settings, ...partial },
      // Reset discovered MCP tools when MCP server config changes
      ...(partial.mcpServers ? { mcpToolsLoaded: false, discoveredMcpTools: [] } : {}),
    }));
    // Fire-and-forget sync marketplaceSources to settings.json for backend
    const { marketplaceSources } = get().settings;
    saveSettings({ marketplaceSources }).catch(() => {});
  },

  clearMessages: () =>
    set({
      messages: [],
      currentBlocks: [],
      currentTextBuffer: '',
      isLoading: false,
      fileChanges: [],
    }),

  removeLastRound: () => {
    const state = get();
    const msgs = state.messages;
    if (msgs.length === 0) return;
    // Remove trailing assistant message, then its preceding user message
    let end = msgs.length;
    if (end > 0 && msgs[end - 1].role === 'assistant') end--;
    if (end > 0 && msgs[end - 1].role === 'user') end--;
    const newMessages = msgs.slice(0, end);
    if (state.currentThreadId) {
      saveThreadMessages(state.currentThreadId, newMessages);
    }
    set({ messages: newMessages });
  },

  setMarketplacePlugins: (plugins) => set({ marketplacePlugins: plugins }),
  setMarketplaceLoading: (loading) => set({ marketplaceLoading: loading }),
  setPluginInstallStatus: (pluginId, status) =>
    set((state) => ({
      pluginInstallStatus: { ...state.pluginInstallStatus, [pluginId]: status },
    })),
  trackRequest: (requestId, requestType) =>
    set((state) => ({
      pendingRequests: { ...state.pendingRequests, [requestId]: requestType },
    })),
  getRequestType: (requestId: string): string | undefined => {
    return get().pendingRequests[requestId];
  },
  clearRequest: (requestId) =>
    set((state) => {
      const { [requestId]: _, ...rest } = state.pendingRequests;
      return { pendingRequests: rest };
    }),
  setShowNewThreadDialog: (show) => set({ showNewThreadDialog: show }),
  setProjectFiles: (files) => set({ projectFiles: files, projectFilesLoaded: true }),
  setDiscoveredMcpTools: (tools) => set({ discoveredMcpTools: tools, mcpToolsLoaded: true }),

  createThread: (projectPath: string): string => {
    const state = get();
    // Save current thread's messages if exists
    if (state.currentThreadId && state.messages.length > 0) {
      saveThreadMessages(state.currentThreadId, state.messages);
    }
    const threadId = `thread_${Date.now()}`;
    const now = new Date();
    const newThread: Thread = {
      id: threadId,
      title: projectPath.split(/[\\/]/).pop() || projectPath,
      projectPath,
      createdAt: now,
      updatedAt: now,
    };
    set({
      threads: [newThread, ...state.threads],
      currentThreadId: threadId,
      messages: [],
      currentBlocks: [],
      currentTextBuffer: '',
      isLoading: false,
      fileChanges: [],
    });
    return threadId;
  },

  switchThread: (threadId: string) => {
    const state = get();
    if (threadId === state.currentThreadId) {
      set({ sidebarPage: 'chat' });
      return;
    }
    // Save current thread's messages
    if (state.currentThreadId && state.messages.length > 0) {
      saveThreadMessages(state.currentThreadId, state.messages);
    }
    // Load target thread's messages
    const targetMessages = loadThreadMessages(threadId);
    set({
      currentThreadId: threadId,
      messages: targetMessages,
      currentBlocks: [],
      currentTextBuffer: '',
      isLoading: false,
      fileChanges: [],
      sidebarPage: 'chat',
    });
  },

  deleteThread: (threadId: string) => {
    const state = get();
    removeThreadMessages(threadId);
    const remaining = state.threads.filter(t => t.id !== threadId);
    if (threadId === state.currentThreadId) {
      // Switch to next available thread or clear
      const next = remaining[0];
      if (next) {
        const nextMessages = loadThreadMessages(next.id);
        set({
          threads: remaining,
          currentThreadId: next.id,
          messages: nextMessages,
          currentBlocks: [],
          currentTextBuffer: '',
          isLoading: false,
          fileChanges: [],
        });
      } else {
        set({
          threads: [],
          currentThreadId: null,
          messages: [],
          currentBlocks: [],
          currentTextBuffer: '',
          isLoading: false,
          fileChanges: [],
        });
      }
    } else {
      set({ threads: remaining });
    }
  },
    }),
    {
      name: 'copilot-app-storage',
      partialize: (state) => ({
        settings: state.settings,
        sessionConfig: state.sessionConfig,
        availableModels: state.availableModels,
        loginStatus: state.loginStatus,
        threads: state.threads,
        currentThreadId: state.currentThreadId,
      }),
      onRehydrateStorage: () => (state) => {
        // After Zustand rehydrates from localStorage, load the current thread's messages
        if (state?.currentThreadId) {
          const msgs = loadThreadMessages(state.currentThreadId);
          if (msgs.length > 0) {
            useChatStore.setState({ messages: msgs });
          }
        }
      },
    }
  )
);
