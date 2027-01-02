export const jobSites = { linkedin: "LinkedIn", indeed: "Indeed", naukri: "Naukri", wellfound: "Wellfound", greenhouse: "Greenhouse" };
export type JobSite = keyof typeof jobSites;
export type Status =
  "saved" | "applied" | "interviewing" | "offer" | "rejected" | "archived";
export type Session = { token: string; email: string };
export type Job = {
  id: number;
  status: Status;
  notes: string | null;
  tags?: string[];
  priority?: "none" | "low" | "medium" | "high";
  createdAt: string;
  updatedAt: string;
  appliedDate: string | null;
  reminderAt: string | null;
  reminderSent: boolean;
  snapshot: {
    sourceWebsite?: JobSite;
    title: string;
    company: string;
    location: string;
    description: string;
    salaryText: string;
    details: string;
    url: string;
    capturedAt: string;
    warnings: string[];
  };
  history?: { id: number; status: Status; changedAt: string }[];
};
export type Dashboard = {
  applications: Job[];
  total: number;
  page: number;
  pageSize: number;
  summary: { status: Status; count: number }[];
};
export type Analytics = {
  funnel: { status: Status; count: number }[];
  activity: { weekStart: string; count: number }[];
  metrics: { total: number; applied: number; interviews: number; offers: number; responseRate: number; offerRate: number; upcomingReminders: number; averageDaysToApply: number };
};
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  token?: string,
  options: RequestInit = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...options,
      credentials: "same-origin",
      signal: options.signal ?? AbortSignal.timeout(15000),
      headers: {
        "Content-Type": "application/json",
        "X-Trackit-Web": "1",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(
      "Could not connect to Trackit. Check your connection and try again.",
      0,
    );
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(
      data.error || "Something went wrong. Please try again.",
      response.status,
    );
  return data as T;
}
export function getSession(): Session | null {
  try {
    const value = JSON.parse(
      sessionStorage.getItem("trackit.session") || "null",
    );
    return typeof value?.email === "string" &&
      /^[a-f0-9]{64}$/.test(value?.token)
      ? value
      : null;
  } catch {
    return null;
  }
}
export const labels: Record<Status, string> = {
  saved: "Saved",
  applied: "Applied",
  interviewing: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  archived: "Archived",
};
export const statuses = Object.keys(labels) as Status[];
export const date = (value: string) =>
  new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
