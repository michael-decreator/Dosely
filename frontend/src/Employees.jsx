import { Select, MetricIcon } from "./UI";
import { useEffect, useMemo, useState } from "react";
import { api, passwordError } from "./api";
import "./Employees.css";

const labels = { owner:"Owner", manager:"Manager", staff:"Staff", active:"Active", suspended:"Suspended",
  pending:"Pending", deactivated:"Deactivated", expired:"Expired", cancelled:"Cancelled" };
const actions = { employee_invited:"Employee invited", employee_updated:"Employee updated",
  invitation_accepted:"Invitation accepted", invitation_cancelled:"Invitation cancelled" };
const dateText = (value) => value ? new Date(value).toLocaleString() : "—";

function Badge({ value }) {
  return <span className={`employee-badge employee-${value}`}>{labels[value] || value}</span>;
}
function Field({ label, children, ...props }) {
  return <label className="field"><span>{label}</span>{children || <input {...props} />}</label>;
}
function ChangeDetails({ data }) {
  if (!data) return <span className="muted">—</span>;
  const fields = { fullName:"Name", email:"Email", role:"Role", status:"Status" };
  return <dl className="audit-values">{Object.entries(data).map(([key,value]) =>
    <div key={key}><dt>{fields[key] || key}</dt><dd>{labels[value] || String(value ?? "—")}</dd></div>
  )}</dl>;
}

export default function Employees({ initialTab = "employees" }) {
  const [directory, setDirectory] = useState({ snapshot:null, refreshedAt:null });
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [warning, setWarning] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api("/api/employees", { signal:controller.signal })
      .then(data => { if (!controller.signal.aborted) setDirectory(data); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);
  useEffect(() => { setTab(initialTab); }, [initialTab]);

  const employees = directory.snapshot?.employees || [];
  const invitations = directory.snapshot?.invitations || [];
  const activity = directory.snapshot?.activity || [];
  const match = (item) => [item.fullName,item.email,item.employeeId].some(value =>
    String(value || "").toLowerCase().includes(query.trim().toLowerCase()));
  const filteredEmployees = useMemo(() => employees.filter(item => match(item) &&
    (roleFilter === "all" || item.role === roleFilter) &&
    (statusFilter === "all" || item.status === statusFilter)), [employees,query,roleFilter,statusFilter]);
  const filteredInvitations = invitations.filter(match);

  function open(kind, item = null) {
    setForm({ kind,item });
    setError("");
    setMessage("");
    setWarning("");
    setInviteCode("");
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || !form) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    const password = String(fields.get("password") || "");
    const issue = passwordError(password);
    if (issue) { setError(issue); return; }
    const body = { password };
    if (form.kind !== "refresh") body.reason = String(fields.get("reason") || "").trim();
    if (form.kind === "invite" || form.kind === "update") {
      body.fullName = String(fields.get("fullName") || "").trim();
      body.role = fields.get("role");
    }
    if (form.kind === "invite") body.email = String(fields.get("email") || "").trim();
    if (form.kind === "update" || form.kind === "cancel") body.targetId = form.item.id;
    if (form.kind === "update") body.status = fields.get("status");

    setBusy(true); setError(""); setMessage(""); setWarning("");
    try {
      const data = await api("/api/employees/" + form.kind, { method:"POST", body });
      setDirectory(data);
      setMessage(data.message);
      setWarning(data.warning || "");
      setForm(null);
      if (data.invitationCode) {
        setInviteCode(data.invitationCode);
        setTab("invitations");
      }
    } catch (err) {
      setError(err.message);
      // No automatic retry: a cloud action might have committed before a timeout.
      const input = element.elements.namedItem("password");
      if (input) input.value = "";
    } finally { setBusy(false); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(inviteCode);
      setMessage("Invitation code copied. Share it privately with this employee.");
    } catch {
      setMessage("Select the entire code and copy it manually.");
    }
  }

  const formTitles = { refresh:"Refresh employee directory", invite:"Invite employee", update:"Edit employee", cancel:"Cancel invitation" };

  return <section className="employees-page">
    <div className="welcome">
      <div><h1>Employee management</h1><p className="muted">Manage staff accounts, invitations and access.</p></div>
      <div className="employee-actions">
        <button className="secondary-button" disabled={busy || loading} onClick={() => open("refresh")}>Refresh from cloud</button>
        <button className="primary-button employee-primary" disabled={busy || loading} onClick={() => open("invite")}>Add employee</button>
      </div>
    </div>

    {error && <div className="notice notice-error" role="alert">{error}</div>}
    {message && <div className="notice notice-success" role="status">{message}</div>}
    {warning && <div className="notice notice-error" role="alert">{warning}</div>}

    {inviteCode && <section className="panel invite-code-panel">
      <h2>Invitation created</h2>
      <p className="muted">Send this code privately to the invited employee. They should choose Join as employee on the login page. The code is valid for seven days and cannot be retrieved later.</p>
      <label className="field"><span>Invitation code</span><input readOnly value={inviteCode} onFocus={e=>e.target.select()} /></label>
      <div className="employee-actions"><button className="primary-button employee-primary" onClick={copy}>Copy invitation code</button><button className="secondary-button" onClick={() => setInviteCode("")}>Close</button></div>
    </section>}

    {form && <section className="panel employee-form-panel">
      <div className="section-heading"><div><h2>{formTitles[form.kind]}</h2>
        <p className="muted">{form.kind === "refresh" ? "Confirm your password to download the current roster." :
          form.kind === "cancel" ? "This makes the pending invitation unusable." :
          form.kind === "invite" ? "The employee sets their own password after receiving the invitation." :
          `Editing ${form.item.employeeId} · ${form.item.email}`}</p></div>
        <button className="secondary-button compact-button" disabled={busy} onClick={() => {setForm(null);setError("");}}>Close</button>
      </div>
      <form className="employee-form" key={form.kind + (form.item?.id || "")} onSubmit={submit}>
        {(form.kind === "invite" || form.kind === "update") && <>
          <Field label="Full name" name="fullName" required minLength={2} maxLength={120} defaultValue={form.item?.fullName || ""}/>
          {form.kind === "invite" && <Field label="Employee email" name="email" type="email" required autoComplete="off"/>}
          <Field label="Role"><Select name="role" defaultValue={form.item?.role || "staff"}><option value="staff">Staff</option><option value="manager">Manager</option></Select></Field>
        </>}
        {form.kind === "update" && <Field label="Account status"><Select name="status" defaultValue={form.item.status}><option value="active">Active</option><option value="suspended">Suspended</option></Select></Field>}
        {form.kind !== "refresh" && <Field label="Reason for change"><textarea name="reason" required minLength={3} maxLength={500} rows={3} placeholder="Explain why this change is needed."/></Field>}
        <Field label="Your owner password" name="password" type="password" required autoComplete="current-password" />
        <p className="muted">Changes require an internet connection and your current owner password.</p>
        <button type="submit" className="primary-button" disabled={busy}>{busy ? "Working…" : formTitles[form.kind]}</button>
      </form>
    </section>}

    <div className="directory-status">
      {loading ? "Loading local directory…" : directory.refreshedAt ?
        `Last downloaded: ${dateText(directory.snapshot?.generatedAt || directory.refreshedAt)}. Refresh to verify current accounts.` :
        directory.snapshot ? "Cloud result is displayed; the local cache was not saved." : "No cached employee directory. Refresh from cloud to load your team."}
    </div>

    {directory.snapshot && <>
      <div className="summary-grid">
        <article className="panel summary-panel"><MetricIcon label="Team members"/><p>Team members</p><strong>{employees.length}</strong><span>Includes the owner</span></article>
        <article className="panel summary-panel"><MetricIcon label="Active accounts"/><p>Active accounts</p><strong className="positive">{employees.filter(e=>e.status==="active").length}</strong><span>Last verified directory</span></article>
        <article className="panel summary-panel"><MetricIcon label="Pending invitations"/><p>Pending invitations</p><strong>{invitations.filter(i=>i.status==="pending" && Date.parse(i.expiresAt)>Date.now()).length}</strong><span>Awaiting acceptance</span></article>
      </div>
      <section className="panel employee-table-panel">
        <nav className="employee-tabs" aria-label="Employee sections">
          {[["employees","Employees"],["invitations","Invitations"],["activity","Activity log"]].map(([value,title]) =>
            <button key={value} className={tab===value?"employee-tab-active":""} onClick={()=>setTab(value)} aria-current={tab===value?"page":undefined}>{title}</button>
          )}
        </nav>
        {tab !== "activity" && <div className="employee-filters">
          <input aria-label="Search employees" type="search" placeholder="Search name, email or ID" value={query} onChange={e=>setQuery(e.target.value)}/>
          {tab==="employees" && <>
            <Select aria-label="Filter by role" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="all">All roles</option><option value="owner">Owner</option><option value="manager">Manager</option><option value="staff">Staff</option></Select>
            <Select aria-label="Filter by status" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="pending">Pending</option><option value="deactivated">Deactivated</option></Select>
          </>}
        </div>}

        {tab==="employees" && <div className="employee-scroll"><table className="employee-table"><thead><tr>
          <th>Name / email</th><th>ID</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {filteredEmployees.map(e=><tr key={e.id}>
            <td><strong>{e.fullName}</strong><small>{e.email}</small></td><td>{e.employeeId}</td><td><Badge value={e.role}/></td><td><Badge value={e.status}/></td>
            <td>{e.role==="owner" ? <span className="muted">Owner</span> :
              ["active","suspended"].includes(e.status) ? <button className="text-link" disabled={busy} onClick={()=>open("update",e)}>Edit</button> : <span className="muted">Unavailable</span>}</td>
          </tr>)}
          {!filteredEmployees.length && <tr><td colSpan={5} className="employee-empty">No matching employees.</td></tr>}
        </tbody></table></div>}

        {tab==="invitations" && <div className="employee-scroll"><table className="employee-table"><thead><tr>
          <th>Name / email</th><th>ID / role</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead><tbody>
          {filteredInvitations.map(i=>{
            const status=i.status==="pending" && Date.parse(i.expiresAt)<=Date.now()?"expired":i.status;
            return <tr key={i.id}><td><strong>{i.fullName}</strong><small>{i.email}</small></td><td>{i.employeeId}<small>{labels[i.role]}</small></td>
              <td><Badge value={status}/></td><td>{dateText(i.expiresAt)}</td><td>{["pending","expired"].includes(status)?
              <button className="text-link" disabled={busy} onClick={()=>open("cancel",i)}>Cancel</button>:<span className="muted">—</span>}</td></tr>;
          })}
          {!filteredInvitations.length && <tr><td colSpan={5} className="employee-empty">No matching invitations.</td></tr>}
        </tbody></table></div>}

        {tab==="activity" && <div className="employee-activity">
          <p className="muted">Most recent 100 employee changes from the cloud, as last downloaded. Each entry is recorded when the cloud action commits.</p>
          {activity.map(a=><article key={a.id} className="audit-row">
            <div className="audit-heading"><div><h3>{actions[a.action] || a.action}</h3><p>{a.targetName} · {a.targetEmployeeId}</p></div><time>{dateText(a.createdAt)}</time></div>
            <p><strong>Performed by:</strong> {a.actorName} ({a.actorEmployeeId}, {labels[a.actorRole]})</p>
            <p><strong>Reason:</strong> {a.reason}</p>
            <details><summary>View change details</summary><div className="audit-grid"><div><h4>Before</h4><ChangeDetails data={a.before}/></div><div><h4>After</h4><ChangeDetails data={a.after}/></div></div></details>
          </article>)}
          {!activity.length && <p className="employee-empty">No employee activity yet.</p>}
        </div>}
      </section>
    </>}
  </section>;
}
