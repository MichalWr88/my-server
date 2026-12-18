// Minimal Jira REST client on top of the built-in fetch. Replaces the
// unmaintained `jira-client` package, whose `request`/`postman-request`
// dependency chain carries unfixable advisories. Endpoints and query
// defaults mirror what `jira-client` sent, so responses keep their shape.

export type JsonResponse = any;
export type IssueObject = any;

export interface SearchQuery {
  fields?: string[];
  maxResults?: number;
  expand?: string[];
}

type QueryValue = string | number | boolean | undefined;
type Query = Record<string, QueryValue>;

interface JiraClientOptions {
  host: string;
  username: string;
  password: string;
  apiVersion: string;
}

export class JiraClient {
  private readonly authHeader: string;

  constructor(private readonly options: JiraClientOptions) {
    this.authHeader = `Basic ${Buffer.from(
      `${options.username}:${options.password}`
    ).toString("base64")}`;
  }

  private url(path: string, query: Query = {}): string {
    const url = new URL(`https://${this.options.host}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  private async request(
    method: string,
    path: string,
    query?: Query,
    body?: unknown
  ): Promise<JsonResponse> {
    const response = await fetch(this.url(path, query), {
      method,
      headers: {
        Authorization: this.authHeader,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!response.ok) {
      throw new Error(`Jira ${method} ${path} failed: ${response.status} ${text}`);
    }
    if (Array.isArray(data?.errorMessages) && data.errorMessages.length > 0) {
      throw new Error(data.errorMessages.join(", "));
    }
    return data;
  }

  private api(path: string) {
    return `/rest/api/${this.options.apiVersion}${path}`;
  }

  private agile(path: string) {
    return `/rest/agile/1.0${path}`;
  }

  private greenhopper(path: string) {
    return `/rest/greenhopper/1.0${path}`;
  }

  findIssue(issueKey: string) {
    return this.request("GET", this.api(`/issue/${encodeURIComponent(issueKey)}`), {
      expand: "",
      fields: "*all",
      properties: "*all",
      fieldsByKeys: false,
    });
  }

  updateIssue(issueId: string, issueUpdate: unknown, query: Query = {}) {
    return this.request(
      "PUT",
      this.api(`/issue/${encodeURIComponent(issueId)}`),
      query,
      issueUpdate
    );
  }

  getCurrentUser() {
    return this.request("GET", this.api("/myself"));
  }

  getIssue(issueIdOrKey: string, fields?: string | string[], expand?: string) {
    return this.request(
      "GET",
      this.agile(`/issue/${encodeURIComponent(issueIdOrKey)}`),
      { fields: Array.isArray(fields) ? fields.join(",") : fields, expand }
    );
  }

  getSprint(sprintId: string) {
    return this.request("GET", this.agile(`/sprint/${encodeURIComponent(sprintId)}`));
  }

  getUsersInGroup(groupname: string, startAt = 0, maxResults = 50) {
    return this.request("GET", this.api("/group"), {
      groupname,
      expand: `users[${startAt}:${maxResults}]`,
    });
  }

  getAllSprints(boardId: string, startAt = 0, maxResults = 50, state?: string) {
    return this.request(
      "GET",
      this.agile(`/board/${encodeURIComponent(boardId)}/sprint`),
      { startAt, maxResults, state }
    );
  }

  async getLastSprintForRapidView(rapidViewId: string) {
    const response = await this.request(
      "GET",
      this.greenhopper(`/sprintquery/${encodeURIComponent(rapidViewId)}`)
    );
    return response.sprints.pop();
  }

  getSprintIssues(rapidViewId: string, sprintId: string) {
    return this.request("GET", this.greenhopper("/rapid/charts/sprintreport"), {
      rapidViewId,
      sprintId,
    });
  }

  addWorklog(issueId: string, worklog: unknown) {
    return this.request(
      "POST",
      this.api(`/issue/${encodeURIComponent(issueId)}/worklog`),
      { adjustEstimate: "auto" },
      worklog
    );
  }

  getIssueWorklogs(issueId: string, startAt = 0, maxResults = 1000) {
    return this.request(
      "GET",
      this.api(`/issue/${encodeURIComponent(issueId)}/worklog`),
      { startAt, maxResults }
    );
  }
}
