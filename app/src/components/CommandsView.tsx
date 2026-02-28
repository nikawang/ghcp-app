import { useState, useEffect, useMemo } from 'react';
import { useChatStore } from '../store/chatStore';
import { MarketplacePlugin } from '../types';
import { fetchRegistries, downloadPlugin, removePlugin } from '../utils/tauri';
import './CommandsView.css';
import './Marketplace.css';

export function CommandsView() {
  const {
    isInitialized,
    commands,
    setCurrentCommand,
    setCurrentAgent,
    setCurrentSkill,
    setSidebarPage,
    settings,
    marketplacePlugins,
    marketplaceLoading,
    pluginInstallStatus,
    setPluginInstallStatus,
    setMarketplaceLoading,
    trackRequest,
  } = useChatStore();

  const [search, setSearch] = useState('');

  // Auto-fetch registries on first visit if marketplace sources configured but not loaded yet
  useEffect(() => {
    const sources = settings.marketplaceSources.filter(s => s.enabled);
    if (sources.length > 0 && marketplacePlugins.length === 0 && !marketplaceLoading) {
      setMarketplaceLoading(true);
      fetchRegistries(sources)
        .then(reqId => trackRequest(reqId, 'fetch_registries'))
        .catch(() => setMarketplaceLoading(false));
    }
  }, []);

  const handleRefresh = async () => {
    const sources = settings.marketplaceSources.filter(s => s.enabled);
    if (sources.length === 0) return;
    setMarketplaceLoading(true);
    try {
      const reqId = await fetchRegistries(sources);
      trackRequest(reqId, 'fetch_registries');
    } catch {
      setMarketplaceLoading(false);
    }
  };

  const remoteCommands = useMemo(() => {
    return marketplacePlugins.filter(p =>
      p.pluginTypes.includes('command') && !p.isInstalled
    );
  }, [marketplacePlugins]);

  const filteredLocal = useMemo(() => {
    if (!search) return commands;
    const q = search.toLowerCase();
    return commands.filter(c =>
      c.name.toLowerCase().includes(q) ||
      (c.description && c.description.toLowerCase().includes(q))
    );
  }, [commands, search]);

  const filteredRemote = useMemo(() => {
    if (!search) return remoteCommands;
    const q = search.toLowerCase();
    return remoteCommands.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.description && p.description.toLowerCase().includes(q)) ||
      (p.tags && p.tags.some(t => t.toLowerCase().includes(q)))
    );
  }, [remoteCommands, search]);

  const handleSelectCommand = (commandName: string) => {
    setCurrentCommand(commandName);
    setCurrentAgent(null);
    setCurrentSkill(null);
    setSidebarPage('chat');
  };

  const handleDownload = async (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    setPluginInstallStatus(pluginId, 'downloading');
    try {
      const reqId = await downloadPlugin(plugin.marketplace, plugin.name, plugin.version || 'latest');
      trackRequest(reqId, 'download_plugin');
    } catch (err) {
      console.error('[CommandsView] Download failed:', err);
      setPluginInstallStatus(pluginId, 'error');
    }
  };

  const handleRemove = async (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    try {
      const reqId = await removePlugin(plugin.marketplace, plugin.name, plugin.version || 'latest');
      trackRequest(reqId, 'remove_plugin');
      setPluginInstallStatus(pluginId, 'idle');
    } catch (err) {
      console.error('[CommandsView] Remove failed:', err);
    }
  };

  const getStatus = (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    return pluginInstallStatus[pluginId] || 'idle';
  };

  return (
    <div className="commands-view">
      <div className="commands-header">
        <h2>Commands</h2>
        <p className="commands-subtitle">
          Click a command to use it in the current chat
        </p>
      </div>

      <div className="commands-content">
        {(commands.length > 0 || remoteCommands.length > 0 || settings.marketplaceSources.length > 0) && (
          <div className="mp-search">
            <input
              className="mp-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search commands..."
            />
            {settings.marketplaceSources.length > 0 && (
              <button
                className="discover-refresh-btn"
                onClick={handleRefresh}
                disabled={marketplaceLoading}
              >
                {marketplaceLoading ? 'Loading...' : 'Refresh'}
              </button>
            )}
          </div>
        )}

        {!isInitialized && remoteCommands.length === 0 && (
          <div className="commands-empty">
            Connect to Copilot to discover project commands.
          </div>
        )}

        {filteredLocal.length > 0 && (
          <div className="commands-section">
            <h3 className="section-label">Installed ({filteredLocal.length})</h3>
            <div className="mp-grid">
              {filteredLocal.map((cmd) => (
                <div
                  key={cmd.name}
                  className="command-card command-card-clickable"
                  onClick={() => handleSelectCommand(cmd.name)}
                >
                  <div className="command-card-header">
                    <span className="skill-badge badge-command">Command</span>
                    <h4 className="skill-name">/{cmd.name}</h4>
                    <span className="command-apply">Use</span>
                  </div>
                  {cmd.description && (
                    <p className="skill-description">{cmd.description}</p>
                  )}
                  {cmd.argumentHint && (
                    <div className="command-meta">
                      <span className="command-arg-hint">{cmd.argumentHint}</span>
                    </div>
                  )}
                  {cmd.allowedTools && cmd.allowedTools.length > 0 && (
                    <div className="skill-tools">
                      {cmd.allowedTools.map((tool) => (
                        <span key={tool} className="tool-tag">{tool}</span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {marketplaceLoading && (
          <div className="mp-loading">Loading marketplace registries...</div>
        )}

        {filteredRemote.length > 0 && (
          <div className="commands-section">
            <h3 className="mp-section-label">Available from Marketplace ({filteredRemote.length})</h3>
            <div className="mp-grid">
              {filteredRemote.map((plugin) => {
                const status = getStatus(plugin);
                return (
                  <div
                    key={`${plugin.marketplace}-${plugin.name}`}
                    className="command-card mp-card--remote"
                  >
                    <div className="command-card-header">
                      <span className="skill-badge badge-command">Command</span>
                      <h4 className="skill-name">{plugin.name}</h4>
                      {plugin.version && <span className="mp-version">v{plugin.version}</span>}
                      {status === 'downloading' ? (
                        <button className="mp-download-btn mp-download-btn--downloading" disabled>
                          Downloading...
                        </button>
                      ) : status === 'installed' ? (
                        <button className="mp-remove-btn" onClick={() => handleRemove(plugin)}>
                          Remove
                        </button>
                      ) : (
                        <button className="mp-download-btn" onClick={() => handleDownload(plugin)}>
                          Download
                        </button>
                      )}
                    </div>
                    {plugin.description && (
                      <p className="skill-description">{plugin.description}</p>
                    )}
                    {plugin.category && (
                      <span className="mp-category">{plugin.category}</span>
                    )}
                    {plugin.tags && plugin.tags.length > 0 && (
                      <div className="mp-tags">
                        {plugin.tags.map(tag => (
                          <span key={tag} className="mp-tag">{tag}</span>
                        ))}
                      </div>
                    )}
                    {plugin.author && (
                      <div className="mp-author">by {plugin.author.name}</div>
                    )}
                    <div className="mp-marketplace-source">{plugin.marketplace}</div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isInitialized && commands.length === 0 && remoteCommands.length === 0 && (
          <div className="commands-empty">
            No commands found in this project.
            <br />
            Add command files to <code>commands/</code> or <code>.claude/commands/</code>.
          </div>
        )}
      </div>
    </div>
  );
}
