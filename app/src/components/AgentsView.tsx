import { useState, useEffect, useMemo } from 'react';
import { useChatStore } from '../store/chatStore';
import { MarketplacePlugin } from '../types';
import { fetchRegistries, downloadPlugin, removePlugin } from '../utils/tauri';
import './SkillsView.css';
import './Marketplace.css';

export function AgentsView() {
  const {
    isInitialized,
    agents,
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

  const remoteAgents = useMemo(() => {
    return marketplacePlugins.filter(p =>
      p.pluginTypes.includes('agent') && !p.isInstalled
    );
  }, [marketplacePlugins]);

  const filteredLocal = useMemo(() => {
    if (!search) return agents;
    const q = search.toLowerCase();
    return agents.filter(a =>
      a.name.toLowerCase().includes(q) ||
      (a.description && a.description.toLowerCase().includes(q))
    );
  }, [agents, search]);

  const filteredRemote = useMemo(() => {
    if (!search) return remoteAgents;
    const q = search.toLowerCase();
    return remoteAgents.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.description && p.description.toLowerCase().includes(q)) ||
      (p.tags && p.tags.some(t => t.toLowerCase().includes(q)))
    );
  }, [remoteAgents, search]);

  const handleSelectAgent = (agentName: string) => {
    setCurrentAgent(agentName);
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
      console.error('[AgentsView] Download failed:', err);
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
      console.error('[AgentsView] Remove failed:', err);
    }
  };

  const getStatus = (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    return pluginInstallStatus[pluginId] || 'idle';
  };

  return (
    <div className="skills-view">
      <div className="skills-header">
        <h2>Agents</h2>
        <p className="skills-subtitle">
          Click an agent to apply it to the current chat
        </p>
      </div>

      <div className="skills-content">
        {(agents.length > 0 || remoteAgents.length > 0 || settings.marketplaceSources.length > 0) && (
          <div className="mp-search">
            <input
              className="mp-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search agents..."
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

        {!isInitialized && remoteAgents.length === 0 && (
          <div className="skills-empty">
            Connect to Copilot to discover project agents.
          </div>
        )}

        {filteredLocal.length > 0 && (
          <div className="skills-section">
            <h3 className="section-label">Installed ({filteredLocal.length})</h3>
            <div className="mp-grid">
              {filteredLocal.map((agent) => (
                <div
                  key={agent.name}
                  className="skill-card skill-card-clickable"
                  onClick={() => handleSelectAgent(agent.name)}
                >
                  <div className="skill-card-header">
                    <span className="skill-badge badge-agent">Agent</span>
                    <h4 className="skill-name">{agent.name}</h4>
                    <span className="skill-apply">Use</span>
                  </div>
                  {agent.description && (
                    <p className="skill-description">{agent.description}</p>
                  )}
                  {agent.tools && agent.tools.length > 0 && (
                    <div className="skill-tools">
                      {(typeof agent.tools === 'string'
                        ? (agent.tools as string).split(',').map(t => t.trim())
                        : agent.tools
                      ).map((tool) => (
                        <span key={tool} className="tool-tag">{tool}</span>
                      ))}
                    </div>
                  )}
                  {agent.model && (
                    <div className="skill-model">Model: {agent.model}</div>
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
          <div className="skills-section">
            <h3 className="mp-section-label">Available from Marketplace ({filteredRemote.length})</h3>
            <div className="mp-grid">
              {filteredRemote.map((plugin) => {
                const status = getStatus(plugin);
                return (
                  <div
                    key={`${plugin.marketplace}-${plugin.name}`}
                    className="skill-card mp-card--remote"
                  >
                    <div className="skill-card-header">
                      <span className="skill-badge badge-agent">Agent</span>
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

        {isInitialized && agents.length === 0 && remoteAgents.length === 0 && (
          <div className="skills-empty">
            No agents found in this project.
            <br />
            Add agent definitions (.md files) to <code>agents/</code> or <code>.claude/agents/</code>.
          </div>
        )}
      </div>
    </div>
  );
}
