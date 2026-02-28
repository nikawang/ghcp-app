import { useEffect } from 'react';
import { useChatStore, buildMCPServersConfig } from '../store/chatStore';
import { listenSidecarMessages, listAgents, listSkills, listCommands, getModels, initializeCopilot, loadSettings } from '../utils/tauri';

/**
 * Always-mounted component that listens for sidecar response messages.
 * Handles responses that should work regardless of which page is currently shown
 * (e.g., fetch_registries, download_plugin, list_agents, list_skills, etc.)
 *
 * Also triggers auto-connect when the sidecar becomes ready.
 * ChatView still has its own listener for streaming events (type === 'event').
 */

/** Auto-connect: initialize Copilot SDK as soon as sidecar is ready and credentials exist */
function doAutoConnect() {
  const store = useChatStore.getState();
  if (store.isInitialized) {
    console.log('[AutoConnect] Already initialized, skipping');
    return;
  }
  const { settings, loginStatus } = store;
  const hasCredentials = settings.githubToken || loginStatus.loggedIn;
  console.log('[AutoConnect] hasCredentials:', hasCredentials, 'loggedIn:', loginStatus.loggedIn, 'token:', !!settings.githubToken);
  if (!hasCredentials) {
    console.log('[AutoConnect] No saved credentials, skipping auto-connect');
    return;
  }
  // Ensure a thread exists
  if (!store.currentThreadId) {
    store.createThread(settings.projectPath);
  }
  const currentThread = store.threads.find(t => t.id === store.currentThreadId);
  const projectPath = currentThread?.projectPath || settings.projectPath;
  console.log('[AutoConnect] Auto-connecting with path:', projectPath);
  initializeCopilot(
    projectPath,
    settings.githubToken || undefined,
    settings.agentDirs.length > 0 ? settings.agentDirs : undefined,
    settings.skillDirs.length > 0 ? settings.skillDirs : undefined,
    buildMCPServersConfig(settings.mcpServers),
  ).then(reqId => {
    useChatStore.getState().trackRequest(reqId, 'initialize');
    console.log('[AutoConnect] initializeCopilot sent, reqId:', reqId);
  }).catch(err => console.error('[AutoConnect] initializeCopilot failed:', err));
}

function tryAutoConnect() {
  if (useChatStore.persist.hasHydrated()) {
    doAutoConnect();
  } else {
    useChatStore.persist.onFinishHydration(() => {
      doAutoConnect();
    });
  }
}

export function SidecarResponseHandler() {
  // Load settings and trigger auto-connect on mount.
  // The sidecar is spawned during Rust setup() before the webview loads,
  // so by the time React mounts, the sidecar is already ready.
  // We cannot rely on catching the sidecar.ready event because it fires
  // before the frontend listener is registered.
  useEffect(() => {
    loadSettings()
      .then(reqId => useChatStore.getState().trackRequest(reqId, 'load_settings'))
      .catch(() => {});

    // Auto-connect immediately on mount (sidecar is already running)
    // Try immediately, and also after a short delay in case hydration
    // or sidecar readiness needs a moment
    tryAutoConnect();
    const retryTimer = setTimeout(() => {
      if (!useChatStore.getState().isInitialized) {
        console.log('[AutoConnect] Retry after 1.5s...');
        doAutoConnect();
      }
    }, 1500);
    return () => clearTimeout(retryTimer);
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    const setup = async () => {
      const fn = await listenSidecarMessages((message) => {
        if (cancelled) return;

        // Listen for sidecar.ready event to trigger auto-connect
        if (message.type === 'event' && message.method === 'sidecar.ready') {
          console.log('[SidecarResponseHandler] Sidecar ready, triggering auto-connect');
          tryAutoConnect();
          return;
        }

        if (message.type !== 'response') return;

        const store = useChatStore.getState();
        const requestType = store.pendingRequests[message.id];

        // Detect initialize response by shape (Sidebar may not track the request ID)
        const isInitByShape = !requestType &&
          message.result?.success && Array.isArray(message.result?.agents);

        if (!requestType && !isInitByShape) return;

        // Initialize response (by tracked type or by shape detection)
        if (requestType === 'initialize' || isInitByShape) {
          if (message.result?.success) {
            store.handleInitResponse(message.result);
            if (message.result.auth?.isAuthenticated) {
              getModels()
                .then(reqId => store.trackRequest(reqId, 'get_models'))
                .catch(err => console.error('[SidecarResponseHandler] Failed to request models:', err));
            }
          }
        }

        // Models response
        if (requestType === 'get_models' && Array.isArray(message.result)) {
          store.setAvailableModels(message.result);
        }

        // Marketplace: fetch_registries
        if (requestType === 'fetch_registries' && Array.isArray(message.result)) {
          store.setMarketplacePlugins(message.result);
          store.setMarketplaceLoading(false);
        }

        // Marketplace: download_plugin
        if (requestType === 'download_plugin' && message.result?.success) {
          const { pluginName, marketplace } = message.result;
          if (pluginName && marketplace) {
            store.setPluginInstallStatus(`${pluginName}@${marketplace}`, 'installed');
          }
          listAgents().then(reqId => store.trackRequest(reqId, 'list_agents')).catch(() => {});
          listSkills().then(reqId => store.trackRequest(reqId, 'list_skills')).catch(() => {});
          listCommands().then(reqId => store.trackRequest(reqId, 'list_commands')).catch(() => {});
        }

        // Marketplace: remove_plugin
        if (requestType === 'remove_plugin' && message.result?.success) {
          const { pluginName, marketplace } = message.result;
          if (pluginName && marketplace) {
            store.setPluginInstallStatus(`${pluginName}@${marketplace}`, 'idle');
          }
          listAgents().then(reqId => store.trackRequest(reqId, 'list_agents')).catch(() => {});
          listSkills().then(reqId => store.trackRequest(reqId, 'list_skills')).catch(() => {});
          listCommands().then(reqId => store.trackRequest(reqId, 'list_commands')).catch(() => {});
        }

        // List responses
        if (requestType === 'list_agents' && Array.isArray(message.result)) {
          store.setAgents(message.result);
        }
        if (requestType === 'list_skills' && Array.isArray(message.result)) {
          store.setSkills(message.result);
        }
        if (requestType === 'list_commands' && Array.isArray(message.result)) {
          store.setCommands(message.result);
        }
        if (requestType === 'list_files' && Array.isArray(message.result)) {
          store.setProjectFiles(message.result);
        }

        // Load settings response
        if (requestType === 'load_settings' && message.result && typeof message.result === 'object') {
          if (message.result.marketplaceSources) {
            store.updateSettings({ marketplaceSources: message.result.marketplaceSources });
          }
        }

        // Undo response
        if (requestType === 'undo_changes' && message.result?.success) {
          console.log('[SidecarResponseHandler] Undo completed, restored files:', message.result.restoredFiles);
        }

        // Login response (generic success that isn't initialize/download/remove)
        const isInitResponse = requestType === 'initialize' || isInitByShape;
        if (message.result?.success && !isInitResponse &&
            requestType !== 'download_plugin' && requestType !== 'remove_plugin') {
          if (!store.loginStatus.loggedIn && store.isInitialized) {
            store.setLoginStatus({ loggedIn: true });
            getModels()
              .then(reqId => store.trackRequest(reqId, 'get_models'))
              .catch(err => console.error('[SidecarResponseHandler] Failed to request models:', err));
          }
        }

        store.clearRequest(message.id);
      });

      if (cancelled) { fn(); } else { unlisten = fn; }
    };

    setup();
    return () => {
      cancelled = true;
      if (unlisten) unlisten();
    };
  }, []);

  return null; // renders nothing
}
