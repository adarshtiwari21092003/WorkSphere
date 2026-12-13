"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowRight, Bell, BriefcaseBusiness, Check,
  CheckCircle2, ChevronDown, CircleHelp, ClipboardList,
  Clock3, Command, FolderKanban, LayoutDashboard, LogOut,
  Menu, Plus, Search, Settings, ShieldCheck, Sparkles,
  Users, X, AlertCircle, RefreshCw, CalendarDays,
} from "lucide-react";

const API = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4100/api/v1").replace(/\/$/, "");

type Org = { id: string; name: string; role?: string };
type Project = {
  id: string; name: string; description?: string | null;
  status: string; createdAt?: string;
};
type TeamMember = {
  role: string;
  joinedAt?: string;
  user: {
    id: string;
    name: string;
    email: string;
    isActive: boolean;
  };
};

type Task = {
  id: string; projectId: string; title: string;
  description?: string | null; status: string; priority: string;
  version: number; dueDate?: string | null;
  assignee?: { id: string; name: string } | null;
  creator?: { name: string };
};
type AnalyticsSummary = {
  total_tasks: number;
  by_status: Record<string, number>;
  by_priority: Record<string, number>;
  completion_rate_percent: number;
  assigned_tasks: number;
  unassigned_tasks: number;
  unique_projects: number;
};

const STATUSES = [
  { id: "BACKLOG", label: "Backlog", color: "#9299aa" },
  { id: "TODO", label: "To do", color: "#6684df" },
  { id: "IN_PROGRESS", label: "In progress", color: "#e4a33e" },
  { id: "IN_REVIEW", label: "In review", color: "#9874dc" },
  { id: "DONE", label: "Done", color: "#40a982" },
];

const PRIORITY_COLORS: Record<string, string> = {
  LOW: "#8b95a7", MEDIUM: "#6684df", HIGH: "#e4a33e", URGENT: "#df666d",
};

async function request(path: string, token: string, orgId?: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  if (orgId) headers.set("x-organization-id", orgId);
  if (options.body) headers.set("Content-Type", "application/json");

  const response = await fetch(`${API}${path}`, {
    ...options, headers, credentials: "include",
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || data.error || `Request failed (${response.status})`);
    Object.assign(error, { status: response.status, data });
    throw error;
  }
  return data;
}

function initials(name?: string) {
  return (name || "U").split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();
}

function dateLabel(value?: string | null) {
  if (!value) return "No due date";
  return new Date(value).toLocaleDateString("en", { month: "short", day: "numeric" });
}

export default function Home() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<{ id: string; name: string; email: string } | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [orgId, setOrgId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProject, setSelectedProject] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeNav, setActiveNav] = useState("Overview");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [registerName, setRegisterName] = useState("");
  const [registerOrganization, setRegisterOrganization] = useState("");
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskPriority, setTaskPriority] = useState("MEDIUM");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [projectName, setProjectName] = useState("");
  const [projectDescription, setProjectDescription] = useState("");
  const [searchText, setSearchText] = useState("");
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamBusyId, setTeamBusyId] = useState("");
  const [activityItems, setActivityItems] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [workflowRules, setWorkflowRules] = useState<any[]>([]);
  const [pageLoading, setPageLoading] = useState(false);
  const [analyticsSummary, setAnalyticsSummary] = useState<AnalyticsSummary | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);

  const currentOrg = orgs.find((org) => org.id === orgId);

  const loadProjects = useCallback(async (auth: string, organization: string) => {
    const data = await request("/projects?page=1&limit=100", auth, organization);
    const list = data.projects || data.items || [];
    setProjects(list);
    setSelectedProject((previous) =>
      list.some((project: Project) => project.id === previous)
        ? previous : (list[0]?.id || "")
    );
  }, []);

  const loadTasks = useCallback(async (auth: string, organization: string, projectId: string) => {
    if (!projectId) { setTasks([]); return; }
    const data = await request(`/tasks?projectId=${encodeURIComponent(projectId)}&limit=100`, auth, organization);
    setTasks(data.tasks || []);
  }, []);

  const loadWorkspace = useCallback(async (auth: string, organization: string) => {
    setLoading(true);
    setError("");
    try {
      await loadProjects(auth, organization);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load projects.");
    } finally {
      setLoading(false);
    }
  }, [loadProjects]);

  useEffect(() => {
    const saved = sessionStorage.getItem("worksphere_access_token");
    if (!saved) return;
    setToken(saved);
    request("/auth/me", saved).then((data) => {
      const memberships = data.memberships || data.user?.memberships || [];
      const normalized = memberships.map((membership: any) => ({
        id: membership.organization?.id || membership.organizationId,
        name: membership.organization?.name || membership.organizationName || "Workspace",
        role: membership.role,
      })).filter((org: Org) => org.id);
      setUser(data.user || data);
      setOrgs(normalized);
      if (normalized[0]) setOrgId(normalized[0].id);
    }).catch(() => {
      sessionStorage.removeItem("worksphere_access_token");
      setToken("");
    });
  }, []);

  useEffect(() => {
    if (token && orgId) loadWorkspace(token, orgId);
  }, [token, orgId, loadWorkspace]);

  useEffect(() => {
    if (!token || !orgId || !selectedProject) return;
    loadTasks(token, orgId, selectedProject).catch((err) =>
      setError(err instanceof Error ? err.message : "Unable to load tasks.")
    );
  }, [token, orgId, selectedProject, loadTasks]);

  const loadMembers = useCallback(async () => {
    if (!token || !orgId) return;

    setTeamLoading(true);

    try {
      const data = await request("/organizations/members", token, orgId);
      setTeamMembers(data.members || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load team members.");
    } finally {
      setTeamLoading(false);
    }
  }, [token, orgId]);

  useEffect(() => {
    if (!token || !orgId) return;

    let cancelled = false;

    async function loadPageData() {
      const endpoints: Record<string, string> = {
        Activity: "/workspace/activity?page=1&limit=50",
        Notifications: "/workspace/notifications",
        Workflows: "/workspace/workflows",
      };

      const endpoint = endpoints[activeNav];
      if (!endpoint) return;

      setPageLoading(true);

      try {
        const data = await request(endpoint, token, orgId);
        if (cancelled) return;

        if (activeNav === "Activity") {
          setActivityItems(data.activities || []);
        } else if (activeNav === "Notifications") {
          setNotifications(data.notifications || []);
          setUnreadCount(data.unreadCount || 0);
        } else if (activeNav === "Workflows") {
          setWorkflowRules(data.rules || []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load page data.");
        }
      } finally {
        if (!cancelled) setPageLoading(false);
      }
    }

    loadPageData();

    return () => {
      cancelled = true;
    };
  }, [token, orgId, activeNav]);

  const loadAnalytics = useCallback(async (auth: string, organization: string) => {
    setAnalyticsLoading(true);
    try {
      const data = await request("/analytics/summary", auth, organization);
      setAnalyticsSummary(data as AnalyticsSummary);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load analytics.");
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!token || !orgId || activeNav !== "Analytics") return;
    void loadAnalytics(token, orgId);
  }, [token, orgId, activeNav, loadAnalytics]);
  async function markNotificationRead(id: string) {
    try {
      await request(`/workspace/notifications/${id}/read`, token, orgId, {
        method: "PATCH",
      });
      const data = await request("/workspace/notifications", token, orgId);
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update notification.");
    }
  }

  async function markAllNotificationsRead() {
    try {
      await request("/workspace/notifications/read-all", token, orgId, {
        method: "POST",
      });
      const data = await request("/workspace/notifications", token, orgId);
      setNotifications(data.notifications || []);
      setUnreadCount(data.unreadCount || 0);
      setNotice("All notifications marked as read.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update notifications.");
    }
  }

  async function toggleWorkflow(rule: any) {
    try {
      await request(`/workspace/workflows/${rule.id}`, token, orgId, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !rule.isActive }),
      });
      const data = await request("/workspace/workflows", token, orgId);
      setWorkflowRules(data.rules || []);
      setNotice("Workflow rule updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update workflow.");
    }
  }

  async function changeMemberRole(member: TeamMember, role: string) {
    if (!canManageTeam || member.user.id === user?.id) return;

    setTeamBusyId(member.user.id);
    setError("");

    try {
      await request(
        `/organizations/members/${member.user.id}/role`,
        token,
        orgId,
        {
          method: "PATCH",
          body: JSON.stringify({ role }),
        }
      );

      await loadMembers();
      setNotice(`${member.user.name}'s role updated successfully.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update member role.");
    } finally {
      setTeamBusyId("");
    }
  }

  async function removeMember(member: TeamMember) {
    if (!canManageTeam || member.user.id === user?.id) return;

    const confirmed = window.confirm(
      `Remove ${member.user.name} from this organization?`
    );

    if (!confirmed) return;

    setTeamBusyId(member.user.id);
    setError("");

    try {
      await request(
        `/organizations/members/${member.user.id}`,
        token,
        orgId,
        { method: "DELETE" }
      );

      await loadMembers();
      setNotice(`${member.user.name} has been removed from the organization.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove member.");
    } finally {
      setTeamBusyId("");
    }
  }

  const isOwner = currentOrg?.role === "OWNER";
  const isAdmin = currentOrg?.role === "ADMIN";
  const canManageTeam = isOwner || isAdmin;

  async function handleRegister(event: React.FormEvent) {
    event.preventDefault();
    setLoginLoading(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch(`${API}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: registerName.trim(),
          email: loginEmail.trim(),
          password: loginPassword,
          organizationName: registerOrganization.trim(),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || data.error || "Registration failed.");
      }

      const access = data.accessToken;
      if (!access) {
        throw new Error("Registration succeeded but no access token was returned.");
      }

      sessionStorage.setItem("worksphere_access_token", access);

      const profile = await request("/auth/me", access);
      const memberships = profile.memberships || profile.user?.memberships || [];

      const normalized = memberships.map((membership: any) => ({
        id: membership.organization?.id || membership.organizationId,
        name: membership.organization?.name || membership.organizationName || "Workspace",
        role: membership.role,
      })).filter((org: Org) => org.id);

      if (!normalized.length) {
        throw new Error("Account created, but organization membership could not be loaded.");
      }

      setToken(access);
      setUser(profile.user || profile);
      setOrgs(normalized);
      setOrgId(normalized[0].id);
      setNotice("Account created successfully. Welcome to WorkSphere!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create account.");
    } finally {
      setLoginLoading(false);
    }
  }
  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    setLoginLoading(true);
    setError("");
    try {
      const login = await fetch(`${API}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const loginData = await login.json();
      if (!login.ok) throw new Error(loginData.message || "Login failed. Check your credentials.");
      const access = loginData.accessToken;
      if (!access) throw new Error("API did not return an access token.");
      sessionStorage.setItem("worksphere_access_token", access);
      const profile = await request("/auth/me", access);
      const memberships = profile.memberships || profile.user?.memberships || [];
      const normalized = memberships.map((membership: any) => ({
        id: membership.organization?.id || membership.organizationId,
        name: membership.organization?.name || membership.organizationName || "Workspace",
        role: membership.role,
      })).filter((org: Org) => org.id);
      if (!normalized.length) throw new Error("No organization membership found for this account.");
      setToken(access);
      setUser(profile.user || profile);
      setOrgs(normalized);
      setOrgId(normalized[0].id);
      setNotice("Welcome back. Your workspace is ready.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setLoginLoading(false);
    }
  }

  function logout() {
    sessionStorage.removeItem("worksphere_access_token");
    setToken(""); setUser(null); setOrgs([]); setProjects([]); setTasks([]);
    setOrgId(""); setSelectedProject(""); setError(""); setNotice("");
  }

  async function refresh() {
    if (!token || !orgId) return;
    setBusy(true);
    try {
      await loadProjects(token, orgId);
      if (selectedProject) await loadTasks(token, orgId, selectedProject);
      setNotice("Workspace refreshed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Refresh failed.");
    } finally { setBusy(false); }
  }

  async function createProject(event: React.FormEvent) {
    event.preventDefault();
    if (!projectName.trim()) return;
    setBusy(true); setError("");
    try {
      const data = await request("/projects", token, orgId, {
        method: "POST",
        body: JSON.stringify({ name: projectName.trim(), description: projectDescription.trim() || null, status: "PLANNING" }),
      });
      await loadProjects(token, orgId);
      if (data.project?.id) setSelectedProject(data.project.id);
      setProjectName(""); setProjectDescription(""); setShowProjectModal(false);
      setNotice("Project created successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Project creation failed.");
    } finally { setBusy(false); }
  }

  async function createTask(event: React.FormEvent) {
    event.preventDefault();
    if (!taskTitle.trim() || !selectedProject) return;
    setBusy(true); setError("");
    try {
      await request("/tasks", token, orgId, {
        method: "POST",
        body: JSON.stringify({
          projectId: selectedProject,
          title: taskTitle.trim(),
          description: taskDescription.trim() || null,
          priority: taskPriority,
          status: "TODO",
          dueDate: taskDueDate ? new Date(`${taskDueDate}T23:59:00`).toISOString() : null,
        }),
      });
      await loadTasks(token, orgId, selectedProject);
      setTaskTitle(""); setTaskDescription(""); setTaskPriority("MEDIUM"); setTaskDueDate("");
      setShowTaskModal(false); setNotice("Task added to your board.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Task creation failed.");
    } finally { setBusy(false); }
  }

  async function moveTask(task: Task) {
    const index = STATUSES.findIndex((status) => status.id === task.status);
    const next = STATUSES[index + 1];
    if (!next) return;
    setError("");
    try {
      await request(`/tasks/${task.id}`, token, orgId, {
        method: "PATCH",
        body: JSON.stringify({ version: task.version, status: next.id }),
      });
      await loadTasks(token, orgId, selectedProject);
      setNotice(`Task moved to ${next.label}.`);
    } catch (err: any) {
      if (err?.status === 409) {
        setError("This task changed elsewhere. The board has been refreshed with the latest version.");
        await loadTasks(token, orgId, selectedProject);
      } else {
        setError(err instanceof Error ? err.message : "Task update failed.");
      }
    }
  }

  const visibleTasks = useMemo(() => tasks.filter((task) =>
    task.title.toLowerCase().includes(searchText.toLowerCase())
  ), [tasks, searchText]);

  const doneCount = tasks.filter((task) => task.status === "DONE").length;
  const activeCount = tasks.filter((task) => task.status === "IN_PROGRESS").length;
  const overdueCount = tasks.filter((task) =>
    task.dueDate && new Date(task.dueDate) < new Date() && task.status !== "DONE"
  ).length;

  if (!token || !user) {
    return (
      <main className="min-h-screen flex items-center justify-center px-5 py-12"
        style={{ background: "radial-gradient(circle at 15% 15%,#e6e2ff,transparent 35%),radial-gradient(circle at 90% 85%,#dceeff,transparent 30%),#f7f8fc" }}>
        <div className="w-full max-w-[430px]">
          <div className="flex items-center justify-center gap-3 mb-8">
            <div className="brand-mark text-white">W</div>
            <span className="text-2xl font-extrabold tracking-tight">WorkSphere</span>
          </div>
          <div className="panel p-8 sm:p-9">
            <div className="mb-7">
              <div className="text-xs font-bold uppercase tracking-[.18em] mb-3" style={{ color: "#7569e8" }}>
                Your workspace, connected
              </div>
              <h1 className="text-3xl font-bold tracking-tight">
                {authMode === "register" ? "Create your account" : "Welcome back"}
              </h1>
              <p className="text-sm mt-2" style={{ color: "#7b8497" }}>
                {authMode === "register"
                  ? "Set up your account and organization."
                  : "Sign in to continue to your organization."}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl mb-6" style={{ background: "#f0efff" }}>
              <button type="button"
                onClick={() => { setAuthMode("login"); setError(""); }}
                className="py-2.5 rounded-lg text-sm font-semibold transition-all"
                style={{
                  background: authMode === "login" ? "#ffffff" : "transparent",
                  color: authMode === "login" ? "#6255dc" : "#858da0",
                  boxShadow: authMode === "login" ? "0 1px 5px rgba(40,40,80,.10)" : "none"
                }}>
                Sign In
              </button>
              <button type="button"
                onClick={() => { setAuthMode("register"); setError(""); }}
                className="py-2.5 rounded-lg text-sm font-semibold transition-all"
                style={{
                  background: authMode === "register" ? "#ffffff" : "transparent",
                  color: authMode === "register" ? "#6255dc" : "#858da0",
                  boxShadow: authMode === "register" ? "0 1px 5px rgba(40,40,80,.10)" : "none"
                }}>
                Create Account
              </button>
            </div>

            <form onSubmit={authMode === "register" ? handleRegister : handleLogin} className="space-y-4">
              {authMode === "register" && (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-2">Full name</label>
                    <input className="field" type="text" required minLength={2} maxLength={80}
                      value={registerName}
                      onChange={(e) => setRegisterName(e.target.value)}
                      placeholder="Your full name" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-2">Organization name</label>
                    <input className="field" type="text" required minLength={2} maxLength={80}
                      value={registerOrganization}
                      onChange={(e) => setRegisterOrganization(e.target.value)}
                      placeholder="Your company or team" />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold mb-2">Email address</label>
                <input className="field" type="email" required maxLength={254}
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="you@company.com" />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-2">Password</label>
                <input className="field" type="password" required
                  minLength={authMode === "register" ? 10 : 1}
                  maxLength={128}
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder={authMode === "register" ? "Minimum 10 characters" : "Enter your password"} />
                {authMode === "register" && (
                  <p className="text-[11px] mt-2" style={{ color: "#9299aa" }}>
                    Password must contain at least 10 characters.
                  </p>
                )}
              </div>

              {error && (
                <p className="text-xs text-red-600 flex gap-2">
                  <AlertCircle size={15}/>{error}
                </p>
              )}

              <button type="submit"
                className="primary-btn w-full py-3 flex items-center justify-center gap-2"
                disabled={loginLoading}>
                {loginLoading
                  ? (authMode === "register" ? "Creating account..." : "Signing in...")
                  : authMode === "register"
                    ? <>Create WorkSphere Account <ArrowRight size={16}/></>
                    : <>Sign in to WorkSphere <ArrowRight size={16}/></>}
              </button>
            </form>
            <div className="mt-7 pt-5 border-t text-xs flex items-center justify-center gap-2" style={{ borderColor: "#edf0f5", color: "#8790a2" }}>
              <ShieldCheck size={15}/> Secure organization-scoped access
            </div>
          </div>
          <p className="text-center text-xs mt-6" style={{ color: "#9299aa" }}>WorkSphere | Project management, in sync.</p>
        </div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="flex items-center gap-3 px-2 mb-10">
          <div className="brand-mark">W</div>
          <div className="brand-label">
            <div className="font-extrabold tracking-tight text-[17px]">WorkSphere</div>
            <div className="text-[10px] text-indigo-200 tracking-[.14em] uppercase">Work in sync</div>
          </div>
        </div>

        <div className="sidebar-caption text-[10px] font-bold uppercase tracking-[.16em] text-[#777a99] px-3 mb-3">Workspace</div>
        {[
          { label: "Overview", icon: LayoutDashboard },
          { label: "Projects", icon: FolderKanban },
          { label: "My tasks", icon: ClipboardList },
          { label: "Activity", icon: Activity },
          { label: "Analytics", icon: BriefcaseBusiness },
          { label: "Notifications", icon: Bell },
          { label: "Workflows", icon: Command },
        ].map(({ label, icon: Icon }) => (
          <button key={label} className={`nav-item ${activeNav === label ? "active" : ""}`}
            onClick={() => setActiveNav(label)}>
            <Icon size={17}/><span className="nav-label">{label}</span>
          </button>
        ))}

        <div className="sidebar-caption text-[10px] font-bold uppercase tracking-[.16em] text-[#777a99] px-3 mt-9 mb-3">Manage</div>
        {[
          { label: "Team", icon: Users },
          { label: "Settings", icon: Settings },
        ].map(({ label, icon: Icon }) => (
          <button key={label} className={`nav-item ${activeNav === label ? "active" : ""}`}
            onClick={() => setActiveNav(label)}>
            <Icon size={17}/><span className="nav-label">{label}</span>
          </button>
        ))}

        <div className="mt-auto">
          <div className="rounded-xl p-3 mb-4 org-label" style={{ background: "#252640" }}>
            <div className="text-[10px] uppercase tracking-wider text-[#999bb7] mb-2">Current organization</div>
            <div className="text-xs font-semibold truncate">{currentOrg?.name || "Workspace"}</div>
            <div className="text-[10px] text-[#999bb7] mt-1">{currentOrg?.role || "Member"}</div>
          </div>
          <button className="nav-item" onClick={logout}><LogOut size={17}/><span className="nav-label">Sign out</span></button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="flex items-center gap-3 min-w-0">
            <div className="mobile-hide text-xs" style={{ color: "#9aa1b0" }}>Workspace /</div>
            <div className="text-sm font-semibold truncate">{activeNav}</div>
            <span className="mobile-hide text-[10px] px-2 py-1 rounded-md font-semibold" style={{ background: "#f0edff", color: "#695be1" }}>LIVE</span>
          </div>
          <div className="flex items-center gap-3">
            <select className="field !w-auto !py-2 text-xs max-w-[170px]" value={orgId}
              onChange={(e) => { setOrgId(e.target.value); setSelectedProject(""); }}>
              {orgs.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
            <button className="secondary-btn !p-2" onClick={refresh} title="Refresh workspace"><RefreshCw size={15} className={busy ? "animate-spin" : ""}/></button>
            <div className="w-8 h-8 rounded-full grid place-items-center text-xs font-bold"
              style={{ background: "#e8e5ff", color: "#5e50d4" }}>{initials(user.name)}</div>
          </div>
        </header>

        <div className="content">
          {error && <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 flex items-center gap-2"><AlertCircle size={16}/>{error}<button className="ml-auto" onClick={() => setError("")}><X size={15}/></button></div>}
          {notice && <div className="mb-5 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-xs text-green-700 flex items-center gap-2"><CheckCircle2 size={16}/>{notice}<button className="ml-auto" onClick={() => setNotice("")}><X size={15}/></button></div>}

          {activeNav === "Projects" ? (
            <section>
              <div className="flex flex-wrap justify-between items-start gap-4 mb-7">
                <div>
                  <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>WORKSPACE</div>
                  <h1 className="text-3xl font-bold tracking-tight">Projects</h1>
                  <p className="text-sm mt-2" style={{ color: "#858da0" }}>All projects in your organization.</p>
                </div>
                <button className="primary-btn flex items-center gap-2" onClick={() => setShowProjectModal(true)}>
                  <Plus size={15}/> New project
                </button>
              </div>
              {loading ? <div className="panel p-8 text-center text-sm">Loading projects...</div> :
                projects.length === 0 ? <div className="panel p-10 text-center text-sm">No projects yet. Create your first project.</div> :
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {projects.map((project) => (
                    <button key={project.id} onClick={() => { setSelectedProject(project.id); setActiveNav("Overview"); }}
                      className="panel p-5 text-left hover:shadow-md transition">
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-10 h-10 rounded-xl grid place-items-center" style={{ background: "#eeebff", color: "#705fe1" }}>
                          <FolderKanban size={19}/>
                        </div>
                        <span className="text-[10px] font-semibold rounded-full px-2 py-1" style={{ background: "#f0edff", color: "#695be1" }}>{project.status}</span>
                      </div>
                      <h2 className="font-bold text-base">{project.name}</h2>
                      <p className="text-xs mt-2 line-clamp-2" style={{ color: "#858da0" }}>{project.description || "No project description provided."}</p>
                      <div className="flex items-center justify-between mt-5 pt-4 border-t text-xs" style={{ borderColor: "#edf0f5", color: "#858da0" }}>
                        <span>{dateLabel(project.createdAt)}</span><span className="font-semibold" style={{ color: "#695be1" }}>Open project <ArrowRight size={12} className="inline"/></span>
                      </div>
                    </button>
                  ))}
                </div>
              }
            </section>
          ) : activeNav === "My tasks" ? (
            <section>
              <div className="mb-7">
                <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>PERSONAL WORKSPACE</div>
                <h1 className="text-3xl font-bold tracking-tight">My tasks</h1>
                <p className="text-sm mt-2" style={{ color: "#858da0" }}>Tasks assigned to you in the currently selected project.</p>
              </div>
              <div className="panel p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                  <div className="font-bold text-sm">{projects.find(p => p.id === selectedProject)?.name || "Selected project"}</div>
                  <span className="text-xs" style={{ color: "#858da0" }}>{tasks.filter(t => t.assignee?.id === user?.id).length} assigned to you</span>
                </div>
                {tasks.filter(t => t.assignee?.id === user?.id).length === 0 ?
                  <div className="text-center py-10 text-sm" style={{ color: "#9299aa" }}>No tasks assigned to you in this project.</div> :
                  <div className="space-y-3">
                    {tasks.filter(t => t.assignee?.id === user?.id).map(task => (
                      <div key={task.id} className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "#edf0f5" }}>
                        <div>
                          <div className="font-semibold text-sm">{task.title}</div>
                          <div className="text-xs mt-1" style={{ color: "#9299aa" }}>{task.description || "No description"}</div>
                        </div>
                        <div className="flex items-center gap-2 text-[10px]">
                          <span className="rounded-full px-2 py-1" style={{ background: "#f0edff", color: "#695be1" }}>{task.status.replace("_", " ")}</span>
                          <span style={{ color: PRIORITY_COLORS[task.priority] }}>{task.priority}</span>
                          <span style={{ color: "#9299aa" }}>{dateLabel(task.dueDate)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                }
              </div>
            </section>
          ) : activeNav === "Activity" ? (
            <section>
              <div className="mb-7">
                <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>WORKSPACE HISTORY</div>
                <h1 className="text-3xl font-bold tracking-tight">Activity</h1>
                <p className="text-sm mt-2" style={{ color: "#858da0" }}>Recent organization activity and updates.</p>
              </div>
              <div className="panel p-5">
                {pageLoading ? <div className="py-10 text-center text-sm">Loading activity...</div> :
                  activityItems.length === 0 ? <div className="py-10 text-center text-sm" style={{ color: "#9299aa" }}>No activity recorded yet.</div> :
                  <div className="space-y-4">
                    {activityItems.map((item) => (
                      <div key={item.id} className="flex gap-3 border-b pb-4" style={{ borderColor: "#edf0f5" }}>
                        <div className="w-9 h-9 rounded-full grid place-items-center shrink-0" style={{ background: "#eeebff", color: "#705fe1" }}><Activity size={16}/></div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold">{item.actor?.name || "Workspace member"}</div>
                          <div className="text-xs mt-1" style={{ color: "#858da0" }}>{String(item.action || "Updated workspace").replaceAll("_", " ")}</div>
                          <div className="text-xs mt-1" style={{ color: "#9299aa" }}>{item.project?.name || item.task?.title || "Organization"} | {item.createdAt ? new Date(item.createdAt).toLocaleString() : ""}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                }
              </div>
            </section>
          ) : activeNav === "Analytics" ? (
            <section>
              <div className="flex flex-wrap items-start justify-between gap-4 mb-7">
                <div>
                  <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>ORGANIZATION PERFORMANCE</div>
                  <h1 className="text-3xl font-bold tracking-tight">Analytics</h1>
                  <p className="text-sm mt-2" style={{ color: "#858da0" }}>
                    Live task insights across {currentOrg?.name || "your organization"}.
                  </p>
                </div>
                <button className="secondary-btn flex items-center gap-2"
                  disabled={analyticsLoading}
                  onClick={() => void loadAnalytics(token, orgId)}>
                  <RefreshCw size={14} className={analyticsLoading ? "animate-spin" : ""}/>
                  Refresh analytics
                </button>
              </div>

              {analyticsLoading && !analyticsSummary ? (
                <div className="panel p-10 text-center text-sm" style={{ color: "#858da0" }}>
                  Loading organization analytics...
                </div>
              ) : analyticsSummary ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
                    {[
                      { label: "Total tasks", value: analyticsSummary.total_tasks, detail: "Across all projects" },
                      { label: "Completed", value: analyticsSummary.by_status.DONE || 0, detail: "Tasks marked done" },
                      { label: "Completion rate", value: `${analyticsSummary.completion_rate_percent}%`, detail: "Organization-wide" },
                      { label: "Total projects", value: analyticsSummary.unique_projects, detail: "Projects with tasks" },
                    ].map((metric) => (
                      <div className="stat-card" key={metric.label}>
                        <div className="text-xs" style={{ color: "#7f889a" }}>{metric.label}</div>
                        <div className="text-3xl font-bold mt-3">{metric.value}</div>
                        <div className="text-[10px] mt-2" style={{ color: "#9aa1b0" }}>{metric.detail}</div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 mb-6">
                    <div className="panel p-5">
                      <h2 className="font-bold text-sm mb-5">Task status breakdown</h2>
                      <div className="space-y-4">
                        {Object.entries(analyticsSummary.by_status).map(([status, count]) => {
                          const percentage = analyticsSummary.total_tasks
                            ? count / analyticsSummary.total_tasks * 100 : 0;
                          const color = STATUSES.find((item) => item.id === status)?.color || "#9299aa";
                          return (
                            <div key={status}>
                              <div className="flex justify-between text-xs mb-2">
                                <span>{status.replaceAll("_", " ")}</span>
                                <span>{count} · {Math.round(percentage)}%</span>
                              </div>
                              <div className="h-2 rounded-full overflow-hidden" style={{ background: "#edf0f5" }}>
                                <div className="h-full rounded-full" style={{ width: `${percentage}%`, background: color }}/>
                              </div>
                            </div>
                          );
                        })}
                        {analyticsSummary.total_tasks === 0 && (
                          <p className="text-xs py-5 text-center" style={{ color: "#9299aa" }}>No tasks available yet.</p>
                        )}
                      </div>
                    </div>

                    <div className="panel p-5">
                      <h2 className="font-bold text-sm mb-5">Priority distribution</h2>
                      <div className="space-y-4">
                        {Object.entries(analyticsSummary.by_priority).map(([priority, count]) => {
                          const percentage = analyticsSummary.total_tasks
                            ? count / analyticsSummary.total_tasks * 100 : 0;
                          return (
                            <div key={priority}>
                              <div className="flex justify-between text-xs mb-2">
                                <span>{priority}</span>
                                <span>{count} · {Math.round(percentage)}%</span>
                              </div>
                              <div className="h-2 rounded-full overflow-hidden" style={{ background: "#edf0f5" }}>
                                <div className="h-full rounded-full" style={{
                                  width: `${percentage}%`,
                                  background: PRIORITY_COLORS[priority] || "#9299aa"
                                }}/>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="stat-card">
                      <div className="text-xs" style={{ color: "#7f889a" }}>Assigned tasks</div>
                      <div className="text-2xl font-bold mt-3">{analyticsSummary.assigned_tasks}</div>
                    </div>
                    <div className="stat-card">
                      <div className="text-xs" style={{ color: "#7f889a" }}>Unassigned tasks</div>
                      <div className="text-2xl font-bold mt-3">{analyticsSummary.unassigned_tasks}</div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="panel p-10 text-center text-sm" style={{ color: "#9299aa" }}>
                  Analytics data is not available. Please refresh to try again.
                </div>
              )}
            </section>          ) : activeNav === "Notifications" ? (
            <section>
              <div className="flex flex-wrap justify-between items-start gap-3 mb-7">
                <div>
                  <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>YOUR WORKSPACE</div>
                  <h1 className="text-3xl font-bold tracking-tight">Notifications</h1>
                  <p className="text-sm mt-2" style={{ color: "#858da0" }}>{unreadCount} unread notifications.</p>
                </div>
                <button className="secondary-btn" disabled={!unreadCount} onClick={markAllNotificationsRead}>Mark all as read</button>
              </div>
              <div className="panel p-5">
                {pageLoading ? <div className="py-10 text-center text-sm">Loading notifications...</div> :
                  notifications.length === 0 ? <div className="py-10 text-center text-sm" style={{ color: "#9299aa" }}>You're all caught up. No notifications.</div> :
                  <div className="space-y-3">
                    {notifications.map(item => (
                      <div key={item.id} className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "#edf0f5", background: item.readAt ? "#fff" : "#f8f7ff" }}>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">{item.title || item.type || "Notification"}</div>
                          <p className="text-xs mt-1" style={{ color: "#858da0" }}>{item.message || item.body || "You have a workspace update."}</p>
                          <p className="text-[10px] mt-2" style={{ color: "#9299aa" }}>{item.createdAt ? new Date(item.createdAt).toLocaleString() : ""}</p>
                        </div>
                        {!item.readAt && <button className="secondary-btn !py-2" onClick={() => markNotificationRead(item.id)}>Mark read</button>}
                      </div>
                    ))}
                  </div>
                }
              </div>
            </section>
          ) : activeNav === "Workflows" ? (
            <section>
              <div className="mb-7">
                <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>WORKSPACE AUTOMATION</div>
                <h1 className="text-3xl font-bold tracking-tight">Workflow rules</h1>
                <p className="text-sm mt-2" style={{ color: "#858da0" }}>Manage saved workflow rules. Execution automation is not enabled in this build.</p>
              </div>
              <div className="panel p-5">
                {pageLoading ? <div className="py-10 text-center text-sm">Loading workflow rules...</div> :
                  workflowRules.length === 0 ? <div className="py-10 text-center text-sm" style={{ color: "#9299aa" }}>No workflow rules created yet.</div> :
                  <div className="space-y-3">
                    {workflowRules.map(rule => (
                      <div key={rule.id} className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "#edf0f5" }}>
                        <div>
                          <div className="text-sm font-semibold">{rule.name}</div>
                          <div className="text-xs mt-1" style={{ color: "#858da0" }}>Trigger: {rule.trigger}</div>
                          <div className="text-[10px] mt-1" style={{ color: "#9299aa" }}>Created by {rule.creator?.name || "Workspace member"}</div>
                        </div>
                        <button className="secondary-btn !py-2" onClick={() => toggleWorkflow(rule)}>{rule.isActive ? "Disable rule" : "Enable rule"}</button>
                      </div>
                    ))}
                  </div>
                }
              </div>
            </section>
          ) : activeNav === "Settings" ? (
            <section>
              <div className="mb-7">
                <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>PREFERENCES & ACCOUNT</div>
                <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
                <p className="text-sm mt-2" style={{ color: "#858da0" }}>
                  Manage your profile information and workspace details.
                </p>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 mb-6">
                <div className="panel p-6 xl:col-span-2">
                  <div className="flex items-center gap-3 mb-6">
                    <div className="w-11 h-11 rounded-xl grid place-items-center" style={{ background: "#eeebff", color: "#705fe1" }}>
                      <Users size={21}/>
                    </div>
                    <div>
                      <h2 className="font-bold text-base">Personal profile</h2>
                      <p className="text-xs mt-1" style={{ color: "#9299aa" }}>Your account information</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                      <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Full name</div>
                      <div className="text-sm font-semibold">{user?.name || "Not available"}</div>
                    </div>
                    <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                      <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Email address</div>
                      <div className="text-sm font-semibold break-all">{user?.email || "Not available"}</div>
                    </div>
                    <div className="rounded-xl p-4 sm:col-span-2" style={{ background: "#f8f9fc" }}>
                      <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Account ID</div>
                      <div className="text-xs font-mono break-all">{user?.id || "Not available"}</div>
                    </div>
                  </div>
                  <p className="text-xs mt-4" style={{ color: "#9299aa" }}>
                    Profile details are currently displayed in read-only mode.
                  </p>
                </div>

                <div className="panel p-6">
                  <div className="w-11 h-11 rounded-xl grid place-items-center mb-4" style={{ background: "#eaf8f1", color: "#219765" }}>
                    <ShieldCheck size={21}/>
                  </div>
                  <h2 className="font-bold text-base">Account status</h2>
                  <p className="text-xs mt-1" style={{ color: "#9299aa" }}>Your current session</p>
                  <div className="flex items-center gap-2 mt-6 text-sm font-semibold">
                    <span className="w-2 h-2 rounded-full" style={{ background: "#22a06b" }}/>
                    Signed in
                  </div>
                  <div className="text-xs mt-2" style={{ color: "#9299aa" }}>Your WorkSphere account is active in this session.</div>
                </div>
              </div>

              <div className="panel p-6 mb-6">
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-11 h-11 rounded-xl grid place-items-center" style={{ background: "#fff4e8", color: "#d58b35" }}>
                    <BriefcaseBusiness size={21}/>
                  </div>
                  <div>
                    <h2 className="font-bold text-base">Workspace information</h2>
                    <p className="text-xs mt-1" style={{ color: "#9299aa" }}>Your current organization</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                    <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Organization name</div>
                    <div className="text-sm font-semibold">{currentOrg?.name || "No workspace selected"}</div>
                  </div>
                  <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                    <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Your workspace role</div>
                    <div className="text-sm font-semibold">{currentOrg?.role || "Not available"}</div>
                  </div>
                  <div className="rounded-xl p-4 sm:col-span-2" style={{ background: "#f8f9fc" }}>
                    <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Organization ID</div>
                    <div className="text-xs font-mono break-all">{currentOrg?.id || "Not available"}</div>
                  </div>
                </div>
              </div>

              <div className="panel p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-bold text-base">Sign out</h2>
                    <p className="text-xs mt-1" style={{ color: "#9299aa" }}>
                      End your current WorkSphere session on this device.
                    </p>
                  </div>
                  <button
                    className="secondary-btn flex items-center gap-2"
                    onClick={logout}
                  >
                    <LogOut size={15}/> Sign out
                  </button>
                </div>
              </div>
            </section>
          ) : activeNav === "Settings" ? (
            <section>
              <div className="mb-7">
                <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>PREFERENCES & ACCOUNT</div>
                <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
                <p className="text-sm mt-2" style={{ color: "#858da0" }}>
                  Manage your profile information and workspace details.
                </p>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 mb-6">
                <div className="panel p-6 xl:col-span-2">
                  <div className="flex items-center gap-3 mb-6">
                    <div className="w-11 h-11 rounded-xl grid place-items-center" style={{ background: "#eeebff", color: "#705fe1" }}>
                      <Users size={21}/>
                    </div>
                    <div>
                      <h2 className="font-bold text-base">Personal profile</h2>
                      <p className="text-xs mt-1" style={{ color: "#9299aa" }}>Your account information</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                      <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Full name</div>
                      <div className="text-sm font-semibold">{user?.name || "Not available"}</div>
                    </div>
                    <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                      <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Email address</div>
                      <div className="text-sm font-semibold break-all">{user?.email || "Not available"}</div>
                    </div>
                    <div className="rounded-xl p-4 sm:col-span-2" style={{ background: "#f8f9fc" }}>
                      <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Account ID</div>
                      <div className="text-xs font-mono break-all">{user?.id || "Not available"}</div>
                    </div>
                  </div>
                  <p className="text-xs mt-4" style={{ color: "#9299aa" }}>
                    Profile details are currently displayed in read-only mode.
                  </p>
                </div>

                <div className="panel p-6">
                  <div className="w-11 h-11 rounded-xl grid place-items-center mb-4" style={{ background: "#eaf8f1", color: "#219765" }}>
                    <ShieldCheck size={21}/>
                  </div>
                  <h2 className="font-bold text-base">Account status</h2>
                  <p className="text-xs mt-1" style={{ color: "#9299aa" }}>Your current session</p>
                  <div className="flex items-center gap-2 mt-6 text-sm font-semibold">
                    <span className="w-2 h-2 rounded-full" style={{ background: "#22a06b" }}/>
                    Signed in
                  </div>
                  <div className="text-xs mt-2" style={{ color: "#9299aa" }}>Your WorkSphere account is active in this session.</div>
                </div>
              </div>

              <div className="panel p-6 mb-6">
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-11 h-11 rounded-xl grid place-items-center" style={{ background: "#fff4e8", color: "#d58b35" }}>
                    <BriefcaseBusiness size={21}/>
                  </div>
                  <div>
                    <h2 className="font-bold text-base">Workspace information</h2>
                    <p className="text-xs mt-1" style={{ color: "#9299aa" }}>Your current organization</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                    <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Organization name</div>
                    <div className="text-sm font-semibold">{currentOrg?.name || "No workspace selected"}</div>
                  </div>
                  <div className="rounded-xl p-4" style={{ background: "#f8f9fc" }}>
                    <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Your workspace role</div>
                    <div className="text-sm font-semibold">{currentOrg?.role || "Not available"}</div>
                  </div>
                  <div className="rounded-xl p-4 sm:col-span-2" style={{ background: "#f8f9fc" }}>
                    <div className="text-xs mb-2" style={{ color: "#9299aa" }}>Organization ID</div>
                    <div className="text-xs font-mono break-all">{currentOrg?.id || "Not available"}</div>
                  </div>
                </div>
              </div>

              <div className="panel p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="font-bold text-base">Sign out</h2>
                    <p className="text-xs mt-1" style={{ color: "#9299aa" }}>
                      End your current WorkSphere session on this device.
                    </p>
                  </div>
                  <button
                    className="secondary-btn flex items-center gap-2"
                    onClick={logout}
                  >
                    <LogOut size={15}/> Sign out
                  </button>
                </div>
              </div>
            </section>
          ) : activeNav === "Team" ? (
            <section>
              <div className="flex flex-wrap items-start justify-between gap-4 mb-7">
                <div>
                  <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>
                    ORGANIZATION MANAGEMENT
                  </div>
                  <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight">
                    Your team
                  </h1>
                  <p className="text-sm mt-2" style={{ color: "#858da0" }}>
                    Manage your organization members and access roles.
                  </p>
                </div>

                <button
                  className="secondary-btn flex items-center gap-2"
                  onClick={loadMembers}
                  disabled={teamLoading}
                >
                  <RefreshCw size={15} className={teamLoading ? "animate-spin" : ""} />
                  Refresh members
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                <div className="stat-card">
                  <div className="text-xs" style={{ color: "#7f889a" }}>Total members</div>
                  <div className="text-3xl font-bold mt-3">{teamMembers.length}</div>
                  <div className="text-[10px] mt-2" style={{ color: "#9aa1b0" }}>In this organization</div>
                </div>

                <div className="stat-card">
                  <div className="text-xs" style={{ color: "#7f889a" }}>Active members</div>
                  <div className="text-3xl font-bold mt-3">
                    {teamMembers.filter((member) => member.user.isActive).length}
                  </div>
                  <div className="text-[10px] mt-2" style={{ color: "#9aa1b0" }}>Accounts currently active</div>
                </div>

                <div className="stat-card">
                  <div className="text-xs" style={{ color: "#7f889a" }}>Your workspace role</div>
                  <div className="text-xl font-bold mt-4">{currentOrg?.role || "MEMBER"}</div>
                  <div className="text-[10px] mt-2" style={{ color: "#9aa1b0" }}>
                    {canManageTeam ? "Team management access" : "Standard workspace access"}
                  </div>
                </div>
              </div>

              <section className="panel p-5">
                <div className="flex items-center justify-between gap-3 mb-5">
                  <div>
                    <h2 className="font-bold text-[15px]">Organization members</h2>
                    <p className="text-xs mt-1" style={{ color: "#9098a8" }}>
                      People with access to this workspace
                    </p>
                  </div>
                  <Users size={20} style={{ color: "#705fe1" }} />
                </div>

                {teamLoading ? (
                  <div className="text-center py-12 text-sm" style={{ color: "#9299aa" }}>
                    Loading team members...
                  </div>
                ) : teamMembers.length === 0 ? (
                  <div className="text-center py-12">
                    <Users size={30} className="mx-auto mb-3" style={{ color: "#b5b9c7" }} />
                    <p className="text-sm font-semibold">No members found</p>
                    <p className="text-xs mt-1" style={{ color: "#9299aa" }}>
                      This organization does not have any listed members.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {teamMembers.map((member) => {
                      const isSelf = member.user.id === user.id;
                      const canManageTarget =
                        canManageTeam &&
                        !isSelf &&
                        (isOwner || !["OWNER", "ADMIN"].includes(member.role));

                      const roleOptions = isOwner
                        ? ["OWNER", "ADMIN", "PROJECT_MANAGER", "MEMBER", "AUDITOR"]
                        : ["PROJECT_MANAGER", "MEMBER", "AUDITOR"];

                      return (
                        <div
                          key={member.user.id}
                          className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-xl border p-4"
                          style={{ borderColor: "#edf0f5" }}
                        >
                          <div
                            className="w-11 h-11 rounded-full grid place-items-center text-xs font-bold shrink-0"
                            style={{ background: "#eeeaff", color: "#6658d5" }}
                          >
                            {initials(member.user.name)}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold">
                                {member.user.name}
                              </span>
                              {isSelf && (
                                <span className="text-[9px] px-2 py-1 rounded-md"
                                  style={{ background: "#eeeaff", color: "#6658d5" }}>
                                  YOU
                                </span>
                              )}
                            </div>
                            <div className="text-xs mt-1 truncate" style={{ color: "#9299aa" }}>
                              {member.user.email}
                            </div>
                            <div className="text-[10px] mt-2" style={{ color: "#a0a6b4" }}>
                              Joined {member.joinedAt
                                ? new Date(member.joinedAt).toLocaleDateString()
                                : "Unknown"}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="text-[10px] font-semibold px-2.5 py-1.5 rounded-lg"
                              style={{
                                background: member.user.isActive ? "#e6f7ef" : "#fff0f0",
                                color: member.user.isActive ? "#27835f" : "#c0525b",
                              }}
                            >
                              {member.user.isActive ? "Active" : "Inactive"}
                            </span>

                            {canManageTarget ? (
                              <>
                                <select
                                  className="field !w-auto !py-2 text-xs"
                                  value={member.role}
                                  disabled={teamBusyId === member.user.id}
                                  onChange={(event) =>
                                    changeMemberRole(member, event.target.value)
                                  }
                                >
                                  {roleOptions.map((role) => (
                                    <option key={role} value={role}>{role.replace("_", " ")}</option>
                                  ))}
                                </select>

                                <button
                                  className="secondary-btn !py-2 !px-3 text-xs"
                                  disabled={teamBusyId === member.user.id}
                                  onClick={() => removeMember(member)}
                                  style={{ color: "#c0525b" }}
                                >
                                  {teamBusyId === member.user.id ? "Please wait..." : "Remove"}
                                </button>
                              </>
                            ) : (
                              <span
                                className="text-[10px] font-semibold px-3 py-2 rounded-lg"
                                style={{ background: "#f1f2f7", color: "#737d90" }}
                              >
                                {member.role.replace("_", " ")}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              <div className="mt-5 text-xs" style={{ color: "#9299aa" }}>
                {canManageTeam
                  ? "You can manage member access according to your organization role."
                  : "Contact an organization owner or admin to change member access."}
              </div>
            </section>
          ) : (
            <>
            <div className="flex flex-wrap items-start justify-between gap-4 mb-8">
            <div>
              <div className="text-xs font-semibold mb-2" style={{ color: "#8b92a3" }}>SUNDAY, {new Date().toLocaleDateString("en", { month: "long", day: "numeric", year: "numeric" }).toUpperCase()}</div>
              <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight">Good to see you, {user.name?.split(" ")[0]} <span>!</span></h1>
              <p className="text-sm mt-2" style={{ color: "#858da0" }}>Here's what's happening across your workspace today.</p>
            </div>
            <div className="flex gap-2">
              <button className="secondary-btn flex items-center gap-2" onClick={() => setShowProjectModal(true)}><Plus size={15}/> New project</button>
              <button className="primary-btn flex items-center gap-2" onClick={() => setShowTaskModal(true)} disabled={!selectedProject}><Plus size={16}/> Add task</button>
            </div>
          </div>

          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mb-7">
            {[
              { label: "Total projects", value: projects.length, icon: BriefcaseBusiness, tint: "#eeeaff", color: "#705fe1", note: "In this organization" },
              { label: "Total tasks", value: tasks.length, icon: ClipboardList, tint: "#e8f1ff", color: "#5882d9", note: "Selected project" },
              { label: "In progress", value: activeCount, icon: Clock3, tint: "#fff3df", color: "#d99b38", note: "Currently active" },
              { label: "Completed", value: doneCount, icon: CheckCircle2, tint: "#e3f6ee", color: "#3b9c78", note: `${overdueCount} overdue` },
            ].map((stat) => (
              <div className="stat-card" key={stat.label}>
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-medium" style={{ color: "#7f889a" }}>{stat.label}</span>
                  <div className="w-9 h-9 rounded-xl grid place-items-center" style={{ background: stat.tint, color: stat.color }}><stat.icon size={18}/></div>
                </div>
                <div className="text-3xl font-bold tracking-tight">{stat.value}</div>
                <div className="text-[10px] mt-2" style={{ color: "#9aa1b0" }}>{stat.note}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_290px] gap-5 mb-7">
            <section className="panel p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div>
                  <h2 className="font-bold text-[15px]">Your projects</h2>
                  <p className="text-xs mt-1" style={{ color: "#9098a8" }}>Projects in your organization</p>
                </div>
                <button className="text-xs font-semibold flex items-center gap-1" style={{ color: "#695be1" }} onClick={() => setActiveNav("Projects")}>View all <ArrowRight size={14}/></button>
              </div>
              {loading ? <div className="text-sm py-8 text-center" style={{ color: "#9299aa" }}>Loading projects...</div> :
                projects.length === 0 ? (
                  <div className="py-9 text-center">
                    <FolderKanban size={28} className="mx-auto mb-3" style={{ color: "#b5b9c7" }}/>
                    <p className="text-sm font-semibold">No projects yet</p>
                    <p className="text-xs mt-1 mb-4" style={{ color: "#9299aa" }}>Create your first project to get started.</p>
                    <button className="primary-btn" onClick={() => setShowProjectModal(true)}>Create project</button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {projects.slice(0, 5).map((project) => (
                      <button key={project.id} onClick={() => { setSelectedProject(project.id); setActiveNav("Overview"); }}
                        className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition ${selectedProject === project.id ? "border-violet-200 bg-violet-50/60" : "border-transparent hover:bg-slate-50"}`}>
                        <div className="w-10 h-10 rounded-xl grid place-items-center" style={{ background: "#eeebff", color: "#705fe1" }}><FolderKanban size={18}/></div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold truncate">{project.name}</div>
                          <div className="text-[11px] mt-1 truncate" style={{ color: "#9299aa" }}>{project.description || "No description added"}</div>
                        </div>
                        <span className="text-[10px] px-2 py-1 rounded-md" style={{ background: "#f1f2f7", color: "#737d90" }}>{project.status}</span>
                        <ArrowRight size={14} style={{ color: "#a4aabb" }}/>
                      </button>
                    ))}
                  </div>
                )
              }
            </section>

            <section className="panel p-5">
              <div className="flex items-center gap-2 mb-5"><div className="w-8 h-8 rounded-lg grid place-items-center" style={{ background: "#f0edff", color: "#6e60dc" }}><Sparkles size={17}/></div><h2 className="font-bold text-[15px]">Workspace pulse</h2></div>
              <div className="text-xs mb-2" style={{ color: "#858da0" }}>Task completion</div>
              <div className="flex items-end justify-between mb-2"><span className="text-3xl font-bold">{tasks.length ? Math.round(doneCount / tasks.length * 100) : 0}%</span><span className="text-[11px]" style={{ color: "#9299aa" }}>{doneCount} of {tasks.length} tasks</span></div>
              <div className="h-2 rounded-full overflow-hidden" style={{ background: "#eff0f5" }}><div className="h-full rounded-full" style={{ width: `${tasks.length ? doneCount / tasks.length * 100 : 0}%`, background: "linear-gradient(90deg,#7568ed,#48b18b)" }}/></div>
              <div className="border-t mt-6 pt-5 space-y-4" style={{ borderColor: "#edf0f5" }}>
                <div className="flex justify-between text-xs"><span style={{ color: "#858da0" }}>To do</span><b>{tasks.filter(t => t.status === "TODO").length}</b></div>
                <div className="flex justify-between text-xs"><span style={{ color: "#858da0" }}>In review</span><b>{tasks.filter(t => t.status === "IN_REVIEW").length}</b></div>
                <div className="flex justify-between text-xs"><span style={{ color: "#858da0" }}>Overdue</span><b style={{ color: overdueCount ? "#d65f69" : "#172033" }}>{overdueCount}</b></div>
              </div>
            </section>
          </div>

          <section className="panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="font-bold text-[15px]">Task board</h2>
                <p className="text-xs mt-1" style={{ color: "#9098a8" }}>Track work from backlog to completion</p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#9aa1b0" }}/>
                  <input className="field !w-[165px] !pl-8 !py-2" placeholder="Search tasks..." value={searchText} onChange={(e) => setSearchText(e.target.value)}/>
                </div>
                <button className="secondary-btn !p-2" onClick={() => loadTasks(token, orgId, selectedProject)}><RefreshCw size={14}/></button>
              </div>
            </div>
            {!selectedProject ? (
              <div className="text-center py-10 text-sm" style={{ color: "#9299aa" }}>Select or create a project to see its tasks.</div>
            ) : (
              <div className="flex gap-3 overflow-x-auto pb-3">
                {STATUSES.map((status) => {
                  const columnTasks = visibleTasks.filter((task) => task.status === status.id);
                  return (
                    <div className="kanban-column" key={status.id}>
                      <div className="flex items-center justify-between px-1 mb-1">
                        <div className="flex items-center gap-2 text-xs font-bold">
                          <span className="w-2 h-2 rounded-full" style={{ background: status.color }}/>
                          {status.label}
                          <span className="text-[10px] rounded-md px-1.5 py-0.5" style={{ background: "#e5e7ef", color: "#7f8798" }}>{columnTasks.length}</span>
                        </div>
                        {status.id === "TODO" && <button onClick={() => setShowTaskModal(true)} style={{ color: "#8a91a1" }}><Plus size={15}/></button>}
                      </div>
                      {columnTasks.map((task) => (
                        <article className="task-card" key={task.id}>
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-[9px] font-bold tracking-wider" style={{ color: PRIORITY_COLORS[task.priority] || "#8b95a7" }}>{task.priority}</span>
                            <span className="text-[9px]" style={{ color: "#a0a6b4" }}>v{task.version}</span>
                          </div>
                          <h3 className="text-xs font-semibold leading-5">{task.title}</h3>
                          {task.description && <p className="text-[10px] mt-1 line-clamp-2" style={{ color: "#9299aa" }}>{task.description}</p>}
                          <div className="flex items-center justify-between mt-4 pt-3 border-t" style={{ borderColor: "#f0f1f5" }}>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <div className="w-5 h-5 rounded-full grid place-items-center text-[8px] font-bold" style={{ background: "#eeeaff", color: "#6b5ddd" }}>{initials(task.assignee?.name || task.creator?.name)}</div>
                              <span className="text-[9px] truncate" style={{ color: "#9299aa" }}>{task.assignee?.name || "Unassigned"}</span>
                            </div>
                            <span className="text-[9px] flex items-center gap-1 whitespace-nowrap" style={{ color: "#9299aa" }}><CalendarDays size={10}/>{dateLabel(task.dueDate)}</span>
                          </div>
                          {status.id !== "DONE" && <button onClick={() => moveTask(task)} className="w-full mt-3 rounded-lg py-2 text-[10px] font-semibold flex items-center justify-center gap-1" style={{ background: "#f1efff", color: "#6558d5" }}>Move to {STATUSES[STATUSES.findIndex(s => s.id === status.id) + 1]?.label} <ArrowRight size={11}/></button>}
                        </article>
                      ))}
                      {columnTasks.length === 0 && <div className="text-center text-[10px] py-8" style={{ color: "#a3a9b6" }}>No tasks here</div>}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <div className="flex items-center justify-between mt-6 text-[10px]" style={{ color: "#a1a7b4" }}>
            <span>WorkSphere | Organization-scoped workspace</span>
            <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500"/> API connected</span>
          </div>
            </>
          )}
        </div>
      </main>

      {showTaskModal && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowTaskModal(false); }}>
          <form className="modal space-y-4" onSubmit={createTask}>
            <div className="flex items-start justify-between"><div><h2 className="text-lg font-bold">Create a task</h2><p className="text-xs mt-1" style={{ color: "#9299aa" }}>Add a new item to your project board.</p></div><button type="button" onClick={() => setShowTaskModal(false)}><X size={19}/></button></div>
            <div><label className="text-xs font-semibold block mb-2">Task title</label><input className="field" required minLength={2} maxLength={180} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="e.g. Prepare product roadmap"/></div>
            <div><label className="text-xs font-semibold block mb-2">Description</label><textarea className="field min-h-20 resize-y" value={taskDescription} onChange={(e) => setTaskDescription(e.target.value)} placeholder="What needs to be done?"/></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="text-xs font-semibold block mb-2">Priority</label><select className="field" value={taskPriority} onChange={(e) => setTaskPriority(e.target.value)}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></div>
              <div><label className="text-xs font-semibold block mb-2">Due date</label><input className="field" type="date" value={taskDueDate} onChange={(e) => setTaskDueDate(e.target.value)}/></div>
            </div>
            <div className="flex justify-end gap-2 pt-2"><button type="button" className="secondary-btn" onClick={() => setShowTaskModal(false)}>Cancel</button><button className="primary-btn" disabled={busy}>{busy ? "Creating..." : "Create task"}</button></div>
          </form>
        </div>
      )}

      {showProjectModal && (
        <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setShowProjectModal(false); }}>
          <form className="modal space-y-4" onSubmit={createProject}>
            <div className="flex items-start justify-between"><div><h2 className="text-lg font-bold">Create a project</h2><p className="text-xs mt-1" style={{ color: "#9299aa" }}>Start a new initiative in your organization.</p></div><button type="button" onClick={() => setShowProjectModal(false)}><X size={19}/></button></div>
            <div><label className="text-xs font-semibold block mb-2">Project name</label><input className="field" required minLength={2} maxLength={120} value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. Website redesign"/></div>
            <div><label className="text-xs font-semibold block mb-2">Description</label><textarea className="field min-h-24 resize-y" value={projectDescription} onChange={(e) => setProjectDescription(e.target.value)} placeholder="What is this project about?"/></div>
            <div className="flex justify-end gap-2 pt-2"><button type="button" className="secondary-btn" onClick={() => setShowProjectModal(false)}>Cancel</button><button className="primary-btn" disabled={busy}>{busy ? "Creating..." : "Create project"}</button></div>
          </form>
        </div>
      )}
    </div>
  );
}


