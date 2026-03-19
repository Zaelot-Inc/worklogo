export interface IntegrationConfig {
  googleCalendar: boolean;
  jira: boolean;
  wakatime: boolean;
  github: boolean;
}

export interface SourceLabels {
  CALENDAR: string;
  JIRA: string;
  WAKATIME: string;
  GITHUB: string;
}

export interface AppPathsConfig {
  googleCredentialsFile: string;
  googleTokenFile: string;
}

export interface GoogleCalendarConfig {
  defaultCalendarId: string;
  listOptions: {
    singleEvents: boolean;
    orderBy: "startTime";
  };
}

export interface JiraConfig {
  apiSearchPath: string;
  issueCommentPathTemplate: string;
  issueFields: string;
  maxResults: number;
  jql: {
    workedToday: string;
    updatedToday: string;
  };
}

export interface WakaTimeConfig {
  durationsUrl: string;
  sliceBy: "entity";
  maxFilesPerProject: number;
  unknownProjectName: string;
}

export interface GitHubConfig {
  apiBaseUrl: string;
  apiVersion: string;
  acceptHeader: string;
  pullsPerPage: number;
  commentsPerPage: number;
  pullsSort: "updated";
  pullsDirection: "desc";
  pullsPathTemplate: string;
  reviewCommentPath: string;
  issueCommentPathTemplate: string;
  pullReviewsPathTemplate: string;
  pullCommitsPathTemplate: string;
  reviewBodyMaxLength: number;
}

export interface SummaryConfig {
  timezone: string;
  dateFormat: string;
  bullet: string;
  titlePrefix: string;
  noActivityMessage: string;
  successMessage: string;
  progressLabels: {
    meetings: string;
    jira: string;
    wakatime: string;
    github: string;
  };
  logPrefix: string;
  truncation: {
    defaultMax: number;
    jiraCommentMax: number;
  };
}

export interface AppConfig {
  paths: AppPathsConfig;
  sourceLabels: SourceLabels;
  googleCalendar: GoogleCalendarConfig;
  jira: JiraConfig;
  wakatime: WakaTimeConfig;
  github: GitHubConfig;
  summary: SummaryConfig;
}

export interface ProgressTracker {
  step(label: string): void;
  log(message: string): void;
}

export interface GoogleOAuthClientConfig {
  client_id: string;
  client_secret: string;
  redirect_uris: string[];
}

export interface GoogleCredentialsFile {
  installed?: GoogleOAuthClientConfig;
  web?: GoogleOAuthClientConfig;
}

export interface AdfNode {
  text?: string;
  content?: AdfNode[];
}

export interface JiraIssue {
  key: string;
  fields?: {
    summary?: string;
    updated?: string;
  };
}

export interface JiraSearchResponse {
  issues?: JiraIssue[];
}

export interface JiraUser {
  emailAddress?: string;
  accountId?: string;
  displayName?: string;
}

export interface JiraComment {
  created?: string;
  body?: AdfNode;
  author?: JiraUser;
  updateAuthor?: JiraUser;
}

export interface JiraCommentsResponse {
  comments?: JiraComment[];
}

export interface WakaTimeDurationRow {
  project?: string;
  entity?: string;
}

export interface WakaTimeDurationsResponse {
  data?: WakaTimeDurationRow[];
}

export interface GitHubUser {
  login?: string;
}

export interface GitHubPullRequest {
  number: number;
  title: string;
  created_at?: string;
  user?: GitHubUser;
}

export interface GitHubReview {
  state: string;
  body?: string;
  submitted_at?: string;
  user?: GitHubUser;
}

export interface GitHubPullComment {
  created_at?: string;
  path?: string;
  pull_request_url: string;
  user?: GitHubUser;
  body?: string;
}

export interface GitHubIssueComment {
  created_at?: string;
  body?: string;
  user?: GitHubUser;
}

export interface GitHubPullCommit {
  author?: GitHubUser;
  commit?: {
    author?: {
      date?: string;
    };
  };
}

export interface GitHubReviewResult {
  repo: string;
  number: number;
  title: string;
  state: string;
  body: string;
}

export interface GitHubConversationCommentResult {
  repo: string;
  number: number;
  title: string;
  body: string;
}

export interface GitHubUpdatedPrResult {
  repo: string;
  number: number;
  title: string;
  commits: number;
}
