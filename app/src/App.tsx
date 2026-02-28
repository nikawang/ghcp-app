import { ChatView } from "./components/ChatView";
import { Sidebar } from "./components/Sidebar";
import { AgentsView } from "./components/AgentsView";
import { SkillsView } from "./components/SkillsView";
import { CommandsView } from "./components/CommandsView";
import { MCPView } from "./components/MCPView";
import { AutomationsView } from "./components/AutomationsView";
import { DiscoverView } from "./components/DiscoverView";
import { SettingsView } from "./components/SettingsView";
import { NewThreadDialog } from "./components/NewThreadDialog";
import { SidecarResponseHandler } from "./components/SidecarResponseHandler";
import { useChatStore } from "./store/chatStore";
import "./App.css";

function App() {
  const { sidebarPage } = useChatStore();

  return (
    <div className="app-layout">
      <SidecarResponseHandler />
      <Sidebar />
      <main className="app-main">
        {sidebarPage === 'chat' && <ChatView />}
        {sidebarPage === 'agents' && <AgentsView />}
        {sidebarPage === 'skills' && <SkillsView />}
        {sidebarPage === 'commands' && <CommandsView />}
        {sidebarPage === 'mcp' && <MCPView />}
        {sidebarPage === 'automations' && <AutomationsView />}
        {sidebarPage === 'discover' && <DiscoverView />}
        {sidebarPage === 'settings' && <SettingsView />}
      </main>
      <NewThreadDialog />
    </div>
  );
}

export default App;
