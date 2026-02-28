import { useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { useChatStore, buildMCPServersConfig } from '../store/chatStore';
import { initializeCopilot, copilotDisconnect } from '../utils/tauri';
import './NewThreadDialog.css';

export function NewThreadDialog() {
  const {
    showNewThreadDialog,
    setShowNewThreadDialog,
    settings,
    isInitialized,
    setInitialized,
    createThread,
    setAgents,
    setSkills,
    setCommands,
    setSidebarPage,
    trackRequest,
    threads,
    currentThreadId,
  } = useChatStore();

  const [directoryPath, setDirectoryPath] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');

  if (!showNewThreadDialog) return null;

  const handleBrowse = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Select Project Directory',
      });
      if (selected && typeof selected === 'string') {
        setDirectoryPath(selected);
      }
    } catch (err) {
      console.error('[NewThreadDialog] Browse failed:', err);
    }
  };

  const handleStart = async () => {
    setError('');
    setStarting(true);
    try {
      const effectivePath = directoryPath.trim() || settings.projectPath;
      const currentThread = threads.find(t => t.id === currentThreadId);
      const sameDirectory = isInitialized && currentThread?.projectPath === effectivePath;

      if (sameDirectory) {
        // Same directory: just create a new thread, keep the connection
        createThread(effectivePath);
      } else {
        // Different directory: disconnect and reinitialize
        if (isInitialized) {
          try {
            await copilotDisconnect();
          } catch (_) { /* ignore disconnect errors */ }
          setInitialized(false);
          setAgents([]);
          setSkills([]);
          setCommands([]);
        }

        createThread(effectivePath);

        const requestId = await initializeCopilot(
          effectivePath,
          settings.githubToken || undefined,
          settings.agentDirs.length > 0 ? settings.agentDirs : undefined,
          settings.skillDirs.length > 0 ? settings.skillDirs : undefined,
          buildMCPServersConfig(settings.mcpServers),
        );
        trackRequest(requestId, 'initialize');
      }

      // Close dialog and navigate to chat
      setShowNewThreadDialog(false);
      setDirectoryPath('');
      setSidebarPage('chat');
    } catch (err: any) {
      setError(err?.message || 'Failed to start new thread');
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = () => {
    setShowNewThreadDialog(false);
    setDirectoryPath('');
    setError('');
  };

  return (
    <div className="dialog-overlay" onClick={handleCancel}>
      <div className="dialog-panel" onClick={(e) => e.stopPropagation()}>
        <h3 className="dialog-title">New Thread</h3>
        <p className="dialog-desc">
          Choose a project directory for this thread. Agents, skills, and commands
          under this directory will be automatically scanned.
        </p>

        <div className="dialog-field">
          <label className="dialog-label">Project Directory</label>
          <div className="dialog-input-row">
            <input
              type="text"
              className="dialog-input"
              value={directoryPath}
              onChange={(e) => setDirectoryPath(e.target.value)}
              placeholder={settings.projectPath || 'Enter path or URL...'}
              disabled={starting}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleStart();
                if (e.key === 'Escape') handleCancel();
              }}
            />
            <button
              className="dialog-btn dialog-btn-browse"
              onClick={handleBrowse}
              disabled={starting}
            >
              Browse
            </button>
          </div>
          <p className="dialog-hint">
            Leave empty to use the default: {settings.projectPath}
          </p>
        </div>

        {error && <p className="dialog-error">{error}</p>}

        <div className="dialog-actions">
          <button
            className="dialog-btn dialog-btn-cancel"
            onClick={handleCancel}
            disabled={starting}
          >
            Cancel
          </button>
          <button
            className="dialog-btn dialog-btn-primary"
            onClick={handleStart}
            disabled={starting}
          >
            {starting ? 'Starting...' : 'Start'}
          </button>
        </div>
      </div>
    </div>
  );
}
