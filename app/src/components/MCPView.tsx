import { useState, useEffect, useMemo } from 'react';
import { useChatStore, MCPServerEntry } from '../store/chatStore';
import { MarketplacePlugin } from '../types';
import { fetchRegistries, downloadPlugin, removePlugin } from '../utils/tauri';
import './MCPView.css';
import './Marketplace.css';

type ServerType = 'local' | 'remote';

const emptyServer = (type: ServerType): Omit<MCPServerEntry, 'name'> => ({
  type,
  tools: ['*'],
  ...(type === 'local' ? { command: '', args: [] } : { url: '' }),
});

export function MCPView() {
  const {
    settings,
    updateSettings,
    isInitialized,
    marketplacePlugins,
    marketplaceLoading,
    pluginInstallStatus,
    setPluginInstallStatus,
    setMarketplaceLoading,
    trackRequest,
  } = useChatStore();
  const mcpServers = settings.mcpServers;

  const [editing, setEditing] = useState<MCPServerEntry | null>(null);
  const [isNew, setIsNew] = useState(false);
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

  const handleRefreshMarketplace = async () => {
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

  const remoteMcps = useMemo(() => {
    return marketplacePlugins.filter(p =>
      p.pluginTypes.includes('mcp') && !p.isInstalled
    );
  }, [marketplacePlugins]);

  const filteredServers = useMemo(() => {
    if (!search) return mcpServers;
    const q = search.toLowerCase();
    return mcpServers.filter(s =>
      s.name.toLowerCase().includes(q) ||
      (s.command && s.command.toLowerCase().includes(q)) ||
      (s.url && s.url.toLowerCase().includes(q))
    );
  }, [mcpServers, search]);

  const filteredRemote = useMemo(() => {
    if (!search) return remoteMcps;
    const q = search.toLowerCase();
    return remoteMcps.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.description && p.description.toLowerCase().includes(q)) ||
      (p.tags && p.tags.some(t => t.toLowerCase().includes(q)))
    );
  }, [remoteMcps, search]);

  const handleAdd = (type: ServerType) => {
    setEditing({ name: '', ...emptyServer(type) } as MCPServerEntry);
    setIsNew(true);
  };

  const handleEdit = (server: MCPServerEntry) => {
    setEditing({ ...server });
    setIsNew(false);
  };

  const handleDelete = (name: string) => {
    updateSettings({ mcpServers: mcpServers.filter(s => s.name !== name) });
  };

  const handleSave = () => {
    if (!editing || !editing.name.trim()) return;
    const updated = isNew
      ? [...mcpServers, editing]
      : mcpServers.map(s => s.name === editing.name ? editing : s);
    updateSettings({ mcpServers: updated });
    setEditing(null);
    setIsNew(false);
  };

  const handleCancel = () => {
    setEditing(null);
    setIsNew(false);
  };

  const updateField = <K extends keyof MCPServerEntry>(key: K, value: MCPServerEntry[K]) => {
    if (!editing) return;
    setEditing({ ...editing, [key]: value });
  };

  const handleDownload = async (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    setPluginInstallStatus(pluginId, 'downloading');
    try {
      const reqId = await downloadPlugin(plugin.marketplace, plugin.name, plugin.version || 'latest');
      trackRequest(reqId, 'download_plugin');
    } catch (err) {
      console.error('[MCPView] Download failed:', err);
      setPluginInstallStatus(pluginId, 'error');
    }
  };

  const handleRemovePlugin = async (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    try {
      const reqId = await removePlugin(plugin.marketplace, plugin.name, plugin.version || 'latest');
      trackRequest(reqId, 'remove_plugin');
      setPluginInstallStatus(pluginId, 'idle');
    } catch (err) {
      console.error('[MCPView] Remove failed:', err);
    }
  };

  const getStatus = (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    return pluginInstallStatus[pluginId] || 'idle';
  };

  return (
    <div className="mcp-view">
      <div className="mcp-header">
        <h2>MCP Servers</h2>
        <p className="mcp-subtitle">
          Configure Model Context Protocol servers for extended tool capabilities
        </p>
        {isInitialized && (
          <p className="mcp-subtitle" style={{ marginTop: 4, fontStyle: 'italic' }}>
            Changes will take effect after reconnect.
          </p>
        )}
      </div>

      <div className="mcp-content">
        {(mcpServers.length > 0 || remoteMcps.length > 0 || settings.marketplaceSources.length > 0) && (
          <div className="mp-search">
            <input
              className="mp-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search MCP servers..."
            />
            {settings.marketplaceSources.length > 0 && (
              <button
                className="discover-refresh-btn"
                onClick={handleRefreshMarketplace}
                disabled={marketplaceLoading}
              >
                {marketplaceLoading ? 'Loading...' : 'Refresh'}
              </button>
            )}
          </div>
        )}

        {/* Server list */}
        {filteredServers.length > 0 && (
          <div className="mcp-section">
            <h3 className="mcp-section-label">Configured ({filteredServers.length})</h3>
            <div className="mcp-list">
              {filteredServers.map((server) => (
                <div key={server.name} className="mcp-card">
                  <div className="mcp-card-header">
                    <span className={`mcp-badge mcp-badge-${server.type}`}>
                      {server.type === 'local' ? 'Local' : 'Remote'}
                    </span>
                    <h4 className="mcp-card-name">{server.name}</h4>
                    <div className="mcp-card-actions">
                      <button
                        className="mcp-action-btn"
                        onClick={() => handleEdit(server)}
                      >
                        Edit
                      </button>
                      <button
                        className="mcp-action-btn mcp-action-delete"
                        onClick={() => handleDelete(server.name)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <div className="mcp-card-detail">
                    {server.type === 'local' ? (
                      <span className="mcp-detail-mono">
                        {server.command} {(server.args || []).join(' ')}
                      </span>
                    ) : (
                      <span className="mcp-detail-mono">{server.url}</span>
                    )}
                  </div>
                  {server.tools.length > 0 && (
                    <div className="mcp-card-tools">
                      Tools: {server.tools.join(', ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {mcpServers.length === 0 && !editing && remoteMcps.length === 0 && (
          <div className="mcp-empty">
            No MCP servers configured.
            <br />
            Add a local (stdio) or remote (HTTP/SSE) server below.
          </div>
        )}

        {/* Edit / Add form */}
        {editing && (
          <div className="mcp-section mcp-form-section">
            <h3 className="mcp-section-label">{isNew ? 'Add Server' : 'Edit Server'}</h3>
            <div className="mcp-form">
              <label className="mcp-form-label">
                Name
                <input
                  className="mcp-form-input"
                  value={editing.name}
                  onChange={(e) => updateField('name', e.target.value)}
                  placeholder="my-server"
                  disabled={!isNew}
                />
              </label>

              {editing.type === 'local' ? (
                <>
                  <label className="mcp-form-label">
                    Command
                    <input
                      className="mcp-form-input"
                      value={editing.command || ''}
                      onChange={(e) => updateField('command', e.target.value)}
                      placeholder="npx, node, python, etc."
                    />
                  </label>
                  <label className="mcp-form-label">
                    Arguments (one per line)
                    <textarea
                      className="mcp-form-textarea"
                      value={(editing.args || []).join('\n')}
                      onChange={(e) => updateField('args', e.target.value.split('\n').filter(Boolean))}
                      placeholder="-y&#10;@modelcontextprotocol/server-filesystem&#10;/path"
                      rows={3}
                    />
                  </label>
                  <label className="mcp-form-label">
                    Working Directory (optional)
                    <input
                      className="mcp-form-input"
                      value={editing.cwd || ''}
                      onChange={(e) => updateField('cwd', e.target.value || undefined)}
                      placeholder="/path/to/cwd"
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="mcp-form-label">
                    URL
                    <input
                      className="mcp-form-input"
                      value={editing.url || ''}
                      onChange={(e) => updateField('url', e.target.value)}
                      placeholder="https://mcp-server.example.com"
                    />
                  </label>
                </>
              )}

              <label className="mcp-form-label">
                Tools (comma-separated, * for all)
                <input
                  className="mcp-form-input"
                  value={editing.tools.join(', ')}
                  onChange={(e) => updateField('tools', e.target.value.split(',').map(t => t.trim()).filter(Boolean))}
                  placeholder="*"
                />
              </label>

              <div className="mcp-form-actions">
                <button className="mcp-btn mcp-btn-primary" onClick={handleSave} disabled={!editing.name.trim()}>
                  {isNew ? 'Add' : 'Save'}
                </button>
                <button className="mcp-btn" onClick={handleCancel}>Cancel</button>
              </div>
            </div>
          </div>
        )}

        {/* Add buttons */}
        {!editing && (
          <div className="mcp-add-bar">
            <button
              className="mcp-btn"
              onClick={() => handleAdd('local')}
            >
              + Local Server (stdio)
            </button>
            <button
              className="mcp-btn"
              onClick={() => handleAdd('remote')}
            >
              + Remote Server (HTTP)
            </button>
          </div>
        )}

        {/* Marketplace MCP plugins */}
        {marketplaceLoading && (
          <div className="mp-loading">Loading marketplace registries...</div>
        )}

        {filteredRemote.length > 0 && (
          <div className="mcp-section" style={{ marginTop: 24 }}>
            <h3 className="mp-section-label">Available from Marketplace ({filteredRemote.length})</h3>
            <div className="mp-grid">
              {filteredRemote.map((plugin) => {
                const status = getStatus(plugin);
                return (
                  <div
                    key={`${plugin.marketplace}-${plugin.name}`}
                    className="mcp-card mp-card--remote"
                  >
                    <div className="mcp-card-header">
                      <span className="mcp-badge mcp-badge-remote">MCP</span>
                      <h4 className="mcp-card-name">{plugin.name}</h4>
                      {plugin.version && <span className="mp-version">v{plugin.version}</span>}
                      {status === 'downloading' ? (
                        <button className="mp-download-btn mp-download-btn--downloading" disabled>
                          Downloading...
                        </button>
                      ) : status === 'installed' ? (
                        <button className="mp-remove-btn" onClick={() => handleRemovePlugin(plugin)}>
                          Remove
                        </button>
                      ) : (
                        <button className="mp-download-btn" onClick={() => handleDownload(plugin)}>
                          Download
                        </button>
                      )}
                    </div>
                    {plugin.description && (
                      <p style={{ fontSize: 12, color: '#999', lineHeight: 1.5, marginBottom: 6 }}>
                        {plugin.description}
                      </p>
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
      </div>
    </div>
  );
}
