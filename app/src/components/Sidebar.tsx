import { useState } from 'react';
import { useChatStore, buildMCPServersConfig } from '../store/chatStore';
import { initializeCopilot, copilotLogin, copilotLogout, copilotDisconnect, openFileInEditor } from '../utils/tauri';
import { SidebarPage } from '../types';
import './Sidebar.css';

export function Sidebar() {
  const {
    sidebarPage,
    setSidebarPage,
    isInitialized,
    setInitialized,
    loginStatus,
    setLoginStatus,
    setAgents,
    fileChanges,
    loginOutput,
    loginInProgress,
    clearLoginOutput,
    settings,
    updateSettings,
    setShowNewThreadDialog,
    threads,
    currentThreadId,
    switchThread,
    deleteThread,
  } = useChatStore();

  const [showTokenInput, setShowTokenInput] = useState(false);
  const [tokenValue, setTokenValue] = useState('');
  const [tokenError, setTokenError] = useState('');
  const [connecting, setConnecting] = useState(false);

  const handleConnect = async () => {
    // If we already have a saved token, reconnect directly without prompting
    if (settings.githubToken) {
      setConnecting(true);
      try {
        await initializeCopilot(
          settings.projectPath,
          settings.githubToken,
          settings.agentDirs.length > 0 ? settings.agentDirs : undefined,
          settings.skillDirs.length > 0 ? settings.skillDirs : undefined,
          buildMCPServersConfig(settings.mcpServers),
        );
      } catch (error: any) {
        console.error('[Sidebar] Reconnect failed, showing token input:', error);
        setShowTokenInput(true);
        setTokenError(error?.message || 'Reconnect failed — enter a new token');
      } finally {
        setConnecting(false);
      }
      return;
    }
    // No saved token — show token input dialog
    setShowTokenInput(true);
    setTokenError('');
  };

  const handleTokenSubmit = async () => {
    if (!tokenValue.trim()) {
      setTokenError('Please enter a GitHub Token');
      return;
    }
    setTokenError('');
    setConnecting(true);
    try {
      await initializeCopilot(
        settings.projectPath,
        tokenValue.trim(),
        settings.agentDirs.length > 0 ? settings.agentDirs : undefined,
        settings.skillDirs.length > 0 ? settings.skillDirs : undefined,
        buildMCPServersConfig(settings.mcpServers),
      );
      updateSettings({ githubToken: tokenValue.trim() });
      setShowTokenInput(false);
      setTokenValue('');
    } catch (error: any) {
      setTokenError(error?.message || 'Connection failed');
    } finally {
      setConnecting(false);
    }
  };

  const handleTokenCancel = () => {
    setShowTokenInput(false);
    setTokenValue('');
    setTokenError('');
  };

  const handleLogin = async () => {
    try {
      await copilotLogin();
    } catch (error) {
      console.error('[Sidebar] Login failed:', error);
    }
  };

  const handleLogout = async () => {
    try {
      await copilotLogout();
      setLoginStatus({ loggedIn: false });
    } catch (error) {
      console.error('[Sidebar] Logout failed:', error);
    }
  };

  const handleDisconnect = async () => {
    try {
      await copilotDisconnect();
      setInitialized(false);
      setAgents([]);
      updateSettings({ githubToken: undefined });
    } catch (error) {
      console.error('[Sidebar] Disconnect failed:', error);
    }
  };

  const navItems: { page: SidebarPage; label: string; icon: string }[] = [
    { page: 'chat', label: 'New Thread', icon: '+' },
    { page: 'agents', label: 'Agents', icon: '@' },
    { page: 'skills', label: 'Skills', icon: '#' },
    { page: 'commands', label: 'Commands', icon: '/' },
    { page: 'mcp', label: 'MCP', icon: 'M' },
    { page: 'automations', label: 'Automations', icon: 'A' },
    { page: 'discover', label: 'Discover', icon: 'D' },
    { page: 'settings', label: 'Settings', icon: '\u2699' },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <h1 className="sidebar-title">Copilot App</h1>
        <div className="sidebar-status">
          {isInitialized ? (
            <span className="status-dot status-connected" title="Connected" />
          ) : (
            <span className="status-dot status-disconnected" title="Disconnected" />
          )}
        </div>
      </div>

      <nav className="sidebar-nav">
        {navItems.map(({ page, label, icon }) => (
          <button
            key={page}
            className={`nav-item ${sidebarPage === page ? 'nav-item-active' : ''}`}
            onClick={() => {
              if (page === 'chat') {
                setShowNewThreadDialog(true);
              } else {
                setSidebarPage(page);
              }
            }}
          >
            <span className="nav-icon">{icon}</span>
            <span className="nav-label">{label}</span>
          </button>
        ))}
      </nav>

      <div className="sidebar-section">
        <h3 className="section-title">Threads</h3>
        <div className="thread-list">
          {threads.map((thread) => (
            <div
              key={thread.id}
              className={`thread-item ${thread.id === currentThreadId ? 'thread-item-active' : ''}`}
              onClick={() => switchThread(thread.id)}
              title={thread.projectPath}
            >
              <span className="thread-name">{thread.title}</span>
              <button
                className="thread-delete-btn"
                onClick={(e) => { e.stopPropagation(); deleteThread(thread.id); }}
                title="Delete thread"
              >x</button>
            </div>
          ))}
          {threads.length === 0 && (
            <div className="thread-item thread-empty">No threads yet</div>
          )}
        </div>
      </div>

      {fileChanges.length > 0 && (
        <div className="sidebar-section sidebar-file-changes">
          <h3 className="section-title">File Changes ({fileChanges.length})</h3>
          <div className="file-changes-list">
            {fileChanges.map((change) => {
              const fileName = change.filePath.split(/[\\/]/).pop() || change.filePath;
              return (
                <div
                  key={change.filePath}
                  className="file-change-item"
                  onClick={() => openFileInEditor(change.filePath)}
                  title={change.filePath}
                >
                  <span className={`fc-icon fc-${change.changeType}`}>
                    {change.changeType === 'create' ? '+' : change.changeType === 'delete' ? '-' : '~'}
                  </span>
                  <span className="fc-name">{fileName}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Login output dialog (device code from copilot login) */}
      {(loginInProgress || loginOutput.length > 0) && (
        <div className="sidebar-section sidebar-login-output">
          <div className="login-output-header">
            <h3 className="section-title">
              {loginInProgress ? 'Login In Progress...' : 'Login Output'}
            </h3>
            {!loginInProgress && (
              <button className="login-output-close" onClick={clearLoginOutput}>x</button>
            )}
          </div>
          <div className="login-output-body">
            {loginOutput.map((line, i) => (
              <p key={i} className="login-output-line">{line}</p>
            ))}
            {loginInProgress && <span className="login-spinner" />}
          </div>
        </div>
      )}

      {/* Token input dialog */}
      {showTokenInput && (
        <div className="sidebar-section sidebar-token-input">
          <h3 className="section-title">GitHub Token</h3>
          <div className="token-input-body">
            <input
              type="password"
              className="token-input-field"
              placeholder="ghp_xxxx or github_pat_xxxx"
              value={tokenValue}
              onChange={(e) => setTokenValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleTokenSubmit();
                if (e.key === 'Escape') handleTokenCancel();
              }}
              disabled={connecting}
              autoFocus
            />
            {tokenError && <p className="token-error">{tokenError}</p>}
            <div className="token-input-actions">
              <button
                className="sidebar-btn btn-connect"
                onClick={handleTokenSubmit}
                disabled={connecting || !tokenValue.trim()}
              >
                {connecting ? 'Connecting...' : 'Connect'}
              </button>
              <button
                className="sidebar-btn"
                onClick={handleTokenCancel}
                disabled={connecting}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="sidebar-footer">
        {!isInitialized && !showTokenInput && (
          <button className="sidebar-btn btn-connect" onClick={handleConnect} disabled={connecting}>
            {connecting ? 'Connecting...' : settings.githubToken ? 'Reconnect' : 'Enter Token'}
          </button>
        )}
        {isInitialized && (
          <button className="sidebar-btn btn-disconnect" onClick={handleDisconnect}>
            Disconnect
          </button>
        )}
        {!loginStatus.loggedIn ? (
          <button className="sidebar-btn btn-login" onClick={handleLogin}>
            Login (OAuth)
          </button>
        ) : (
          <button className="sidebar-btn btn-logout" onClick={handleLogout}>
            Logout ({loginStatus.username || 'User'})
          </button>
        )}
      </div>
    </aside>
  );
}
