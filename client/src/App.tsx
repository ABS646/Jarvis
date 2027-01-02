import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import Admin from "./pages/Admin";
import LeadHunter from "./pages/LeadHunter";
import AgentRuns from "./pages/AgentRuns";
import Inbox from "./pages/Inbox";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/dashboard" component={Home} />
      <Route path="/assistant" component={Home} />
      <Route path="/tasks" component={Home} />
      <Route path="/leads" component={LeadHunter} />
      <Route path="/agents" component={AgentRuns} />
      <Route path="/inbox" component={Inbox} />
      <Route path="/integrations" component={Home} />
      <Route path="/video" component={Home} />
      <Route path="/analytics" component={Home} />
      <Route path="/approvals" component={Home} />
      <Route path="/settings" component={Home} />
      <Route path="/billing" component={Home} />
      <Route path="/admin" component={Admin} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
