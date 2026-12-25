import { Suppliers,Purchases } from "./Procurement";
import { Analytics,PointOfSale,SalesPage,Expenses,StockReport,CashReconciliation,DailySales} from "./Business";
import { Fragment, useCallback, useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { api, getSession, getCloudStatus, passwordError } from "./api";
import "./App.css";
import Employees from "./Employees.jsx";
import Catalogue from "./Catalogue.jsx";

const roleNames = {
  owner: "Owner",
  manager: "Manager",
  staff: "Staff",
};
const roleName = (role) => roleNames[role] || "Member";

const moduleItems = [
  { label:"Point of sale", target:"pos", roles:["owner","manager","staff"], group:"SALES" },
  { label:"Daily sales", target:"daily-sales", roles:["owner","manager"], group:"SALES" },
  { label:"Sales & receipts", target:"sales", roles:["owner","manager"], group:"SALES" },
  { label:"My sales", target:"sales", roles:["staff"], group:"SALES" },
  { label:"Inventory", target:"inventory", roles:["owner","manager"], group:"STOCK" },
  { label:"Suppliers", target:"suppliers", roles:["owner","manager"], group:"STOCK" },
  { label:"Stock reconciliation", target:"reconcile", roles:["owner","manager"], group:"STOCK" },
  { label:"Stock report", target:"stock-report", roles:["owner","manager"], group:"STOCK" },
  { label:"Cash reconciliation", target:"cash-reconcile", roles:["owner","manager"], group:"FINANCE" },
  { label:"Expenses", target:"expenses", roles:["owner","manager"], group:"FINANCE" },
  { label:"Financial report", target:"financial", roles:["owner","manager"], group:"FINANCE" },
  { label:"Employees", target:"employees", roles:["owner"], group:"TEAM" },
  { label:"Activity log", target:"activity", roles:["owner"], group:"TEAM" },
];

function Brand({ light = false }) {
  return (
    <div className={`brand ${light ? "brand-light" : ""}`}>
      <span className="brand-mark" aria-hidden="true">D<span>.</span></span>
      <span>Dosely</span>
    </div>
  );
}

function Notice({ kind = "error", children }) {
  if (!children) return null;
  return <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

function Field({ label, ...props }) {
  return <label className="field"><span>{label}</span><input {...props} /></label>;
}

function AuthPage({ onLogin }) {
  const [mode, setMode] = useState("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");

  function changeMode(next) {
    setMode(next);
    setError("");
    setNotice("");
    setShowPassword(false);
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    const form = new FormData(event.currentTarget);
    const address = email.trim();
    const password = String(form.get("password") || "");

    if (mode !== "forgot") {
      const problem = passwordError(password);
      if (problem) { setError(problem); return; }
    }
    if (["register","employee-register"].includes(mode) && password !== form.get("confirmPassword")) {
      setError("The passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "login") {
        await api("/api/auth/login", { method: "POST", body: { email: address, password } });
        // Confirm Express issued a working session, rather than trusting browser state.
        const session = await getSession();
        if (!session) throw new Error("Login was accepted but no session was established. Check your browser cookies.");
        onLogin(session);
      } else if (mode === "register") {
        const workspaceName = String(form.get("workspaceName") || "").trim();
        const fullName = String(form.get("fullName") || "").trim();
        if (!workspaceName || !fullName) throw new Error("Enter your business name and full name.");
        await api("/api/auth/register", {
          method: "POST",
          body: { workspaceName, fullName, email: address, password },
        });
        changeMode("login");
        setNotice("Registration request accepted. If you can register with this email, check your inbox to verify your account, then sign in.");
      } else if (mode === "employee-register" || mode === "employee-activate") {
        const code = String(form.get("code") || "").trim();
        const result = await api("/api/enrollment/" + (mode === "employee-register" ? "register" : "activate"), {
          method: "POST", body: { email: address, password, code }
        });
        const next = mode === "employee-register" ? "employee-activate" : "login";
        changeMode(next);
        setNotice(result.message);
      } else {
        const url = import.meta.env.VITE_SUPABASE_URL;
        const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
        if (!url || !key) throw new Error("Password recovery is not configured. Check frontend/.env.local.");
        const supabase = createClient(url, key, {
          auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false, flowType: "implicit" },
        });
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(address, {
          redirectTo: new URL("/reset-password.html", window.location.origin).href,
        });
        if (resetError) {
          throw new Error("Unable to request a recovery email right now. Check your internet connection or wait before trying again.");
        }
        setNotice("If the email is registered, a recovery link will be sent. Open the newest email once to reset your password.");
      }
    } catch (err) {
      setError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const isRegister = mode === "register";
  const isForgot = mode === "forgot";
  const isEmployeeRegister = mode === "employee-register";
  const isActivate = mode === "employee-activate";
  const isEnrollment = isEmployeeRegister || isActivate;
  const needsConfirm = isRegister || isEmployeeRegister;

  return (
    <main className="auth-layout">
      <section className="auth-aside">
        <Brand light />
        <div className="auth-aside-content">
          <p className="eyebrow light-eyebrow">BUSINESS MANAGEMENT</p>
          <h1>Run your business<br />with confidence.</h1>
          <p>One place for your team, stock, transactions and business records.</p>
          <div className="aside-details">
            <div><span className="detail-dot" />Separate business workspaces</div>
            <div><span className="detail-dot" />Role-based account access</div>
            <div><span className="detail-dot" />Local session storage</div>
          </div>
        </div>
        <span className="aside-footer">Dosely · Local development</span>
      </section>
      <section className="auth-main">
        <div className="auth-panel">
          <div className="mobile-brand"><Brand /></div>
          <p className="eyebrow">{isRegister ? "CREATE ACCOUNT" : isForgot ? "ACCOUNT RECOVERY" : isEnrollment ? "EMPLOYEE ENROLLMENT" : "WELCOME BACK"}</p>
          <h2>{isRegister ? "Create your workspace" : isForgot ? "Reset your password" : isEmployeeRegister ? "Join as employee" : isActivate ? "Activate invitation" : "Sign in to Dosely"}</h2>
          <p className="muted">{isRegister ? "Set up an owner account for your business." : isForgot ? "We'll send a recovery link to your email." : isEmployeeRegister ? "Use the code from your employer and create your own password." : isActivate ? "Verify your email first, then enter your invitation code." : "Enter your registered email and password."}</p>

          <Notice>{error}</Notice>
          <Notice kind="success">{notice}</Notice>

          <form key={mode} className="auth-form" onSubmit={submit}>
            {isRegister && <>
              <Field label="Business or pharmacy name" name="workspaceName" placeholder="Your business name" required maxLength={120} autoComplete="organization" />
              <Field label="Your full name" name="fullName" placeholder="First and last name" required maxLength={120} autoComplete="name" />
            </>}
            <Field label="Email address" name="email" type="email" required placeholder="you@example.com" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            {isEnrollment && <Field label="Invitation code" name="code" required minLength={64} maxLength={64} autoComplete="off" placeholder="Paste the code from your employer" />}
            {!isForgot && <>
              <div className="field">
                <label htmlFor="auth-password">Password</label>
                <div className="password-field">
                  <input id="auth-password" name="password" type={showPassword ? "text" : "password"} required placeholder={needsConfirm ? "At least 15 characters" : "Enter your password"} autoComplete={needsConfirm ? "new-password" : "current-password"} />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="password-toggle" aria-pressed={showPassword}>{showPassword ? "Hide" : "Show"}</button>
                </div>
              </div>
              {needsConfirm && <Field label="Confirm password" name="confirmPassword" type={showPassword ? "text" : "password"} required placeholder="Repeat your password" autoComplete="new-password" />}
            </>}
            {mode === "login" && <button type="button" className="text-link forgot-link" disabled={busy} onClick={() => changeMode("forgot")}>Forgot password?</button>}
            <button type="submit" className="primary-button" disabled={busy}>{busy ? "Please wait…" : isRegister ? "Create workspace" : isForgot ? "Send recovery email" : isEmployeeRegister ? "Create employee account" : isActivate ? "Activate invitation" : "Sign in"}</button>
          </form>
          <div className="auth-switch">
            {mode === "login" ? <>New to Dosely? <button className="text-link" disabled={busy} onClick={() => changeMode("register")}>Create an account</button></> :
              <button className="text-link" disabled={busy} onClick={() => changeMode("login")}>Back to sign in</button>}
          </div>
          <div className="auth-switch" style={{marginTop:12}}>
            {mode === "login" && <button className="text-link" disabled={busy} onClick={() => changeMode("employee-register")}>Join as employee</button>}
            {isEmployeeRegister && <button className="text-link" disabled={busy} onClick={() => changeMode("employee-activate")}>Already verified? Activate invitation</button>}
            {isActivate && <button className="text-link" disabled={busy} onClick={() => changeMode("employee-register")}>Need to create an employee account?</button>}
          </div>
        </div>
      </section>
    </main>
  );
}

function Status({ value }) {
  const label = {
    checking: "Checking cloud…",
    online: "Cloud reachable",
    unavailable: "Cloud unavailable",
    unknown: "Cloud status unknown",
  }[value];
  return <span className={`status-pill ${value}`} role="status"><i />{label}</span>;
}

function Dashboard({ session, onLogout, onSessionExpired }) {
  const [page, setPage] = useState("overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const [cloud, setCloud] = useState("checking");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const { user, workspace, expiresAt } = session;
  const name = user.fullName || user.email;
  const initials = String(name).split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
  const modules = moduleItems.filter((item) => item.roles.includes(user.role));

  const checkCloud = useCallback(async (signal) => {
    setCloud("checking");
    const status = await getCloudStatus({ signal });
    if (!signal?.aborted) setCloud(status);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    checkCloud(controller.signal);
    function changed() { checkCloud(controller.signal); }
    window.addEventListener("online", changed);
    window.addEventListener("offline", changed);
    return () => {
      controller.abort();
      window.removeEventListener("online", changed);
      window.removeEventListener("offline", changed);
    };
  }, [checkCloud]);

  useEffect(() => {
    if (!Number.isFinite(expiresAt)) return undefined;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      onSessionExpired();
      return undefined;
    }
    const timer = setTimeout(onSessionExpired, remaining);
    return () => clearTimeout(timer);
  }, [expiresAt, onSessionExpired]);

  async function logout() {
    setLogoutBusy(true);
    setLogoutError("");
    try {
      await api("/api/auth/logout", { method: "POST" });
      onLogout();
    } catch (error) {
      setLogoutError(error.message + " Your local session may still be active.");
    } finally {
      setLogoutBusy(false);
    }
  }

  function navigate(next) {
    setPage(next);
    setMenuOpen(false);
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <Brand />
        <div className="workspace-block">
          <div className="workspace-icon" aria-hidden="true">{workspace.name?.[0]?.toUpperCase() || "B"}</div>
          <div className="workspace-text"><strong>{workspace.name}</strong><small>Business workspace</small></div>
        </div>
        <nav aria-label="Main navigation" className="nav">
          <p>WORKSPACE</p>
          <button className={page === "overview" ? "nav-active" : ""} onClick={() => navigate("overview")} aria-current={page === "overview" ? "page" : undefined}>Overview</button>
          {["SALES","STOCK","FINANCE","TEAM"].map(group=>modules.some(item=>item.group===group)&&<Fragment key={group}><p>{group}</p>{modules.filter(item=>item.group===group).map(item=><button key={item.target} className={page===item.target?"nav-active":""} onClick={()=>navigate(item.target)} aria-current={page===item.target?"page":undefined}>{item.label}</button>)}</Fragment>)}
          <p>ACCOUNT</p>
          <button className={page === "profile" ? "nav-active" : ""} onClick={() => navigate("profile")} aria-current={page === "profile" ? "page" : undefined}>My profile</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="mini-profile"><span className="avatar">{initials}</span><div><strong>{name}</strong><small>{roleName(user.role)}</small></div></div>
          <button className="logout-button" onClick={logout} disabled={logoutBusy}>{logoutBusy ? "Signing out…" : "Sign out"}</button>
        </div>
      </aside>
      {menuOpen && <button className="mobile-overlay" aria-label="Close menu" onClick={() => setMenuOpen(false)} />}
      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left"><button className="mobile-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle navigation" aria-expanded={menuOpen}>Menu</button><span>{{overview:"Overview",profile:"My profile",employees:"Employees",activity:"Activity log",inventory:"Inventory",suppliers:"Suppliers",purchases:"Purchases",pos:"Point of sale",sales:"Sales & receipts","daily-sales":"Daily sales","cash-reconcile":"Cash reconciliation",expenses:"Expenses",financial:"Financial report",reconcile:"Stock reconciliation","stock-report":"Stock report"}[page]}</span></div>
          <div className="topbar-right"><Status value={cloud} /><button className="secondary-button compact-button" onClick={() => checkCloud()} disabled={cloud === "checking"}>Recheck</button></div>
        </header>

        <main className={"main-content phase12-content "+(page==="pos"?"phase12-pos-content":"")}>
          <Notice>{logoutError}</Notice>
          {page === "overview" ? <Analytics session={session} navigate={navigate}/> : page === "pos" ? <PointOfSale session={session}/> : page === "sales" ? <SalesPage session={session}/> : page === "cash-reconcile" && ["owner","manager"].includes(user.role) ? <CashReconciliation/> : page === "daily-sales" && ["owner","manager"].includes(user.role) ? <DailySales/> : page === "financial" && ["owner","manager"].includes(user.role) ? <Analytics session={session} navigate={navigate} financial/> : page === "expenses" && ["owner","manager"].includes(user.role) ? <Expenses/> : ["stock-report","reconcile"].includes(page) && ["owner","manager"].includes(user.role) ? <StockReport session={session} navigate={navigate} reconcile={page==="reconcile"}/> : page === "suppliers" && ["owner","manager"].includes(user.role) ? <Suppliers navigate={navigate} session={session}/> : page === "purchases" && ["owner","manager"].includes(user.role) ? <Purchases session={session} navigate={navigate}/> : page === "inventory" && ["owner","manager"].includes(user.role) ? <Catalogue role={user.role} /> : ["employees","activity"].includes(page) && user.role === "owner" ? <Employees initialTab={page === "activity" ? "activity" : "employees"} /> : <>
            <section className="welcome"><div><p className="eyebrow">ACCOUNT</p><h1>My profile</h1><p className="muted">Your current authenticated account details.</p></div></section>
            <section className="panel profile-panel">
              <div className="profile-header"><span className="avatar large-avatar">{initials}</span><div><h2>{name}</h2><p className="muted">{roleName(user.role)}</p></div></div>
              <dl className="profile-grid">
                <div><dt>Full name</dt><dd>{user.fullName || "Not provided"}</dd></div>
                <div><dt>Email</dt><dd>{user.email}</dd></div>
                <div><dt>Employee ID</dt><dd>{user.employeeId || "Not assigned"}</dd></div>
                <div><dt>Role</dt><dd>{roleName(user.role)}</dd></div>
                <div><dt>Workspace</dt><dd>{workspace.name}</dd></div><div><dt>Local access</dt><dd>Signed in on this device</dd></div><div><dt>Cloud connectivity</dt><dd>{cloud==="online"?"Reachable":cloud} · business data stored locally</dd></div>
                <div><dt>Session expires</dt><dd>{Number.isFinite(expiresAt) ? new Date(expiresAt).toLocaleString() : "Not provided"}</dd></div>
              </dl>
              <p className="muted profile-note">Your profile is read-only. An owner can edit non-owner employee names and roles from Employee management.</p>
            </section>
          </>}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const active = await getSession({ signal });
      if (!signal?.aborted) setSession(active);
    } catch (err) {
      if (!signal?.aborted) setError(err.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const clearSession = useCallback(() => setSession(null), []);
  const sessionExpired = useCallback(() => { load(); }, [load]);

  if (loading || error) {
    return <main className="center-screen"><div className="panel loading-panel"><Brand />
      {loading ? <><div className="spinner" role="status" aria-label="Loading" /><h2>Checking your session</h2><p className="muted">Connecting to your local Dosely server.</p></> :
        <><h2>Connection unavailable</h2><Notice>{error}</Notice><button className="primary-button" onClick={() => load()}>Try again</button></>}
    </div></main>;
  }

  return session ? <Dashboard session={session} onLogout={clearSession} onSessionExpired={sessionExpired} /> : <AuthPage onLogin={setSession} />;
}
