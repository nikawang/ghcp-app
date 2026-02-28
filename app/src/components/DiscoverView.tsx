import { useState, useEffect, useMemo } from 'react';
import { useChatStore } from '../store/chatStore';
import { MarketplacePlugin, PluginType } from '../types';
import { fetchRegistries, downloadPlugin, removePlugin } from '../utils/tauri';
import './DiscoverView.css';
import './Marketplace.css';

type TypeFilter = 'all' | PluginType;

export function DiscoverView() {
  const {
    settings,
    marketplacePlugins,
    marketplaceLoading,
    pluginInstallStatus,
    setPluginInstallStatus,
    setMarketplaceLoading,
    trackRequest,
  } = useChatStore();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [sourceFilter, setSourceFilter] = useState('all');

  // Auto-fetch registries on first visit if not loaded yet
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

  // Unique marketplace sources for the dropdown
  const marketplaceSources = useMemo(() => {
    const names = new Set(marketplacePlugins.map(p => p.marketplace));
    return Array.from(names).sort();
  }, [marketplacePlugins]);

  // Type counts for pills
  const typeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: marketplacePlugins.length, agent: 0, skill: 0, command: 0, mcp: 0 };
    marketplacePlugins.forEach(p => {
      p.pluginTypes.forEach(t => {
        counts[t] = (counts[t] || 0) + 1;
      });
    });
    return counts;
  }, [marketplacePlugins]);

  // Filtered plugins
  const filtered = useMemo(() => {
    let result = marketplacePlugins;
    if (typeFilter !== 'all') {
      result = result.filter(p => p.pluginTypes.includes(typeFilter));
    }
    if (sourceFilter !== 'all') {
      result = result.filter(p => p.marketplace === sourceFilter);
    }
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(p =>
        p.name.toLowerCase().includes(q) ||
        (p.description && p.description.toLowerCase().includes(q)) ||
        (p.tags && p.tags.some(t => t.toLowerCase().includes(q))) ||
        (p.category && p.category.toLowerCase().includes(q))
      );
    }
    return result;
  }, [marketplacePlugins, typeFilter, sourceFilter, search]);

  const handleDownload = async (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    setPluginInstallStatus(pluginId, 'downloading');
    try {
      const reqId = await downloadPlugin(plugin.marketplace, plugin.name, plugin.version || 'latest');
      trackRequest(reqId, 'download_plugin');
    } catch (err) {
      console.error('[DiscoverView] Download failed:', err);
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
      console.error('[DiscoverView] Remove failed:', err);
    }
  };

  const getStatus = (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    return pluginInstallStatus[pluginId] || (plugin.isInstalled ? 'installed' : 'idle');
  };

  const typeFilters: { key: TypeFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'agent', label: 'Agent' },
    { key: 'skill', label: 'Skill' },
    { key: 'command', label: 'Command' },
    { key: 'mcp', label: 'MCP' },
  ];

  const noSources = settings.marketplaceSources.length === 0;

  return (
    <div className="discover-view">
      <div className="discover-header">
        <h2>Discover Plugins</h2>
        <p className="discover-subtitle">
          Browse and install plugins from your configured marketplaces
        </p>
      </div>

      <div className="discover-content">
        {noSources ? (
          <div className="discover-empty">
            No marketplace sources configured.
            <br />
            Go to <strong>Settings</strong> to add a Plugin Marketplace URL.
          </div>
        ) : (
          <>
            {/* Search + Refresh */}
            <div className="discover-toolbar">
              <input
                className="mp-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search plugins..."
              />
              <button
                className="discover-refresh-btn"
                onClick={handleRefresh}
                disabled={marketplaceLoading}
              >
                {marketplaceLoading ? 'Loading...' : 'Refresh'}
              </button>
            </div>

            {/* Type filter pills */}
            <div className="discover-type-pills">
              {typeFilters.map(({ key, label }) => (
                <button
                  key={key}
                  className={`discover-pill ${typeFilter === key ? 'discover-pill--active' : ''}`}
                  onClick={() => setTypeFilter(key)}
                >
                  {label}
                  {typeCounts[key] > 0 && (
                    <span className="discover-pill-count">{typeCounts[key]}</span>
                  )}
                </button>
              ))}

              {/* Source filter dropdown */}
              {marketplaceSources.length > 1 && (
                <select
                  className="discover-source-select"
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                >
                  <option value="all">All Sources</option>
                  {marketplaceSources.map(name => (
                    <option key={name} value={name}>{name}</option>
                  ))}
                </select>
              )}
            </div>

            {/* Loading state */}
            {marketplaceLoading && marketplacePlugins.length === 0 && (
              <div className="mp-loading">Loading marketplace registries...</div>
            )}

            {/* Plugin grid */}
            {filtered.length > 0 && (
              <div className="discover-results">
                <div className="discover-count">{filtered.length} plugin{filtered.length !== 1 ? 's' : ''}</div>
                <div className="mp-grid">
                  {filtered.map((plugin) => {
                    const status = getStatus(plugin);
                    const isInstalled = status === 'installed' || plugin.isInstalled;
                    return (
                      <div
                        key={`${plugin.marketplace}-${plugin.name}`}
                        className={`discover-card ${isInstalled ? '' : 'mp-card--remote'}`}
                      >
                        <div className="discover-card-top">
                          <div className="discover-card-header">
                            <h4 className="discover-card-name">{plugin.name}</h4>
                            {plugin.version && <span className="mp-version">v{plugin.version}</span>}
                          </div>
                          <div className="discover-card-badges">
                            {plugin.pluginTypes.map(t => (
                              <span key={t} className={`discover-type-badge discover-type-badge--${t}`}>
                                {t}
                              </span>
                            ))}
                          </div>
                        </div>

                        {plugin.description && (
                          <p className="discover-card-desc">{plugin.description}</p>
                        )}

                        {plugin.tags && plugin.tags.length > 0 && (
                          <div className="mp-tags">
                            {plugin.tags.slice(0, 4).map(tag => (
                              <span key={tag} className="mp-tag">{tag}</span>
                            ))}
                            {plugin.tags.length > 4 && (
                              <span className="mp-tag">+{plugin.tags.length - 4}</span>
                            )}
                          </div>
                        )}

                        <div className="discover-card-footer">
                          <div className="discover-card-meta">
                            {plugin.author && (
                              <span className="mp-author">by {plugin.author.name}</span>
                            )}
                            <span className="mp-marketplace-source">{plugin.marketplace}</span>
                          </div>
                          <div className="discover-card-action">
                            {status === 'downloading' ? (
                              <button className="mp-download-btn mp-download-btn--downloading" disabled>
                                Downloading...
                              </button>
                            ) : isInstalled ? (
                              <div className="discover-installed-group">
                                <span className="discover-installed-badge">Installed</span>
                                <button className="mp-remove-btn" onClick={() => handleRemove(plugin)}>
                                  Remove
                                </button>
                              </div>
                            ) : status === 'error' ? (
                              <button className="mp-download-btn" onClick={() => handleDownload(plugin)}>
                                Retry
                              </button>
                            ) : (
                              <button className="mp-download-btn" onClick={() => handleDownload(plugin)}>
                                Download
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Empty filtered state */}
            {!marketplaceLoading && marketplacePlugins.length > 0 && filtered.length === 0 && (
              <div className="discover-empty">
                No plugins match your search criteria.
              </div>
            )}

            {/* No plugins loaded yet */}
            {!marketplaceLoading && marketplacePlugins.length === 0 && (
              <div className="discover-empty">
                No plugins found. Click <strong>Refresh</strong> to fetch from your configured marketplaces.
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
