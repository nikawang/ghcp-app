import { useEffect, useRef, useState, useMemo, useCallback, memo } from 'react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { useChatStore, buildMCPServersConfig } from '../store/chatStore';
import { sendMessage, listenSidecarMessages, initializeCopilot, openFileInEditor, getModels, listAgents, listSkills, listCommands, loadSettings, cancelMessage, listFiles, undoChanges } from '../utils/tauri';
import { IPCMessage, Message, MessageBlock } from '../types';
import './ChatView.css';

/** Make file paths in markdown text clickable */
function ClickableText({ text }: { text: string }) {
  // Match absolute file paths:
  // Unix: /foo/bar/baz.ts or /foo/bar/baz.ts:123
  // Windows: C:\foo\bar\baz.ts or C:\foo\bar\baz.ts:123
  const parts = text.split(/((?:\/(?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9._-]+|[A-Z]:\\(?:[a-zA-Z0-9._-]+\\)+[a-zA-Z0-9._-]+)(?::\d+)?)/g);

  return (
    <>
      {parts.map((part, i) => {
        if (part.match(/^(?:\/(?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9._-]+|[A-Z]:\\(?:[a-zA-Z0-9._-]+\\)+[a-zA-Z0-9._-]+)(?::\d+)?$/)) {
          const filePath = part.split(':').length > 2
            ? part.slice(0, part.lastIndexOf(':'))  // Windows path C:\...:lineNum
            : part.split(':')[0];                    // Unix path or no line number
          return (
            <span
              key={i}
              className="clickable-path"
              onClick={() => openFileInEditor(filePath)}
              title={`Open ${filePath}`}
            >
              {part}
            </span>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

/** Markdown renderer with clickable file paths in code blocks */
const markdownComponents = {
  code({ inline, className, children, ...props }: any) {
    const match = /language-(\w+)/.exec(className || '');
    if (!inline && match) {
      return (
        <SyntaxHighlighter style={oneDark} language={match[1]} PreTag="div" {...props}>
          {String(children).replace(/\n$/, '')}
        </SyntaxHighlighter>
      );
    }
    // Inline code: make file paths clickable (Unix /foo/bar or Windows C:\foo\bar)
    const text = String(children);
    if (text.match(/^(?:\/(?:[a-zA-Z0-9._-]+\/)+[a-zA-Z0-9._-]+|[A-Z]:\\(?:[a-zA-Z0-9._-]+\\)+[a-zA-Z0-9._-]+)/)) {
      const filePath = text.includes(':\\') && text.split(':').length > 2
        ? text.slice(0, text.lastIndexOf(':'))
        : text.split(':')[0];
      return (
        <code
          className={`${className || ''} clickable-path`}
          onClick={() => openFileInEditor(filePath)}
          title={`Open ${text}`}
          {...props}
        >
          {children}
        </code>
      );
    }
    return <code className={className} {...props}>{children}</code>;
  },
  // Make plain text file paths clickable too
  p({ children, ...props }: any) {
    return <p {...props}>{typeof children === 'string' ? <ClickableText text={children} /> : children}</p>;
  },
};

/** Color-coded diff renderer */
function DiffRenderer({ diff }: { diff: string }) {
  const lines = diff.split('\n');
  return (
    <pre className="diff-content">
      {lines.map((line, i) => {
        let cls = 'diff-line';
        if (line.startsWith('+')) cls += ' diff-add';
        else if (line.startsWith('-')) cls += ' diff-del';
        else if (line.startsWith('@@')) cls += ' diff-hunk';
        return <div key={i} className={cls}>{line}</div>;
      })}
    </pre>
  );
}

/** File change block renderer */
const FileChangeBlock = memo(function FileChangeBlock({ block }: { block: Extract<MessageBlock, { type: 'file_change' }> }) {
  const [expanded, setExpanded] = useState(false);
  const fileName = block.filePath.split(/[\\/]/).pop() || block.filePath;

  const changeLabel = {
    create: 'created',
    modify: 'modified',
    delete: 'deleted',
  }[block.changeType];

  return (
    <div className={`block-file-change change-${block.changeType}`}>
      <div className="file-change-header" onClick={() => block.diff && setExpanded(!expanded)}>
        <span className={`file-change-icon change-icon-${block.changeType}`}>
          {block.changeType === 'create' ? '+' : block.changeType === 'delete' ? '-' : '~'}
        </span>
        <span
          className="file-change-name clickable-path"
          onClick={(e) => { e.stopPropagation(); openFileInEditor(block.filePath); }}
          title={block.filePath}
        >
          {fileName}
        </span>
        <span className="file-change-label">{changeLabel}</span>
        {block.diff && (
          <span className="file-change-expand">{expanded ? 'v' : '>'}</span>
        )}
      </div>
      {expanded && block.diff && (
        <div className="file-change-diff">
          <DiffRenderer diff={block.diff} />
        </div>
      )}
    </div>
  );
});

/** Format millisecond duration to human-readable string */
function formatDuration(ms: number): string {
  const s = ms / 1000;
  if (s >= 60) return `${Math.floor(s / 60)}m ${(s % 60).toFixed(1)}s`;
  return `${s.toFixed(1)}s`;
}

/** Live elapsed timer from a start timestamp */
function ElapsedTimer({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    setElapsed(Date.now() - startedAt);
    const interval = setInterval(() => {
      setElapsed(Date.now() - startedAt);
    }, 1000);
    return () => clearInterval(interval);
  }, [startedAt]);

  return <span className="tool-duration">{formatDuration(elapsed)}</span>;
}

/** Tool call block with expand/collapse */
const ToolCallBlock = memo(function ToolCallBlock({ block }: { block: Extract<MessageBlock, { type: 'tool_call' }> }) {
  const [expanded, setExpanded] = useState(false);
  const hasDetail = block.arguments || block.result;
  const duration = block.startedAt && block.completedAt
    ? formatDuration(block.completedAt - block.startedAt)
    : null;

  return (
    <div className={`block-tool-call tool-status-${block.status}`}>
      <div className="tool-call-header" onClick={() => hasDetail && setExpanded(!expanded)}>
        <span className="tool-icon">
          {block.status === 'calling' ? '>' : block.status === 'completed' ? 'v' : 'x'}
        </span>
        <span className="tool-name">{block.toolName}</span>
        {block.status === 'calling' && <span className="tool-spinner" />}
        {block.status === 'completed' && <span className="tool-check">done</span>}
        {block.status === 'failed' && <span className="tool-error">failed</span>}
        {duration && <span className="tool-duration">{duration}</span>}
        {hasDetail && <span className="tool-expand">{expanded ? 'v' : '>'}</span>}
      </div>
      {expanded && (
        <div className="tool-call-detail">
          {block.arguments && (
            <div className="tool-arguments">
              <pre>{typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments, null, 2)}</pre>
            </div>
          )}
          {block.result && (
            <div className="tool-result">
              <pre>{block.result}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

/** Render a single message block */
const BlockRenderer = memo(function BlockRenderer({ block, allBlocks, index }: { block: MessageBlock; allBlocks?: MessageBlock[]; index?: number }) {
  switch (block.type) {
    case 'text':
      return (
        <div className="block-text">
          <ReactMarkdown components={markdownComponents}>
            {block.content}
          </ReactMarkdown>
        </div>
      );

    case 'tool_call':
      return <ToolCallBlock block={block} />;

    case 'file_change':
      return <FileChangeBlock block={block} />;

    case 'file_mention':
      return (
        <span
          className="mention-chip"
          onClick={() => openFileInEditor(block.filePath)}
          title={block.filePath}
        >
          @ {block.filePath}
        </span>
      );

    case 'image':
      return (
        <img src={block.dataUrl} alt="Pasted image" className="message-image" />
      );

    case 'tool_mention':
      return (
        <span className="mention-chip mention-chip-tool">
          # {block.toolLabel}
        </span>
      );

    case 'turn_end': {
      let stepDuration: string | null = null;
      if (block.timestamp && allBlocks && index != null) {
        // Find the previous turn_end's timestamp, or use the first tool's startedAt as baseline
        let prevTimestamp: number | undefined;
        for (let i = index - 1; i >= 0; i--) {
          const prev = allBlocks[i];
          if (prev.type === 'turn_end' && prev.timestamp) {
            prevTimestamp = prev.timestamp;
            break;
          }
        }
        if (!prevTimestamp) {
          // Use the first tool's startedAt as baseline
          for (const b of allBlocks) {
            if (b.type === 'tool_call' && b.startedAt) {
              prevTimestamp = b.startedAt;
              break;
            }
          }
        }
        if (prevTimestamp) {
          stepDuration = formatDuration(block.timestamp - prevTimestamp);
        }
      }
      return (
        <div className="block-turn-end">
          <span className="turn-divider" />
          <span className="turn-label">Step {block.turnCount} completed</span>
          {stepDuration && <span className="turn-duration">{stepDuration}</span>}
          <span className="turn-divider" />
        </div>
      );
    }

    default:
      return null;
  }
});

/** Render a full message */
const MessageRenderer = memo(function MessageRenderer({ message, onUndo }: { message: Message; onUndo?: () => void }) {
  const isUser = message.role === 'user';
  const hasFileChanges = !isUser && message.blocks.some(b => b.type === 'file_change');

  // Group consecutive file_mention and tool_mention blocks into arrays for chip row rendering
  const groupedBlocks: (MessageBlock | MessageBlock[])[] = [];
  for (const block of message.blocks) {
    if (block.type === 'file_mention' || block.type === 'tool_mention') {
      const last = groupedBlocks[groupedBlocks.length - 1];
      if (Array.isArray(last) && (last[0]?.type === 'file_mention' || last[0]?.type === 'tool_mention')) {
        last.push(block);
      } else {
        groupedBlocks.push([block]);
      }
    } else {
      groupedBlocks.push(block);
    }
  }

  return (
    <div className={`message message-${message.role}`}>
      <div className="message-gutter">
        <div className={`message-avatar ${isUser ? 'avatar-user' : 'avatar-assistant'}`}>
          {isUser ? 'U' : 'AI'}
        </div>
      </div>
      <div className="message-body">
        <div className="message-header">
          <span className="message-role">{isUser ? 'You' : 'Assistant'}</span>
        </div>
        <div className="message-blocks">
          {groupedBlocks.map((item, i) =>
            Array.isArray(item) ? (
              <div key={i} className="mention-chips">
                {item.map((b, j) => <BlockRenderer key={j} block={b} />)}
              </div>
            ) : (
              <BlockRenderer key={i} block={item} allBlocks={message.blocks} index={i} />
            )
          )}
        </div>
        {hasFileChanges && onUndo && (
          <button className="btn-undo" onClick={onUndo}>Undo file changes</button>
        )}
      </div>
    </div>
  );
});

export function ChatView() {
  const {
    messages,
    currentBlocks,
    isLoading,
    addUserMessage,
    setLoading,
    isInitialized,
    sessionConfig,
    setSessionConfig,
    agents,
    skills,
    commands,
    currentAgent,
    setCurrentAgent,
    currentSkill,
    setCurrentSkill,
    currentCommand,
    setCurrentCommand,
    availableModels,
    settings,
    threads,
    currentThreadId,
    taskStartedAt,
    projectFiles,
    projectFilesLoaded,
  } = useChatStore();

  // Derive the active thread's projectPath (falls back to global settings)
  const activeThread = threads.find(t => t.id === currentThreadId);
  const activeProjectPath = activeThread?.projectPath || settings.projectPath;

  const [inputValue, setInputValue] = useState('');
  const [pastedImages, setPastedImages] = useState<string[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const pendingRequests = useRef<Map<string, string>>(new Map());
  const [slashMenuIndex, setSlashMenuIndex] = useState(0);
  const [atMenuIndex, setAtMenuIndex] = useState(0);
  const [hashMenuIndex, setHashMenuIndex] = useState(0);
  const [showAgentDropdown, setShowAgentDropdown] = useState(false);
  const agentDropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [mentionedFiles, setMentionedFiles] = useState<string[]>([]);
  const [selectedMcpTools, setSelectedMcpTools] = useState<string[]>([]);

  // Input history navigation (Up/Down arrow like shell)
  const [historyIndex, setHistoryIndex] = useState(-1);
  const historyDraft = useRef('');
  const userMessages = useMemo(
    () => messages.filter(m => m.role === 'user').map(m => {
      const textBlock = m.blocks.find(b => b.type === 'text');
      return textBlock ? (textBlock as Extract<MessageBlock, { type: 'text' }>).content : '';
    }),
    [messages]
  );

  // Slash command menu: compute filtered items
  const slashQuery = inputValue.startsWith('/') ? inputValue.slice(1).toLowerCase() : null;
  const slashItems = useMemo(() => {
    if (slashQuery === null) return [];
    const items: { type: 'agent' | 'skill' | 'command'; name: string; description?: string }[] = [];
    for (const agent of agents) {
      items.push({ type: 'agent', name: agent.name, description: agent.description });
    }
    for (const skill of skills) {
      items.push({ type: 'skill', name: skill.name, description: skill.description });
    }
    for (const cmd of commands) {
      items.push({ type: 'command', name: cmd.name, description: cmd.description });
    }
    if (!slashQuery) return items;
    return items.filter(item =>
      item.name.toLowerCase().includes(slashQuery) ||
      (item.description && item.description.toLowerCase().includes(slashQuery))
    );
  }, [slashQuery, agents, skills, commands]);

  const showSlashMenu = slashQuery !== null && slashItems.length > 0;

  // @ file mention menu: detect @query at end of input
  const atMatch = inputValue.match(/@([^\s]*)$/);
  const atQuery = atMatch ? atMatch[1].toLowerCase() : null;

  const atItems = useMemo(() => {
    if (atQuery === null) return [];
    if (!projectFilesLoaded) return [];
    const q = atQuery;
    if (!q) return projectFiles.slice(0, 10);
    // Score: filename-only match > full path match; prefix > contains
    const scored: { path: string; score: number }[] = [];
    for (const f of projectFiles) {
      const lower = f.toLowerCase();
      const fileName = lower.split(/[\\/]/).pop() || lower;
      if (fileName.startsWith(q)) {
        scored.push({ path: f, score: 3 });
      } else if (lower.startsWith(q)) {
        scored.push({ path: f, score: 2 });
      } else if (fileName.includes(q)) {
        scored.push({ path: f, score: 1 });
      } else if (lower.includes(q)) {
        scored.push({ path: f, score: 0 });
      }
    }
    scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    return scored.slice(0, 10).map(s => s.path);
  }, [atQuery, projectFiles, projectFilesLoaded]);

  const showAtMenu = atQuery !== null && atItems.length > 0;

  // # MCP tool menu: detect #query at end of input
  const hashMatch = inputValue.match(/#([^\s]*)$/);
  const hashQuery = hashMatch ? hashMatch[1].toLowerCase() : null;

  const hashItems = useMemo(() => {
    if (hashQuery === null) return [];
    const items: { serverName: string; toolName: string; label: string }[] = [];
    for (const server of settings.mcpServers) {
      if (server.tools.length === 1 && server.tools[0] === '*') {
        items.push({ serverName: server.name, toolName: '*', label: `${server.name} (all tools)` });
      } else {
        for (const tool of server.tools) {
          items.push({ serverName: server.name, toolName: tool, label: `${server.name}/${tool}` });
        }
      }
    }
    if (!hashQuery) return items;
    return items.filter(item =>
      item.label.toLowerCase().includes(hashQuery) ||
      item.toolName.toLowerCase().includes(hashQuery)
    );
  }, [hashQuery, settings.mcpServers]);

  const showHashMenu = hashQuery !== null && hashItems.length > 0;

  // Fetch project files on first @ keystroke
  useEffect(() => {
    if (atQuery !== null && !projectFilesLoaded && isInitialized) {
      listFiles().then(reqId => {
        pendingRequests.current.set(reqId, 'list_files');
      }).catch(err => console.error('[ChatView] Failed to list files:', err));
    }
  }, [atQuery !== null, projectFilesLoaded, isInitialized]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, currentBlocks]);

  // Close agent dropdown on click outside
  useEffect(() => {
    if (!showAgentDropdown) return;
    const handler = (e: MouseEvent) => {
      if (agentDropdownRef.current && !agentDropdownRef.current.contains(e.target as Node)) {
        setShowAgentDropdown(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showAgentDropdown]);

  // Listen for sidecar messages
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    const setupListener = async () => {
      const fn = await listenSidecarMessages((message: IPCMessage) => {
        if (cancelled) return;
        if (message.type === 'response') {
          // Only handle requests tracked by ChatView's local ref
          // (Zustand-tracked requests are handled by SidecarResponseHandler)
          const requestType = pendingRequests.current.get(message.id);
          if (!requestType) return;
          // Detect initialize response by shape (may come from Sidebar or ChatView)
          const isInitResponse = requestType === 'initialize' ||
            (message.result && message.result.success && Array.isArray(message.result.agents));
          if (isInitResponse && message.result) {
            // Use atomic store action to update all init state in one set() call
            useChatStore.getState().handleInitResponse(message.result);
            // If already authenticated, fetch models
            if (message.result.auth?.isAuthenticated) {
              getModels().then((reqId) => {
                pendingRequests.current.set(reqId, 'get_models');
              }).catch(err => console.error('[ChatView] Failed to request models:', err));
            }
          }
          // Handle get_models response
          if (requestType === 'get_models' && Array.isArray(message.result)) {
            useChatStore.getState().setAvailableModels(message.result);
          }
          // Handle fetch_registries response (array of marketplace plugins)
          if (requestType === 'fetch_registries' && Array.isArray(message.result)) {
            const store = useChatStore.getState();
            store.setMarketplacePlugins(message.result);
            store.setMarketplaceLoading(false);
          }
          // Handle download_plugin response
          if (requestType === 'download_plugin' && message.result?.success) {
            const store = useChatStore.getState();
            const pluginName = message.result.pluginName;
            const marketplace = message.result.marketplace;
            if (pluginName && marketplace) {
              store.setPluginInstallStatus(`${pluginName}@${marketplace}`, 'installed');
            }
            // Refresh agent/skill/command lists after install
            listAgents().then(reqId => pendingRequests.current.set(reqId, 'list_agents')).catch(() => {});
            listSkills().then(reqId => pendingRequests.current.set(reqId, 'list_skills')).catch(() => {});
            listCommands().then(reqId => pendingRequests.current.set(reqId, 'list_commands')).catch(() => {});
          }
          // Handle remove_plugin response
          if (requestType === 'remove_plugin' && message.result?.success) {
            const store = useChatStore.getState();
            const pluginName = message.result.pluginName;
            const marketplace = message.result.marketplace;
            if (pluginName && marketplace) {
              store.setPluginInstallStatus(`${pluginName}@${marketplace}`, 'idle');
            }
            listAgents().then(reqId => pendingRequests.current.set(reqId, 'list_agents')).catch(() => {});
            listSkills().then(reqId => pendingRequests.current.set(reqId, 'list_skills')).catch(() => {});
            listCommands().then(reqId => pendingRequests.current.set(reqId, 'list_commands')).catch(() => {});
          }
          // Handle list_agents response
          if (requestType === 'list_agents' && Array.isArray(message.result)) {
            useChatStore.getState().setAgents(message.result);
          }
          // Handle list_skills response
          if (requestType === 'list_skills' && Array.isArray(message.result)) {
            useChatStore.getState().setSkills(message.result);
          }
          // Handle list_commands response
          if (requestType === 'list_commands' && Array.isArray(message.result)) {
            useChatStore.getState().setCommands(message.result);
          }
          // Handle list_files response
          if (requestType === 'list_files' && Array.isArray(message.result)) {
            useChatStore.getState().setProjectFiles(message.result);
          }
          // Handle undo_changes response
          if (requestType === 'undo_changes' && message.result?.success) {
            console.log('[ChatView] Undo completed, restored files:', message.result.restoredFiles);
          }
          // Handle load_settings response (merge settings.json into store)
          if (requestType === 'load_settings' && message.result && typeof message.result === 'object') {
            const store = useChatStore.getState();
            if (message.result.marketplaceSources) {
              store.updateSettings({ marketplaceSources: message.result.marketplaceSources });
            }
          }
          // Handle login response (login also returns { success, message })
          if (message.result && message.result.success && !isInitResponse && requestType !== 'download_plugin' && requestType !== 'remove_plugin') {
            // Could be a login response — check if the store isn't logged in yet
            const store = useChatStore.getState();
            if (!store.loginStatus.loggedIn && store.isInitialized) {
              store.setLoginStatus({ loggedIn: true });
              getModels().then((reqId) => {
                pendingRequests.current.set(reqId, 'get_models');
              }).catch(err => console.error('[ChatView] Failed to request models:', err));
            }
          }
          pendingRequests.current.delete(message.id);
          useChatStore.getState().clearRequest(message.id);
        }
        if (message.type === 'event') {
          handleCopilotEvent(message);
        }
      });
      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    };

    setupListener();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Load settings.json on mount and merge with localStorage cache
  useEffect(() => {
    loadSettings()
      .then((reqId) => pendingRequests.current.set(reqId, 'load_settings'))
      .catch(() => {});
  }, []);

  // Auto-connect on startup if saved credentials exist (must wait for Zustand persist hydration)
  useEffect(() => {
    const doAutoConnect = () => {
      const store = useChatStore.getState();
      if (!store.isInitialized) {
        const { settings, loginStatus, currentThreadId } = store;
        const hasCredentials = settings.githubToken || loginStatus.loggedIn;
        if (hasCredentials) {
          // Ensure a thread exists for auto-connect
          if (!currentThreadId) {
            store.createThread(settings.projectPath);
          }
          // Use the current thread's projectPath, falling back to settings default
          const currentThread = store.threads.find(t => t.id === store.currentThreadId);
          const projectPath = currentThread?.projectPath || settings.projectPath;
          initializeCopilot(
            projectPath,
            settings.githubToken || undefined,
            settings.agentDirs.length > 0 ? settings.agentDirs : undefined,
            settings.skillDirs.length > 0 ? settings.skillDirs : undefined,
            buildMCPServersConfig(settings.mcpServers),
          ).then(reqId => {
            pendingRequests.current.set(reqId, 'initialize');
          }).catch(err => console.error('[ChatView] Auto-connect failed:', err));
        }
      }
    };

    if (useChatStore.persist.hasHydrated()) {
      doAutoConnect();
    } else {
      const unsub = useChatStore.persist.onFinishHydration(() => {
        doAutoConnect();
      });
      return () => unsub();
    }
  }, []);

  const handleCopilotEvent = (message: IPCMessage) => {
    if (message.method !== 'copilot.event') return;
    const event = message.params;
    const store = useChatStore.getState();

    switch (event.type) {
      case 'assistant.message_delta':
        store.appendTextDelta(event.data.deltaContent || '');
        break;
      case 'assistant.message':
        // Ignore: this is the full accumulated content, already received via deltas
        break;
      case 'tool.call':
        store.addToolCallBlock(event.data.toolName, event.data.arguments);
        break;
      case 'tool.result':
        store.updateToolCallResult(event.data.toolName, event.data.success !== false, event.data.result);
        break;
      case 'file.change':
        store.addFileChangeBlock(event.data.filePath, event.data.changeType, event.data.diff);
        break;
      case 'assistant.turn_end':
        store.addTurnEndBlock(event.data.turnCount);
        break;
      case 'session.idle':
        store.finalizeAssistantMessage();
        store.setLoading(false);
        break;
      case 'session.error':
        console.error('[ChatView] Session error:', event.data);
        store.finalizeAssistantMessage();
        store.setLoading(false);
        break;
      case 'login.output':
        store.setLoginInProgress(true);
        store.appendLoginOutput(event.data.text);
        break;
      case 'login.done':
        store.setLoginInProgress(false);
        if (event.data.success) {
          store.setLoginStatus({ loggedIn: true });
          // Fetch available models after successful login
          getModels().then((requestId) => {
            pendingRequests.current.set(requestId, 'get_models');
          }).catch(err => console.error('[ChatView] Failed to request models:', err));
        }
        break;
    }
  };

  const handleInitialize = async () => {
    try {
      const store = useChatStore.getState();
      const { settings } = store;
      // Ensure a thread exists
      if (!store.currentThreadId) {
        store.createThread(settings.projectPath);
      }
      // Use the current thread's projectPath, falling back to settings default
      const currentThread = store.threads.find(t => t.id === store.currentThreadId);
      const projectPath = currentThread?.projectPath || settings.projectPath;
      const requestId = await initializeCopilot(
        projectPath,
        settings.githubToken || undefined,
        settings.agentDirs.length > 0 ? settings.agentDirs : undefined,
        settings.skillDirs.length > 0 ? settings.skillDirs : undefined,
        buildMCPServersConfig(settings.mcpServers),
      );
      pendingRequests.current.set(requestId, 'initialize');
    } catch (error) {
      console.error('[ChatView] Initialize failed:', error);
    }
  };

  const handleSend = async () => {
    if (!inputValue.trim() && mentionedFiles.length === 0 && pastedImages.length === 0 && selectedMcpTools.length === 0) return;
    if (!isInitialized) { handleInitialize(); return; }

    // If currently loading, interrupt the ongoing task and keep partial results
    if (isLoading) {
      useChatStore.getState().finalizeAssistantMessage();
      try {
        await cancelMessage();
      } catch (err) {
        console.error('[ChatView] Cancel during interrupt:', err);
      }
    }

    // Build prompt for Copilot with absolute paths
    let prompt = inputValue;
    if (mentionedFiles.length > 0) {
      const absPaths = mentionedFiles.map(f => `${activeProjectPath}/${f}`);
      prompt = `Referenced files:\n${absPaths.map(p => `- ${p}`).join('\n')}\n\n${prompt}`;
    }
    if (selectedMcpTools.length > 0) {
      prompt = `Please use the following MCP tool(s) to help with this task:\n${selectedMcpTools.map(t => `- ${t}`).join('\n')}\n\n${prompt}`;
    }

    // Build blocks for message display
    const blocks: MessageBlock[] = [
      ...mentionedFiles.map(f => ({ type: 'file_mention' as const, filePath: f })),
      ...selectedMcpTools.map(t => ({ type: 'tool_mention' as const, toolLabel: t })),
      ...pastedImages.map(url => ({ type: 'image' as const, dataUrl: url })),
      { type: 'text' as const, content: inputValue },
    ];

    const imagesToSend = pastedImages.length > 0 ? [...pastedImages] : undefined;
    setInputValue('');
    setMentionedFiles([]);
    setSelectedMcpTools([]);
    setPastedImages([]);
    addUserMessage(blocks);

    try {
      const config = {
        ...sessionConfig,
        ...(currentAgent ? { agent: currentAgent } : {}),
      };
      const requestId = await sendMessage(prompt, config, imagesToSend);
      pendingRequests.current.set(requestId, 'send_message');
    } catch (error) {
      console.error('[ChatView] Send failed:', error);
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    try {
      await cancelMessage();
      // Frontend will finalize partial results when session.idle arrives
    } catch (error) {
      console.error('[ChatView] Cancel failed:', error);
      // Force finalize even if cancel IPC failed
      useChatStore.getState().finalizeAssistantMessage();
      setLoading(false);
    }
  };

  const handleUndo = useCallback(async () => {
    try {
      const requestId = await undoChanges();
      pendingRequests.current.set(requestId, 'undo_changes');
      // Remove the user + assistant message pair from the chat
      useChatStore.getState().removeLastRound();
    } catch (error) {
      console.error('[ChatView] Undo failed:', error);
    }
  }, []);

  const handleSlashSelect = (item: { type: 'agent' | 'skill' | 'command'; name: string }) => {
    if (item.type === 'agent') {
      setCurrentAgent(item.name);
      setCurrentSkill(null);
      setCurrentCommand(null);
    } else if (item.type === 'skill') {
      setCurrentSkill(item.name);
      setCurrentAgent(null);
      setCurrentCommand(null);
    } else {
      setCurrentCommand(item.name);
      setCurrentAgent(null);
      setCurrentSkill(null);
    }
    setInputValue('');
    setSlashMenuIndex(0);
    inputRef.current?.focus();
  };

  const handleAtSelect = (filePath: string) => {
    setMentionedFiles(prev => prev.includes(filePath) ? prev : [...prev, filePath]);
    setInputValue(inputValue.replace(/@[^\s]*$/, ''));
    setAtMenuIndex(0);
    inputRef.current?.focus();
  };

  const handleHashSelect = (item: { serverName: string; toolName: string; label: string }) => {
    const key = item.label;
    setSelectedMcpTools(prev => prev.includes(key) ? prev : [...prev, key]);
    setInputValue(inputValue.replace(/#[^\s]*$/, ''));
    setHashMenuIndex(0);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (showSlashMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashMenuIndex(i => (i + 1) % slashItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashMenuIndex(i => (i - 1 + slashItems.length) % slashItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleSlashSelect(slashItems[slashMenuIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setInputValue('');
        setSlashMenuIndex(0);
        return;
      }
    }
    // @ file menu keyboard navigation
    if (showAtMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAtMenuIndex(i => (i + 1) % atItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAtMenuIndex(i => (i - 1 + atItems.length) % atItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleAtSelect(atItems[atMenuIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        // Remove the @query from input
        setInputValue(inputValue.replace(/@[^\s]*$/, ''));
        setAtMenuIndex(0);
        return;
      }
    }
    // # MCP tool menu keyboard navigation
    if (showHashMenu) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHashMenuIndex(i => (i + 1) % hashItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHashMenuIndex(i => (i - 1 + hashItems.length) % hashItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        handleHashSelect(hashItems[hashMenuIndex]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setInputValue(inputValue.replace(/#[^\s]*$/, ''));
        setHashMenuIndex(0);
        return;
      }
    }
    // Input history navigation (Up/Down like shell)
    if (e.key === 'ArrowUp' && !showSlashMenu && !showAtMenu && !showHashMenu) {
      if (inputValue === '' || historyIndex >= 0) {
        e.preventDefault();
        if (historyIndex < 0) {
          historyDraft.current = inputValue;
        }
        const newIndex = Math.min(historyIndex + 1, userMessages.length - 1);
        if (newIndex >= 0 && newIndex < userMessages.length) {
          setHistoryIndex(newIndex);
          setInputValue(userMessages[userMessages.length - 1 - newIndex]);
          // Restore file mentions from history message
          const userMsgs = messages.filter(m => m.role === 'user');
          const histMsg = userMsgs[userMsgs.length - 1 - newIndex];
          const fileMentions = histMsg?.blocks
            .filter(b => b.type === 'file_mention')
            .map(b => (b as Extract<MessageBlock, { type: 'file_mention' }>).filePath) || [];
          setMentionedFiles(fileMentions);
        }
        return;
      }
    }
    if (e.key === 'ArrowDown' && !showSlashMenu && !showAtMenu && !showHashMenu && historyIndex >= 0) {
      e.preventDefault();
      const newIndex = historyIndex - 1;
      if (newIndex < 0) {
        setHistoryIndex(-1);
        setInputValue(historyDraft.current);
        setMentionedFiles([]);
      } else {
        setHistoryIndex(newIndex);
        setInputValue(userMessages[userMessages.length - 1 - newIndex]);
        // Restore file mentions from history message
        const userMsgs = messages.filter(m => m.role === 'user');
        const histMsg = userMsgs[userMsgs.length - 1 - newIndex];
        const fileMentions = histMsg?.blocks
          .filter(b => b.type === 'file_mention')
          .map(b => (b as Extract<MessageBlock, { type: 'file_mention' }>).filePath) || [];
        setMentionedFiles(fileMentions);
      }
      return;
    }
    // Backspace on empty input removes file mention, then mcp tool, then skill/command tag
    if (e.key === 'Backspace' && !inputValue) {
      if (mentionedFiles.length > 0) {
        e.preventDefault();
        setMentionedFiles(prev => prev.slice(0, -1));
        return;
      }
      if (selectedMcpTools.length > 0) {
        e.preventDefault();
        setSelectedMcpTools(prev => prev.slice(0, -1));
        return;
      }
      if (currentSkill || currentCommand) {
        e.preventDefault();
        if (currentSkill) setCurrentSkill(null);
        if (currentCommand) setCurrentCommand(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value);
    setSlashMenuIndex(0);
    setAtMenuIndex(0);
    setHashMenuIndex(0);
    setHistoryIndex(-1);
  };

  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const blob = item.getAsFile();
        if (!blob) continue;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = reader.result as string;
          setPastedImages(prev => [...prev, dataUrl]);
        };
        reader.readAsDataURL(blob);
      }
    }
  }, []);

  const hasContent = messages.length > 0 || currentBlocks.length > 0;

  return (
    <div className="chat-view">
      {/* Top bar: model + project dir */}
      <div className="chat-toolbar">
        <div className="toolbar-group">
          <label className="toolbar-label">Model</label>
          <select
            className="toolbar-select"
            value={sessionConfig.model}
            onChange={(e) => setSessionConfig({ model: e.target.value })}
            disabled={isLoading || availableModels.length === 0}
          >
            {availableModels.length === 0 && (
              <option value={sessionConfig.model}>Login to load models</option>
            )}
            {availableModels.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>

        {isInitialized && (
          <div className="toolbar-group toolbar-project-dir" title={activeProjectPath}>
            <span className="toolbar-dir-icon">/</span>
            <span className="toolbar-dir-path">{activeProjectPath.split(/[\\/]/).pop() || activeProjectPath}</span>
          </div>
        )}

        {isInitialized && (
          <span className="toolbar-status">Connected</span>
        )}
      </div>

      {/* Messages area */}
      <div className="chat-messages">
        {!hasContent && (
          <div className="empty-state">
            <h2>Copilot App</h2>
            <p>Start a conversation with your AI assistant.</p>
            {!isInitialized && (
              <button className="btn-init-large" onClick={handleInitialize}>
                Connect to Copilot
              </button>
            )}
          </div>
        )}

        {messages.map((message, idx) => {
          // Only show undo on the last assistant message
          const isLastAssistant = message.role === 'assistant' &&
            !messages.slice(idx + 1).some(m => m.role === 'assistant');
          return (
            <MessageRenderer
              key={message.id}
              message={message}
              onUndo={isLastAssistant ? handleUndo : undefined}
            />
          );
        })}

        {currentBlocks.length > 0 && (
          <div className="message message-assistant">
            <div className="message-gutter">
              <div className="message-avatar avatar-assistant">AI</div>
            </div>
            <div className="message-body">
              <div className="message-header">
                <span className="message-role">Assistant</span>
                {isLoading && <span className="typing-indicator" />}
              </div>
              <div className="message-blocks">
                {currentBlocks.map((block, i) => (
                  <BlockRenderer key={i} block={block} allBlocks={currentBlocks} index={i} />
                ))}
              </div>
            </div>
          </div>
        )}

        {isLoading && currentBlocks.length === 0 && (
          <div className="message message-assistant">
            <div className="message-gutter">
              <div className="message-avatar avatar-assistant">AI</div>
            </div>
            <div className="message-body">
              <div className="message-header">
                <span className="message-role">Assistant</span>
                <span className="typing-indicator" />
              </div>
              <div className="message-blocks">
                <div className="block-text thinking">
                  Thinking...
                  {taskStartedAt && <ElapsedTimer startedAt={taskStartedAt} />}
                </div>
              </div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="chat-input-container">
        {/* Slash command menu */}
        {showSlashMenu && (
          <div className="slash-menu">
            {slashItems.map((item, i) => (
              <div
                key={`${item.type}-${item.name}`}
                className={`slash-menu-item ${i === slashMenuIndex ? 'slash-menu-item-active' : ''}`}
                onClick={() => handleSlashSelect(item)}
                onMouseEnter={() => setSlashMenuIndex(i)}
              >
                <span className={`slash-menu-badge ${item.type === 'agent' ? 'badge-agent' : item.type === 'skill' ? 'badge-skill' : 'badge-command'}`}>
                  {item.type === 'agent' ? 'Agent' : item.type === 'skill' ? 'Skill' : 'Command'}
                </span>
                <span className="slash-menu-name">{item.name}</span>
                {item.description && (
                  <span className="slash-menu-desc">{item.description}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {/* @ file mention menu */}
        {showAtMenu && (
          <div className="at-menu">
            {atItems.map((filePath, i) => (
              <div
                key={filePath}
                className={`at-menu-item ${i === atMenuIndex ? 'at-menu-item-active' : ''}`}
                onClick={() => handleAtSelect(filePath)}
                onMouseEnter={() => setAtMenuIndex(i)}
              >
                <span className="at-menu-badge">File</span>
                <span className="at-menu-path">{filePath}</span>
              </div>
            ))}
          </div>
        )}
        {/* # MCP tool menu */}
        {showHashMenu && (
          <div className="hash-menu">
            {hashItems.map((item, i) => (
              <div
                key={item.label}
                className={`hash-menu-item ${i === hashMenuIndex ? 'hash-menu-item-active' : ''}`}
                onClick={() => handleHashSelect(item)}
                onMouseEnter={() => setHashMenuIndex(i)}
              >
                <span className="hash-menu-badge">MCP</span>
                <span className="hash-menu-name">{item.label}</span>
              </div>
            ))}
          </div>
        )}
        {/* Pasted image previews */}
        {pastedImages.length > 0 && (
          <div className="pasted-images-preview">
            {pastedImages.map((dataUrl, i) => (
              <div key={i} className="pasted-image-thumb">
                <img src={dataUrl} alt={`Pasted ${i + 1}`} />
                <button
                  className="pasted-image-remove"
                  onClick={() => setPastedImages(prev => prev.filter((_, j) => j !== i))}
                >×</button>
              </div>
            ))}
          </div>
        )}
        <div className="chat-input">
          <div className="agent-dropdown-wrapper" ref={agentDropdownRef}>
            {currentAgent ? (
              <span
                className="input-agent-tag"
                onClick={() => !isLoading && setShowAgentDropdown(!showAgentDropdown)}
              >
                <span className="input-agent-tag-icon">@</span>
                {currentAgent}
                <button
                  className="input-agent-tag-remove"
                  onClick={(e) => { e.stopPropagation(); setCurrentAgent(null); setShowAgentDropdown(false); }}
                >x</button>
              </span>
            ) : (
              <button
                className="agent-picker-btn"
                onClick={() => setShowAgentDropdown(!showAgentDropdown)}
                disabled={isLoading || agents.length === 0}
                title={agents.length === 0 ? 'No agents available' : 'Select agent'}
              >@</button>
            )}
            {showAgentDropdown && agents.length > 0 && (
              <div className="agent-dropdown-menu">
                {currentAgent && (
                  <div
                    className="agent-dropdown-item agent-dropdown-default"
                    onClick={() => { setCurrentAgent(null); setShowAgentDropdown(false); }}
                  >
                    <span className="agent-dropdown-name">Default</span>
                    <span className="agent-dropdown-desc">No agent selected</span>
                  </div>
                )}
                {agents.map((a) => (
                  <div
                    key={a.name}
                    className={`agent-dropdown-item ${currentAgent === a.name ? 'agent-dropdown-item-active' : ''}`}
                    onClick={() => {
                      setCurrentAgent(a.name);
                      setCurrentSkill(null);
                      setCurrentCommand(null);
                      setShowAgentDropdown(false);
                    }}
                  >
                    <span className="agent-dropdown-name">{a.name}</span>
                    {a.description && <span className="agent-dropdown-desc">{a.description}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
          {currentSkill && (
            <span className="input-agent-tag input-skill-tag">
              <span className="input-agent-tag-icon">#</span>
              {currentSkill}
              <button className="input-agent-tag-remove" onClick={() => setCurrentSkill(null)}>x</button>
            </span>
          )}
          {currentCommand && (
            <span className="input-agent-tag input-command-tag">
              <span className="input-agent-tag-icon">/</span>
              {currentCommand}
              <button className="input-agent-tag-remove" onClick={() => setCurrentCommand(null)}>x</button>
            </span>
          )}
          {mentionedFiles.map((f) => (
            <span key={f} className="input-agent-tag input-file-tag">
              <span className="input-agent-tag-icon">@</span>
              {f.split(/[\\/]/).pop()}
              <button
                className="input-agent-tag-remove"
                onClick={() => setMentionedFiles(prev => prev.filter(p => p !== f))}
              >x</button>
            </span>
          ))}
          {selectedMcpTools.map((t) => (
            <span key={t} className="input-agent-tag input-mcp-tag">
              <span className="input-agent-tag-icon">#</span>
              {t}
              <button
                className="input-agent-tag-remove"
                onClick={() => setSelectedMcpTools(prev => prev.filter(p => p !== t))}
              >x</button>
            </span>
          ))}
          <textarea
            ref={inputRef}
            value={inputValue}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={isInitialized ? "Send a message... (type / for agents, skills & commands)" : "Connect to start chatting..."}
            rows={1}
          />
          {isLoading && (
            <button
              onClick={handleCancel}
              className="btn-send btn-cancel"
            >
              Cancel
            </button>
          )}
          <button
            onClick={handleSend}
            disabled={!inputValue.trim() && mentionedFiles.length === 0 && pastedImages.length === 0 && selectedMcpTools.length === 0}
            className="btn-send"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
