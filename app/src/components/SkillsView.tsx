import { useState, useEffect, useMemo } from 'react';
import { useChatStore } from '../store/chatStore';
import { MarketplacePlugin } from '../types';
import { fetchRegistries, downloadPlugin, removePlugin } from '../utils/tauri';
import './SkillsView.css';
import './Marketplace.css';

export function SkillsView() {
  const {
    isInitialized,
    skills,
    setCurrentSkill,
    setCurrentAgent,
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

  const remoteSkills = useMemo(() => {
    return marketplacePlugins.filter(p =>
      p.pluginTypes.includes('skill') && !p.isInstalled
    );
  }, [marketplacePlugins]);

  const filteredLocal = useMemo(() => {
    if (!search) return skills;
    const q = search.toLowerCase();
    return skills.filter(s =>
      s.name.toLowerCase().includes(q) ||
      (s.description && s.description.toLowerCase().includes(q))
    );
  }, [skills, search]);

  const filteredRemote = useMemo(() => {
    if (!search) return remoteSkills;
    const q = search.toLowerCase();
    return remoteSkills.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.description && p.description.toLowerCase().includes(q)) ||
      (p.tags && p.tags.some(t => t.toLowerCase().includes(q)))
    );
  }, [remoteSkills, search]);

  const handleSelectSkill = (skillName: string) => {
    setCurrentSkill(skillName);
    setCurrentAgent(null);
    setSidebarPage('chat');
  };

  const handleDownload = async (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    setPluginInstallStatus(pluginId, 'downloading');
    try {
      const reqId = await downloadPlugin(plugin.marketplace, plugin.name, plugin.version || 'latest');
      trackRequest(reqId, 'download_plugin');
    } catch (err) {
      console.error('[SkillsView] Download failed:', err);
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
      console.error('[SkillsView] Remove failed:', err);
    }
  };

  const getStatus = (plugin: MarketplacePlugin) => {
    const pluginId = `${plugin.name}@${plugin.marketplace}`;
    return pluginInstallStatus[pluginId] || 'idle';
  };

  return (
    <div className="skills-view">
      <div className="skills-header">
        <h2>Skills</h2>
        <p className="skills-subtitle">
          Click a skill to apply it to the current chat
        </p>
      </div>

      <div className="skills-content">
        {(skills.length > 0 || remoteSkills.length > 0 || settings.marketplaceSources.length > 0) && (
          <div className="mp-search">
            <input
              className="mp-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search skills..."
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

        {!isInitialized && remoteSkills.length === 0 && (
          <div className="skills-empty">
            Connect to Copilot to discover project skills.
          </div>
        )}

        {filteredLocal.length > 0 && (
          <div className="skills-section">
            <h3 className="section-label">Installed ({filteredLocal.length})</h3>
            <div className="mp-grid">
              {filteredLocal.map((skill) => (
                <div
                  key={skill.name}
                  className="skill-card skill-card-clickable"
                  onClick={() => handleSelectSkill(skill.name)}
                >
                  <div className="skill-card-header">
                    <span className="skill-badge badge-skill">Skill</span>
                    <h4 className="skill-name">{skill.name}</h4>
                    <span className="skill-apply">Use</span>
                  </div>
                  {skill.description && (
                    <p className="skill-description">{skill.description}</p>
                  )}
                  {skill.files && skill.files.length > 0 && (
                    <div className="skill-files">
                      {skill.files.map((file) => (
                        <span key={file} className="file-tag">{file}</span>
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
                      <span className="skill-badge badge-skill">Skill</span>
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

        {isInitialized && skills.length === 0 && remoteSkills.length === 0 && (
          <div className="skills-empty">
            No skills found in this project.
            <br />
            Add skill directories to <code>skills/</code> or <code>.claude/skills/</code>.
          </div>
        )}
      </div>
    </div>
  );
}
