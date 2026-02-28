import { useState } from 'react';
import { useChatStore } from '../store/chatStore';
import { MarketplaceSource } from '../types';
import { fetchRegistries } from '../utils/tauri';
import './SettingsView.css';

export function SettingsView() {
  const { settings, updateSettings, isInitialized, setMarketplaceLoading, trackRequest } = useChatStore();
  const [newAgentDir, setNewAgentDir] = useState('');
  const [newSkillDir, setNewSkillDir] = useState('');
  const [newMarketplaceUrl, setNewMarketplaceUrl] = useState('');
  const [newMarketplaceName, setNewMarketplaceName] = useState('');

  const handleAddAgentDir = () => {
    const dir = newAgentDir.trim();
    if (!dir || settings.agentDirs.includes(dir)) return;
    updateSettings({ agentDirs: [...settings.agentDirs, dir] });
    setNewAgentDir('');
  };

  const handleRemoveAgentDir = (dir: string) => {
    updateSettings({ agentDirs: settings.agentDirs.filter(d => d !== dir) });
  };

  const handleAddSkillDir = () => {
    const dir = newSkillDir.trim();
    if (!dir || settings.skillDirs.includes(dir)) return;
    updateSettings({ skillDirs: [...settings.skillDirs, dir] });
    setNewSkillDir('');
  };

  const handleRemoveSkillDir = (dir: string) => {
    updateSettings({ skillDirs: settings.skillDirs.filter(d => d !== dir) });
  };

  const handleAddMarketplace = () => {
    const url = newMarketplaceUrl.trim();
    const name = newMarketplaceName.trim() || url.split(/[\\/]/).pop()?.replace(/\.git$/, '') || 'marketplace';
    if (!url || settings.marketplaceSources.some(s => s.url === url)) return;
    const source: MarketplaceSource = { url, name, enabled: true };
    updateSettings({ marketplaceSources: [...settings.marketplaceSources, source] });
    setNewMarketplaceUrl('');
    setNewMarketplaceName('');
  };

  const handleRemoveMarketplace = (url: string) => {
    updateSettings({ marketplaceSources: settings.marketplaceSources.filter(s => s.url !== url) });
  };

  const handleToggleMarketplace = (url: string) => {
    updateSettings({
      marketplaceSources: settings.marketplaceSources.map(s =>
        s.url === url ? { ...s, enabled: !s.enabled } : s
      ),
    });
  };

  const handleRefreshRegistries = async () => {
    const enabled = settings.marketplaceSources.filter(s => s.enabled);
    if (enabled.length === 0) return;
    setMarketplaceLoading(true);
    try {
      const reqId = await fetchRegistries(enabled);
      trackRequest(reqId, 'fetch_registries');
    } catch (err) {
      console.error('[Settings] Failed to fetch registries:', err);
      setMarketplaceLoading(false);
    }
  };

  return (
    <div className="settings-view">
      <div className="settings-header">
        <h2>Settings</h2>
        {isInitialized && (
          <p className="settings-subtitle">Changes will take effect after reconnect.</p>
        )}
      </div>

      <div className="settings-content">
        {/* Project / Working Directory */}
        <section className="settings-section">
          <h3 className="settings-section-title">Project Directory</h3>
          <p className="settings-section-desc">
            Default project directory for new threads. Used when no directory is specified.
          </p>
          <input
            type="text"
            className="settings-input"
            value={settings.projectPath}
            onChange={(e) => updateSettings({ projectPath: e.target.value })}
            placeholder="/path/to/your/project"
          />
        </section>

        {/* Agent Directories */}
        <section className="settings-section">
          <h3 className="settings-section-title">Agent Directories</h3>
          <p className="settings-section-desc">
            Extra directories to scan for agent definitions (.md files).
            The default directories (<code>.claude/agents/</code> and <code>agents/</code> under the project) are always included.
          </p>
          <div className="settings-dir-list">
            {settings.agentDirs.map((dir) => (
              <div key={dir} className="settings-dir-item">
                <span className="settings-dir-path">{dir}</span>
                <button
                  className="settings-dir-remove"
                  onClick={() => handleRemoveAgentDir(dir)}
                >
                  x
                </button>
              </div>
            ))}
          </div>
          <div className="settings-dir-add">
            <input
              type="text"
              className="settings-input"
              value={newAgentDir}
              onChange={(e) => setNewAgentDir(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddAgentDir()}
              placeholder="/path/to/extra/agents"
            />
            <button
              className="settings-btn"
              onClick={handleAddAgentDir}
              disabled={!newAgentDir.trim()}
            >
              Add
            </button>
          </div>
        </section>

        {/* Skill Directories */}
        <section className="settings-section">
          <h3 className="settings-section-title">Skill Directories</h3>
          <p className="settings-section-desc">
            Extra directories to scan for skill definitions (subdirectories with SKILL.md).
            The default directories (<code>.claude/skills/</code> and <code>skills/</code> under the project) are always included.
          </p>
          <div className="settings-dir-list">
            {settings.skillDirs.map((dir) => (
              <div key={dir} className="settings-dir-item">
                <span className="settings-dir-path">{dir}</span>
                <button
                  className="settings-dir-remove"
                  onClick={() => handleRemoveSkillDir(dir)}
                >
                  x
                </button>
              </div>
            ))}
          </div>
          <div className="settings-dir-add">
            <input
              type="text"
              className="settings-input"
              value={newSkillDir}
              onChange={(e) => setNewSkillDir(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddSkillDir()}
              placeholder="/path/to/extra/skills"
            />
            <button
              className="settings-btn"
              onClick={handleAddSkillDir}
              disabled={!newSkillDir.trim()}
            >
              Add
            </button>
          </div>
        </section>

        {/* Plugin Marketplaces */}
        <section className="settings-section">
          <h3 className="settings-section-title">Plugin Marketplaces</h3>
          <p className="settings-section-desc">
            Configure marketplace sources (git repository URLs) to browse and install agents, skills, and MCP servers.
          </p>
          <div className="settings-dir-list">
            {settings.marketplaceSources.map((source) => (
              <div key={source.url} className="settings-dir-item">
                <label className="settings-mp-toggle">
                  <input
                    type="checkbox"
                    checked={source.enabled}
                    onChange={() => handleToggleMarketplace(source.url)}
                  />
                </label>
                <span className="settings-mp-name">{source.name}</span>
                <span className="settings-dir-path" style={{ flex: 1 }}>{source.url}</span>
                <button
                  className="settings-dir-remove"
                  onClick={() => handleRemoveMarketplace(source.url)}
                >
                  x
                </button>
              </div>
            ))}
          </div>
          <div className="settings-dir-add">
            <input
              type="text"
              className="settings-input"
              value={newMarketplaceName}
              onChange={(e) => setNewMarketplaceName(e.target.value)}
              placeholder="Name (optional)"
              style={{ flex: '0 0 140px' }}
            />
            <input
              type="text"
              className="settings-input"
              value={newMarketplaceUrl}
              onChange={(e) => setNewMarketplaceUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddMarketplace()}
              placeholder="https://github.com/org/marketplace-repo.git"
            />
            <button
              className="settings-btn"
              onClick={handleAddMarketplace}
              disabled={!newMarketplaceUrl.trim()}
            >
              Add
            </button>
          </div>
          {settings.marketplaceSources.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <button
                className="settings-btn settings-btn-primary"
                onClick={handleRefreshRegistries}
                disabled={!settings.marketplaceSources.some(s => s.enabled)}
              >
                Refresh All Registries
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
