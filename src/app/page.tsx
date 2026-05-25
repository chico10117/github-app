import type { CSSProperties } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;
type SortMode = "recent" | "top";
type SortOrder = "asc" | "desc";
type IssueBounty = Prisma.BountyGetPayload<{
  include: {
    repository: true;
    rewards: true;
  };
}>;
interface IssueMetadata {
  body: string | null;
  createdAt: Date;
  htmlUrl: string;
  state: string;
  title: string;
  updatedAt: Date;
}

interface IssueRow {
  bounty: IssueBounty;
  issue: IssueMetadata | null;
}

interface PageProps {
  searchParams?: Promise<SearchParams>;
}

export default async function Home({ searchParams }: PageProps) {
  const params = (await searchParams) ?? {};
  const sort = normalizeSort(params.sort);
  const order = normalizeOrder(params.order, sort);
  const minBounty = parseMinBounty(params.min);

  const { rows, error: loadError } = await loadBounties({
    minBounty,
    order,
    sort,
  });

  const openCount = rows.filter((row) => row.bounty.status === "OPEN").length;
  const totalVisibleAmount = rows.reduce(
    (total, row) => total + Number(row.bounty.amount),
    0,
  );

  return (
    <main style={styles.page}>
      <header style={styles.header}>
        <div>
          <p style={styles.eyebrow}>Pvium GitHub App</p>
          <h1 style={styles.title}>Issue Discovery</h1>
        </div>
        <nav style={styles.headerActions} aria-label="Primary">
          <a
            href="/deploy"
            style={styles.secondaryLink}
          >
            Deploy
          </a>
          <a
            href="https://github.com/apps/pvium-bounty-app"
            target="_blank"
            rel="noreferrer"
            style={styles.primaryLink}
          >
            Install App
          </a>
        </nav>
      </header>

      <section style={styles.summaryBand} aria-label="Issue summary">
        <Metric label="Visible bounties" value={rows.length.toString()} />
        <Metric label="Open" value={openCount.toString()} />
        <Metric
          label="Visible value"
          value={`${formatAmount(totalVisibleAmount)} USDC`}
        />
      </section>

      <section style={styles.toolbar} aria-label="Issue controls">
        <div style={styles.tabs} role="tablist" aria-label="Issue views">
          <FilterLink
            active={sort === "recent"}
            href={buildHref({ sort: "recent", order, min: minBounty })}
          >
            Recent Issues
          </FilterLink>
          <FilterLink
            active={sort === "top"}
            href={buildHref({ sort: "top", order, min: minBounty })}
          >
            Top Issues
          </FilterLink>
        </div>

        <form style={styles.filterForm}>
          <input type="hidden" name="sort" value={sort} />
          <label style={styles.fieldLabel}>
            Minimum bounty
            <input
              name="min"
              type="number"
              min="0"
              step="1"
              defaultValue={minBounty ?? ""}
              placeholder="0"
              style={styles.input}
            />
          </label>
          <label style={styles.fieldLabel}>
            Order
            <select name="order" defaultValue={order} style={styles.select}>
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </select>
          </label>
          <button type="submit" style={styles.button}>
            Apply
          </button>
        </form>
      </section>

      <section style={styles.issueList} aria-label="Issues">
        {loadError ? (
          <div style={styles.emptyState}>
            Issue data is unavailable right now.
          </div>
        ) : rows.length ? (
          rows.map(({ bounty, issue }) => {
            const issueUrl = `https://github.com/${bounty.repository.owner}/${bounty.repository.repo}/issues/${bounty.issueNumber}`;
            const reward = bounty.rewards[0];
            const updatedAt = issue?.updatedAt ?? bounty.updatedAt;

            return (
              <a
                key={bounty.id}
                href={issue?.htmlUrl ?? issueUrl}
                target="_blank"
                rel="noreferrer"
                style={styles.issueRow}
              >
                <div style={styles.issueMain}>
                  <div style={styles.issueHeading}>
                    <span style={styles.repoName}>
                      {bounty.repository.owner}/{bounty.repository.repo}
                    </span>
                    <span style={styles.status}>
                      {issue?.state.toUpperCase() ?? bounty.status}
                    </span>
                  </div>
                  <h2 style={styles.issueTitle}>
                    {issue?.title ?? `Issue #${bounty.issueNumber}`}
                  </h2>
                  <p style={styles.issueMeta}>
                    #{bounty.issueNumber} · Label {bounty.labelName} · Updated{" "}
                    {formatDate(updatedAt)}
                    {reward
                      ? ` · Latest reward attempt ${reward.status.toLowerCase()}`
                      : ""}
                  </p>
                  {issue?.body ? (
                    <p style={styles.issueExcerpt}>{truncate(issue.body)}</p>
                  ) : null}
                </div>
                <div style={styles.amountBlock}>
                  <span style={styles.amount}>
                    {formatAmount(Number(bounty.amount))}
                  </span>
                  <span style={styles.currency}>{bounty.currency}</span>
                </div>
              </a>
            );
          })
        ) : (
          <div style={styles.emptyState}>
            No bounty issues match the current filters.
          </div>
        )}
      </section>
    </main>
  );
}

async function loadBounties({
  minBounty,
  order,
  sort,
}: {
  minBounty: number | null;
  order: SortOrder;
  sort: SortMode;
}): Promise<{ rows: IssueRow[]; error: boolean }> {
  try {
    const bounties = await prisma.bounty.findMany({
      where:
        minBounty === null
          ? undefined
          : {
              amount: {
                gte: minBounty,
              },
            },
      include: {
        repository: true,
        rewards: {
          orderBy: {
            updatedAt: "desc",
          },
          take: 1,
        },
      },
      orderBy:
        sort === "top"
          ? [{ amount: order }, { updatedAt: "desc" }]
          : [{ updatedAt: order }, { createdAt: order }],
      take: 100,
    });

    const rows = await Promise.all(
      bounties.map(async (bounty) => ({
        bounty,
        issue: await fetchIssueMetadata(bounty),
      })),
    );

    if (sort === "recent") {
      rows.sort((left, right) => {
        const leftDate = left.issue?.updatedAt ?? left.bounty.updatedAt;
        const rightDate = right.issue?.updatedAt ?? right.bounty.updatedAt;
        return order === "desc"
          ? rightDate.getTime() - leftDate.getTime()
          : leftDate.getTime() - rightDate.getTime();
      });
    }

    return { rows, error: false };
  } catch (error) {
    console.error("[issue-discovery] failed to load bounties", error);
    return { rows: [], error: true };
  }
}

async function fetchIssueMetadata(
  bounty: IssueBounty,
): Promise<IssueMetadata | null> {
  const owner = encodeURIComponent(bounty.repository.owner);
  const repo = encodeURIComponent(bounty.repository.repo);
  const url = `https://api.github.com/repos/${owner}/${repo}/issues/${bounty.issueNumber}`;

  try {
    const response = await fetch(url, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "pvium-github-app-issue-discovery",
      },
      next: {
        revalidate: 60,
      },
    });
    if (!response.ok) return null;

    const issue = (await response.json()) as {
      body?: string | null;
      created_at: string;
      html_url: string;
      state: string;
      title: string;
      updated_at: string;
    };

    return {
      body: issue.body ?? null,
      createdAt: new Date(issue.created_at),
      htmlUrl: issue.html_url,
      state: issue.state,
      title: issue.title,
      updatedAt: new Date(issue.updated_at),
    };
  } catch (error) {
    console.error("[issue-discovery] failed to load GitHub issue metadata", {
      issueNumber: bounty.issueNumber,
      repository: `${bounty.repository.owner}/${bounty.repository.repo}`,
      error,
    });
    return null;
  }
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div style={styles.metric}>
      <span style={styles.metricLabel}>{label}</span>
      <strong style={styles.metricValue}>{value}</strong>
    </div>
  );
}

function FilterLink({
  active,
  children,
  href,
}: {
  active: boolean;
  children: string;
  href: string;
}) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      style={active ? styles.activeTab : styles.tab}
    >
      {children}
    </a>
  );
}

function normalizeSort(value: string | string[] | undefined): SortMode {
  return firstValue(value) === "top" ? "top" : "recent";
}

function normalizeOrder(
  value: string | string[] | undefined,
  sort: SortMode,
): SortOrder {
  const raw = firstValue(value);
  if (raw === "asc" || raw === "desc") return raw;
  return sort === "top" ? "desc" : "desc";
}

function parseMinBounty(value: string | string[] | undefined) {
  const raw = firstValue(value);
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function firstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function buildHref({
  min,
  order,
  sort,
}: {
  min: number | null;
  order: SortOrder;
  sort: SortMode;
}) {
  const params = new URLSearchParams({ sort, order });
  if (min !== null) params.set("min", String(min));
  return `/?${params.toString()}`;
}

function formatAmount(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 6,
  }).format(value);
}

function formatDate(value: Date) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

function truncate(value: string) {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= 180) return compact;
  return `${compact.slice(0, 177)}...`;
}

const styles: Record<string, CSSProperties> = {
  page: {
    minHeight: "100vh",
    margin: 0,
    padding: "32px 20px 48px",
    background: "#f6f8fb",
    color: "#172033",
    fontFamily:
      'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  header: {
    maxWidth: 1120,
    margin: "0 auto 20px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  eyebrow: {
    margin: "0 0 6px",
    color: "#5a667a",
    fontSize: 13,
    fontWeight: 700,
    textTransform: "uppercase",
  },
  title: {
    margin: 0,
    fontSize: 34,
    lineHeight: 1.15,
    letterSpacing: 0,
  },
  headerActions: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
  },
  primaryLink: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 38,
    padding: "0 14px",
    borderRadius: 8,
    background: "#172033",
    color: "#ffffff",
    fontSize: 14,
    fontWeight: 700,
    textDecoration: "none",
  },
  secondaryLink: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 38,
    padding: "0 14px",
    border: "1px solid #c8d0df",
    borderRadius: 8,
    background: "#ffffff",
    color: "#172033",
    fontSize: 14,
    fontWeight: 700,
    textDecoration: "none",
  },
  summaryBand: {
    maxWidth: 1120,
    margin: "0 auto 16px",
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
    gap: 12,
  },
  metric: {
    padding: 16,
    border: "1px solid #dbe1ec",
    borderRadius: 8,
    background: "#ffffff",
  },
  metricLabel: {
    display: "block",
    marginBottom: 6,
    color: "#5a667a",
    fontSize: 13,
    fontWeight: 700,
  },
  metricValue: {
    display: "block",
    color: "#172033",
    fontSize: 24,
    lineHeight: 1.1,
  },
  toolbar: {
    maxWidth: 1120,
    margin: "0 auto 14px",
    display: "flex",
    alignItems: "end",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 14,
    padding: 14,
    border: "1px solid #dbe1ec",
    borderRadius: 8,
    background: "#ffffff",
  },
  tabs: {
    display: "inline-flex",
    flexWrap: "wrap",
    gap: 8,
  },
  tab: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 36,
    padding: "0 12px",
    border: "1px solid #d2d9e5",
    borderRadius: 8,
    background: "#ffffff",
    color: "#2f3b50",
    fontSize: 14,
    fontWeight: 700,
    textDecoration: "none",
  },
  activeTab: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 36,
    padding: "0 12px",
    border: "1px solid #172033",
    borderRadius: 8,
    background: "#172033",
    color: "#ffffff",
    fontSize: 14,
    fontWeight: 700,
    textDecoration: "none",
  },
  filterForm: {
    display: "flex",
    alignItems: "end",
    flexWrap: "wrap",
    gap: 10,
  },
  fieldLabel: {
    display: "grid",
    gap: 5,
    color: "#526074",
    fontSize: 12,
    fontWeight: 700,
  },
  input: {
    width: 130,
    minHeight: 36,
    boxSizing: "border-box",
    border: "1px solid #cbd3df",
    borderRadius: 8,
    padding: "0 10px",
    background: "#ffffff",
    color: "#172033",
    fontSize: 14,
  },
  select: {
    minHeight: 36,
    boxSizing: "border-box",
    border: "1px solid #cbd3df",
    borderRadius: 8,
    padding: "0 10px",
    background: "#ffffff",
    color: "#172033",
    fontSize: 14,
  },
  button: {
    minHeight: 36,
    border: "1px solid #172033",
    borderRadius: 8,
    padding: "0 14px",
    background: "#172033",
    color: "#ffffff",
    fontSize: 14,
    fontWeight: 700,
    cursor: "pointer",
  },
  issueList: {
    maxWidth: 1120,
    margin: "0 auto",
    display: "grid",
    gap: 10,
  },
  issueRow: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto",
    gap: 16,
    alignItems: "center",
    padding: 16,
    border: "1px solid #dbe1ec",
    borderRadius: 8,
    background: "#ffffff",
    color: "#172033",
    textDecoration: "none",
  },
  issueMain: {
    minWidth: 0,
  },
  issueHeading: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 8,
  },
  repoName: {
    color: "#526074",
    fontSize: 13,
    fontWeight: 700,
  },
  status: {
    display: "inline-flex",
    alignItems: "center",
    minHeight: 22,
    padding: "0 8px",
    borderRadius: 999,
    background: "#eef2f7",
    color: "#344054",
    fontSize: 12,
    fontWeight: 700,
  },
  issueTitle: {
    margin: "0 0 7px",
    fontSize: 20,
    lineHeight: 1.25,
    letterSpacing: 0,
  },
  issueMeta: {
    margin: 0,
    color: "#66748a",
    fontSize: 13,
    lineHeight: 1.45,
  },
  issueExcerpt: {
    maxWidth: 760,
    margin: "8px 0 0",
    color: "#526074",
    fontSize: 14,
    lineHeight: 1.45,
  },
  amountBlock: {
    minWidth: 112,
    textAlign: "right",
  },
  amount: {
    display: "block",
    color: "#172033",
    fontSize: 22,
    fontWeight: 800,
    lineHeight: 1.05,
  },
  currency: {
    display: "block",
    marginTop: 4,
    color: "#526074",
    fontSize: 12,
    fontWeight: 800,
  },
  emptyState: {
    padding: 26,
    border: "1px solid #dbe1ec",
    borderRadius: 8,
    background: "#ffffff",
    color: "#66748a",
    textAlign: "center",
  },
};
