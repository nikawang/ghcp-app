import { useState } from 'react';
import { useChatStore } from '../store/chatStore';
import { Automation } from '../types';
import './AutomationsView.css';

export function AutomationsView() {
  const { isInitialized } = useChatStore();
  const [automations] = useState<Automation[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [newSchedule, setNewSchedule] = useState('');

  const handleCreate = () => {
    // TODO: Implement automation creation via sidecar
    console.log('Create automation:', { name: newName, prompt: newPrompt, schedule: newSchedule });
    setShowCreate(false);
    setNewName('');
    setNewPrompt('');
    setNewSchedule('');
  };

  return (
    <div className="automations-view">
      <div className="automations-header">
        <div>
          <h2>Automations</h2>
          <p className="automations-subtitle">
            Schedule tasks to run automatically
          </p>
        </div>
        <button
          className="btn-create"
          onClick={() => setShowCreate(!showCreate)}
          disabled={!isInitialized}
        >
          + New Automation
        </button>
      </div>

      <div className="automations-content">
        {showCreate && (
          <div className="create-form">
            <input
              type="text"
              placeholder="Automation name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="form-input"
            />
            <textarea
              placeholder="Prompt (what should the AI do?)"
              value={newPrompt}
              onChange={(e) => setNewPrompt(e.target.value)}
              className="form-textarea"
              rows={3}
            />
            <input
              type="text"
              placeholder="Schedule (e.g., daily, every 6h, weekdays 9am)"
              value={newSchedule}
              onChange={(e) => setNewSchedule(e.target.value)}
              className="form-input"
            />
            <div className="form-actions">
              <button className="btn-cancel" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button
                className="btn-save"
                onClick={handleCreate}
                disabled={!newName.trim() || !newPrompt.trim()}
              >
                Create
              </button>
            </div>
          </div>
        )}

        {automations.length === 0 && !showCreate && (
          <div className="automations-empty">
            {isInitialized ? (
              <>
                No automations configured yet.
                <br />
                Create an automation to run scheduled tasks with your AI assistant.
              </>
            ) : (
              'Connect to Copilot to manage automations.'
            )}
          </div>
        )}

        {automations.map((automation) => (
          <div key={automation.id} className="automation-card">
            <div className="automation-card-header">
              <h4 className="automation-name">{automation.name}</h4>
              <span className={`automation-status status-${automation.status}`}>
                {automation.status}
              </span>
            </div>
            <p className="automation-prompt">{automation.prompt}</p>
            {automation.schedule && (
              <div className="automation-schedule">
                Schedule: {automation.schedule}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
