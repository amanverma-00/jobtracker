import { useEffect, useState } from "react";
import Auth from "./Auth";
import Account from "./Account";
import Board from "./Board";
import CsvTransfer from "./CsvTransfer";
import Reminders from "./Reminders";
import Duplicates from "./Duplicates";
import { api, ApiError, getSession, labels, statuses } from "./api";
import JobTable from "./JobTable";
import type { Analytics, Dashboard, Session, Status } from "./api";
import { Badge, ExtensionHelp, JobDetail } from "./Dialogs";
import { Icon, Mark } from "./Icons";

type View = "applications" | "overview" | "archived" | "reminders" | "duplicates";
export default function App() {
  const [session, setSession] = useState<Session | null>(getSession);
  const [authMessage, setAuthMessage] = useState("");
  function signedIn(value: Session) {
    sessionStorage.setItem("trackit.session", JSON.stringify(value));
    setSession(value);
    setAuthMessage("");
  }
  function signedOut(message = "") {
    sessionStorage.removeItem("trackit.session");
    setSession(null);
    setAuthMessage(message);
  }
  return session ? (
    <Workspace key={session.token} session={session} onLogout={signedOut} />
  ) : (
    <Auth onSuccess={signedIn} message={authMessage} />
  );
}

function Workspace({
  session,
  onLogout,
}: {
  session: Session;
  onLogout: (message?: string) => void;
}) {
  const [view, setView] = useState<View>("applications");
  const [board, setBoard] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<Dashboard | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [help, setHelp] = useState(false);
  const [csv, setCsv] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [bulkNotice, setBulkNotice] = useState("");
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    if (!bulkNotice) return;
    const timer = window.setTimeout(() => setBulkNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [bulkNotice]);
  const [selected, setSelected] = useState<number | null>(null);
  const [menu, setMenu] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(query);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (view === "reminders" || view === "duplicates") return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const params = new URLSearchParams({
      layout: board ? "board" : "list",
      q: search,
      status: view === "archived" ? "archived" : filter,
      sort,
      page: String(page),
    });
    api<Dashboard>(`/dashboard?${params}`, session.token, {
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (page > 1 && result.total <= (page - 1) * result.pageSize) {
          setPage(Math.max(1, Math.ceil(result.total / result.pageSize)));
          return;
        }
        setData(result);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          if (error instanceof ApiError && error.status === 401)
            onLogout("Your session has expired. Sign in to continue.");
          else setError(error.message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [session.token, search, filter, sort, page, version, view, board]);
  useEffect(() => {
    if (view !== "overview") return;
    const controller = new AbortController();
    api<Analytics>("/analytics", session.token, { signal: controller.signal })
      .then(setAnalytics)
      .catch((error) => {
        if (!controller.signal.aborted && error instanceof ApiError && error.status === 401)
          onLogout("Your session has expired. Sign in to continue.");
      });
    return () => controller.abort();
  }, [session.token, version, view]);
  useEffect(() => {
    const refresh = () => {
      if (!selecting) setVersion((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [selecting]);
  useEffect(() => {
    const resize = () => {
      if (window.innerWidth > 1000) setMenu(false);
    };
    window.addEventListener("resize", resize);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", escape);
    };
  }, []);
  const counts = Object.fromEntries(
    statuses.map((status) => [
      status,
      data?.summary.find((item) => item.status === status)?.count || 0,
    ]),
  ) as Record<Status, number>;
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const pages = Math.max(
    1,
    Math.ceil((data?.total || 0) / (data?.pageSize || 20)),
  );
  const emailName = session.email.split("@")[0];
  function navigate(next: View) {
    if (next !== view && (next === "applications" || next === "archived")) setLoading(true);
    setBulkNotice("");
    setBoard(false);
    setView(next);
    setFilter("all");
    setQuery("");
    setSearch("");
    setPage(1);
    setMenu(false);
  }
  async function logout() {
    setSigningOut(true);
    try {
      await api("/auth/logout", session.token, { method: "POST", body: "{}" });
      onLogout();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onLogout();
      else {
        setError("Could not sign out. Check your connection and try again.");
        setSigningOut(false);
      }
    }
  }
  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to applications
      </a>
      {menu && (
        <button
          className="nav-backdrop"
          aria-label="Close navigation"
          onClick={() => setMenu(false)}
        />
      )}
      <aside
        className={`sidebar${menu ? " is-open" : ""}`}
        aria-label="Main navigation"
      >
        <a
          className="wordmark"
          href="/"
          onClick={(event) => {
            event.preventDefault();
            navigate("applications");
          }}
        >
          <Mark />
          trackit<span className="wordmark-dot">.</span>
        </a>
        <nav>
          <button
            className={`nav-item${view === "applications" ? " active" : ""}`}
            aria-current={view === "applications" ? "page" : undefined}
            onClick={() => navigate("applications")}
          >
            <Icon name="briefcase" />
            Applications<span className="nav-count">{data ? total : "—"}</span>
          </button>
          <button
            className={`nav-item${view === "overview" ? " active" : ""}`}
            aria-current={view === "overview" ? "page" : undefined}
            onClick={() => navigate("overview")}
          >
            <Icon name="chart" />
            Overview
          </button>
          <button
            className={`nav-item${view === "reminders" ? " active" : ""}`}
            aria-current={view === "reminders" ? "page" : undefined}
            onClick={() => navigate("reminders")}
          >
            <Icon name="clock" />
            Reminders
          </button>
          <button className={`nav-item${view === "duplicates" ? " active" : ""}`}
            aria-current={view === "duplicates" ? "page" : undefined}
            onClick={() => navigate("duplicates")}>
            <Icon name="link" />
            Duplicates
          </button>
          <button
            className={`nav-item${view === "archived" ? " active" : ""}`}
            aria-current={view === "archived" ? "page" : undefined}
            onClick={() => navigate("archived")}
          >
            <Icon name="archive" />
            Archived
            {counts.archived > 0 && (
              <span className="nav-count">{counts.archived}</span>
            )}
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="extension-prompt">
            <Icon name="puzzle" size={24} />
            <h3>Save with extension</h3>
            <p>Capture job details as you browse.</p>
            <button
              className="text-button"
              onClick={() => {
                setHelp(true);
                setMenu(false);
              }}
            >
              Get the extension
              <Icon name="arrow" size={16} />
            </button>
          </div>
          <button className="nav-item" onClick={() => { setMenu(false); setAccountOpen(true); }}>
            <Icon name="account" />Account settings
          </button>
          <div className="account">
            <span className="avatar">
              {emailName.slice(0, 2).toUpperCase()}
            </span>
            <div>
              <strong>{emailName}</strong>
              <span title={session.email}>{session.email}</span>
            </div>
            <button
              className="icon-button"
              aria-label="Sign out"
              title="Sign out"
              onClick={logout}
              disabled={signingOut}
            >
              <Icon name="logout" size={18} />
            </button>
          </div>
        </div>
      </aside>
      <div className="workspace" inert={menu}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <Icon name="menu" />
            </button>
            <span>Workspace</span>
            <Icon name="right" size={12} />
            <strong>
              {view === "duplicates" ? "Duplicates" : view === "reminders" ? "Reminders" : view === "overview"
                ? "Overview"
                : view === "archived"
                  ? "Archived"
                  : "Applications"}
            </strong>
          </div>
          <span className="today">
            {new Date().toLocaleDateString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
            })}
          </span>
        </header>
        <main id="main-content" className="main-content">
          {view === "duplicates" ? (
            <Duplicates token={session.token} version={version} open={setSelected}
              expired={() => onLogout("Your session has expired. Sign in to continue.")} />
          ) : view === "reminders" ? (
            <Reminders token={session.token} version={version} open={setSelected}
              browse={() => navigate("applications")}
              expired={() => onLogout("Your session has expired. Sign in to continue.")} />
          ) : <>
          <div className="page-heading">
            <div>
              <h1>
                {view === "overview"
                  ? "Overview"
                  : view === "archived"
                    ? "Archived applications"
                    : "Applications"}
              </h1>
              <p>
                {view === "overview"
                  ? "See how many roles are at each stage."
                  : view === "archived"
                    ? "Reopen a job to change its status."
                    : "Review saved jobs and update your progress."}
              </p>
            </div>
            <button className="button primary" onClick={() => setHelp(true)}>
              <Icon name="plus" size={18} />
              Save with extension
            </button>
          </div>
          <section className="summary-strip" aria-label="Application summary">
            <div>
              <span>Total applications</span>
              <strong>
                {data ? total : "—"}
                <Icon name="briefcase" size={19} />
              </strong>
            </div>
            <div>
              <span>Applied</span>
              <strong>
                {data ? counts.applied : "—"}
                <span className="summary-dot blue" />
              </strong>
            </div>
            <div>
              <span>Interviewing</span>
              <strong>
                {data ? counts.interviewing : "—"}
                <span className="summary-dot amber" />
              </strong>
            </div>
            <div>
              <span>Offers</span>
              <strong>
                {data ? counts.offer : "—"}
                <span className="summary-dot green" />
              </strong>
            </div>
          </section>
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button
                className="text-button"
                onClick={() => setVersion(version + 1)}
              >
                Try again
              </button>
            </div>
          )}
          {view === "overview" ? (
            <section className="overview-section">
              <div>
                <h2>Where things stand</h2>
                <p>Current status across all {total} applications.</p>
              </div>
              {!data ? (
                <div className="loading-state" role="status">
                  Loading overview…
                </div>
              ) : total === 0 ? (
                <Empty help={() => setHelp(true)} />
              ) : (
                <div className="distribution">
                  {statuses.map((status) => (
                    <button
                      className="distribution-row"
                      key={status}
                      onClick={() => {
                        navigate(
                          status === "archived" ? "archived" : "applications",
                        );
                        setFilter(status);
                        setPage(1);
                      }}
                    >
                      <Badge status={status} />
                      <span className="distribution-track">
                        <span
                          className={`distribution-fill fill-${status}`}
                          style={{
                            width: `${(counts[status] / total) * 100}%`,
                          }}
                        />
                      </span>
                      <strong>{counts[status]}</strong>
                      <span className="distribution-percent">
                        {Math.round((counts[status] / total) * 100)}%
                      </span>
                      <Icon name="right" size={16} />
                    </button>
                  ))}
                  <p className="overview-note">
                    These are current statuses, not a conversion rate. Each
                    application is counted once.
                  </p>
                </div>
              )}
              {data && total > 0 && <AnalyticsPanel analytics={analytics} />}
            </section>
          ) : (
            <section
              className="applications-section"
              aria-label="Saved applications"
            >
              <div className="section-title">
                <h2>
                  {view === "archived" ? "Your archive" : board ? "Job board" : "Job list"}
                  <span>{data?.total ?? "—"}</span>
                </h2>
                <div className="job-actions">
                <button className="text-button refresh" onClick={() => setCsv(true)}>Import / export</button>
                <button
                  className="text-button refresh"
                  onClick={() => setVersion(version + 1)}
                  disabled={loading}
                >
                  <Icon
                    name="refresh"
                    size={16}
                    className={loading ? "spin" : ""}
                  />
                  Refresh
                </button>
                </div>
              </div>
              <div className="list-toolbar">
                <div className="search-field">
                  <Icon name="search" size={18} />
                  <input
                    type="search"
                    aria-label="Search applications"
                    placeholder="Search jobs, tags or priority…"
                    maxLength={200}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
                <select
                  aria-label="Sort applications"
                  value={sort}
                  onChange={(event) => {
                    setSort(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="company">Company A to Z</option>
                </select>
              </div>
              {view === "applications" && (
                <div className="layout-switch" role="group" aria-label="Application layout">
                  {["List", "Board"].map((name) => (
                    <button key={name} aria-pressed={board === (name === "Board")}
                      onClick={() => {
                        if (board === (name === "Board")) return;
                        setLoading(true);
                        setBoard(name === "Board");
                        setPage(1);
                        setFilter("all");
                      }}>{name}</button>
                  ))}
                </div>
              )}
              {view !== "archived" && !board && (
                <>
                  <select
                    className="mobile-filter"
                    aria-label="Filter by status"
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="all">All jobs ({total})</option>
                    {statuses.map((status) => (
                      <option value={status} key={status}>
                        {labels[status]} ({counts[status]})
                      </option>
                    ))}
                  </select>
                  <div
                    className="filter-tabs"
                    role="group"
                    aria-label="Filter by status"
                  >
                    {[
                      "all",
                      ...statuses.filter((status) => status !== "archived"),
                    ].map((status) => (
                      <button
                        key={status}
                        aria-pressed={filter === status}
                        className={filter === status ? "selected" : ""}
                        onClick={() => {
                          setFilter(status);
                          setPage(1);
                        }}
                      >
                        {status === "all"
                          ? "All jobs"
                          : labels[status as Status]}
                        <span>
                          {status === "all" ? total : counts[status as Status]}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {bulkNotice && <p className="bulk-notice" role="status">{bulkNotice}</p>}
              {loading ? (
                <div className="loading-state" role="status">
                  <div className="skeleton-row" />
                  <div className="skeleton-row" />
                  <div className="skeleton-row" />
                  <span>Loading applications…</span>
                </div>
              ) : !error && data?.applications.length === 0 ? (
                <Empty
                  filtered={!!search || filter !== "all" || view === "archived"}
                  help={() => setHelp(true)}
                  reset={() => {
                    setQuery("");
                    setFilter("all");
                    navigate("applications");
                  }}
                />
              ) : !error && data && board ? (
                <Board jobs={data.applications} open={setSelected}
                  move={async (id, status) => {
                    try {
                      await api(`/applications/${id}`, session.token, {
                        method: "PATCH", body: JSON.stringify({ status }),
                      });
                      setData(current => {
                        const previous = current?.applications.find(job => job.id === id)?.status;
                        if (!current || !previous || previous === status) return current;
                        const totals = new Map(current.summary.map(item => [item.status, item.count]));
                        totals.set(previous, (totals.get(previous) ?? 1) - 1);
                        totals.set(status, (totals.get(status) ?? 0) + 1);
                        return {
                          ...current,
                          summary: Array.from(totals, ([status, count]) => ({ status, count })),
                          applications: current.applications.map(job =>
                            job.id === id ? { ...job, status } : job),
                        };
                      });
                    } catch (err) {
                      if (err instanceof ApiError && err.status === 401) onLogout();
                      throw err;
                    }
                  }} />
              ) : !error && data ? (
                <>
                  <JobTable jobs={data.applications} open={setSelected} token={session.token} onSelecting={setSelecting}
                    expired={() => onLogout("Your session has expired. Sign in to continue.")}
                    saved={message => {
                      setBulkNotice(message);
                      setVersion(value => value + 1);
                    }} />
                  <div className="table-footer">
                    <span>
                      Showing {(page - 1) * data.pageSize + 1}–
                      {Math.min(page * data.pageSize, data.total)} of{" "}
                      {data.total}{" "}
                      {data.total === 1 ? "application" : "applications"}
                    </span>
                    <div>
                      <button
                        className="icon-button"
                        aria-label="Previous page"
                        disabled={page === 1}
                        onClick={() => { setLoading(true); setPage(page - 1); }}
                      >
                        <Icon name="left" size={16} />
                      </button>
                      <span>
                        {page} / {pages}
                      </span>
                      <button
                        className="icon-button"
                        aria-label="Next page"
                        disabled={page >= pages}
                        onClick={() => { setLoading(true); setPage(page + 1); }}
                      >
                        <Icon name="right" size={16} />
                      </button>
                    </div>
                  </div>
                </>
              ) : null}
            </section>
          )}
          </>}
        </main>
      </div>
      {help && <ExtensionHelp onClose={() => setHelp(false)} />}
      {accountOpen && <Account token={session.token} close={() => setAccountOpen(false)} logout={onLogout} />}
      {csv && <CsvTransfer token={session.token} close={() => setCsv(false)}
        expired={() => onLogout("Your session has expired. Sign in to continue.")}
        saved={() => setVersion(value => value + 1)} />}
      {selected !== null && (
        <JobDetail
          id={selected}
          session={session}
          onClose={() => setSelected(null)}
          onSaved={() => setVersion((value) => value + 1)}
          onExpired={() =>
            onLogout("Your session has expired. Sign in to continue.")
          }
        />
      )}
    </div>
  );
}

function AnalyticsPanel({ analytics }: { analytics: Analytics | null }) {
  if (!analytics) return <div className="loading-state" role="status">Loading analytics…</div>;
  const maxActivity = Math.max(1, ...analytics.activity.map((item) => item.count));
  const metric = analytics.metrics;
  return (
    <div className="analytics-panel" aria-label="Application analytics">
      <div className="analytics-heading"><h2>Momentum</h2><p>How your search is moving over the last eight weeks.</p></div>
      <div className="analytics-cards">
        <div className="analytics-card"><span>Response rate</span><strong>{metric.responseRate}%</strong><small>Interview, offer or rejection after applying</small></div>
        <div className="analytics-card"><span>Offer rate</span><strong>{metric.offerRate}%</strong><small>Offers as a share of applications</small></div>
        <div className="analytics-card"><span>Avg. time to apply</span><strong>{metric.averageDaysToApply}d</strong><small>From saving a role to marking it applied</small></div>
        <div className="analytics-card"><span>Upcoming reminders</span><strong>{metric.upcomingReminders}</strong><small>Scheduled follow-ups still waiting</small></div>
      </div>
      <div className="activity-card">
        <div className="activity-labels"><span>Applications added</span><strong>{metric.total} total</strong></div>
        <div className="activity-bars">
          {analytics.activity.map((item) => (
            <div className="activity-column" key={item.weekStart} title={`${item.count} application${item.count === 1 ? "" : "s"} · week of ${item.weekStart}`}>
              <span className="activity-bar" style={{ height: `${Math.max(item.count ? 12 : 3, (item.count / maxActivity) * 100)}%` }} />
              <small>{new Date(`${item.weekStart}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</small>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Empty({
  filtered = false,
  help,
  reset,
}: {
  filtered?: boolean;
  help: () => void;
  reset?: () => void;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon name={filtered ? "search" : "briefcase"} size={30} />
      </span>
      <h3>{filtered ? "No applications here yet." : "Save your first job"}</h3>
      <p>
        {filtered
          ? "Try another search or return to all your applications."
          : "Found a job worth saving? Capture it with the extension. The details will be waiting here."}
      </p>
      <button
        className={`button ${filtered ? "secondary" : "primary"}`}
        onClick={filtered ? reset : help}
      >
        {filtered ? "Show all applications" : "Set up the extension"}
        <Icon name="arrow" size={17} />
      </button>
    </div>
  );
}
