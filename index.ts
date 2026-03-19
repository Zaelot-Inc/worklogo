import fs from "fs";
import dotenv from "dotenv";
import axios from "axios";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import { google } from "googleapis";
import { IncomingWebhook } from "@slack/webhook";
import { APP_CONFIG } from "./app.config.js";
import { INTEGRATIONS } from "./integrations.config.js";
import type {
  AdfNode,
  GitHubConversationCommentResult,
  GitHubIssueComment,
  GitHubPullComment,
  GitHubPullCommit,
  GitHubPullRequest,
  GitHubReview,
  GitHubReviewResult,
  GitHubUpdatedPrResult,
  GoogleCredentialsFile,
  JiraComment,
  JiraCommentsResponse,
  JiraIssue,
  JiraSearchResponse,
  ProgressTracker,
  WakaTimeDurationsResponse,
} from "./types.js";

dotenv.config();

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = APP_CONFIG.summary.timezone;
const SOURCE = APP_CONFIG.sourceLabels;

const {
  SLACK_WEBHOOK_URL,
  GOOGLE_CALENDAR_ID = APP_CONFIG.googleCalendar.defaultCalendarId,
  JIRA_BASE_URL,
  JIRA_EMAIL,
  JIRA_API_TOKEN,
  JIRA_ACCOUNT_ID,
  JIRA_DISPLAY_NAME,
  WAKATIME_API_KEY,
  GITHUB_TOKEN,
  GITHUB_USERNAME,
  GITHUB_REPOS,
} = process.env;

if (!SLACK_WEBHOOK_URL) {
  throw new Error("Missing SLACK_WEBHOOK_URL");
}

const webhook = new IncomingWebhook(SLACK_WEBHOOK_URL);

const github = axios.create({
  baseURL: APP_CONFIG.github.apiBaseUrl,
  headers: {
    Authorization: GITHUB_TOKEN ? `Bearer ${GITHUB_TOKEN}` : undefined,
    Accept: APP_CONFIG.github.acceptHeader,
    "X-GitHub-Api-Version": APP_CONFIG.github.apiVersion,
  },
});

function uniq<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

function cleanText(text: unknown): string {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function todayIsoDate(): string {
  return dayjs().tz(TZ).format("YYYY-MM-DD");
}

function isTodayInTZ(date?: string): boolean {
  if (!date) return false;
  return dayjs(date).tz(TZ).format("YYYY-MM-DD") === todayIsoDate();
}

function truncate(
  text: unknown,
  max = APP_CONFIG.summary.truncation.defaultMax,
): string {
  const normalized = cleanText(text);
  return normalized.length > max
    ? `${normalized.slice(0, max - 3)}...`
    : normalized;
}

function extractTextFromADF(node?: AdfNode): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (Array.isArray(node.content)) {
    return node.content.map(extractTextFromADF).join(" ");
  }
  return "";
}

function getTodayRange() {
  return {
    start: dayjs().tz(TZ).startOf("day"),
    end: dayjs().tz(TZ).endOf("day"),
  };
}

function createProgress(total: number): ProgressTracker {
  let current = 0;

  return {
    step(label: string) {
      current += 1;
      console.log(`[${current}/${total}] ${label}`);
    },
    log(message: string) {
      console.log(APP_CONFIG.summary.logPrefix, message);
    },
  };
}

function hasJiraConfig(): boolean {
  return Boolean(JIRA_BASE_URL && JIRA_EMAIL && JIRA_API_TOKEN);
}

function hasGitHubConfig(): boolean {
  return Boolean(GITHUB_TOKEN && GITHUB_USERNAME);
}

async function authorizeGoogle() {
  const credentials = JSON.parse(
    fs.readFileSync(APP_CONFIG.paths.googleCredentialsFile, "utf8"),
  ) as GoogleCredentialsFile;
  const config = credentials.installed ?? credentials.web;

  if (!config) {
    throw new Error(
      `Missing Google OAuth configuration in ${APP_CONFIG.paths.googleCredentialsFile}`,
    );
  }

  const auth = new google.auth.OAuth2(
    config.client_id,
    config.client_secret,
    config.redirect_uris[0],
  );

  const token = JSON.parse(
    fs.readFileSync(APP_CONFIG.paths.googleTokenFile, "utf8"),
  ) as Record<string, unknown>;
  auth.setCredentials(token);

  return auth;
}

async function getMeetings(): Promise<string[]> {
  if (!INTEGRATIONS.googleCalendar) return [];

  const auth = await authorizeGoogle();
  const calendar = google.calendar({ version: "v3", auth });
  const { start, end } = getTodayRange();

  const { data } = await calendar.events.list({
    calendarId: GOOGLE_CALENDAR_ID,
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
    ...APP_CONFIG.googleCalendar.listOptions,
  });

  return (data.items ?? [])
    .filter((event) => event.status !== "cancelled" && event.summary)
    .map(
      (event) => `${SOURCE.CALENDAR}: Meeting - ${cleanText(event.summary)}`,
    );
}

function jiraHeaders(): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(
      `${JIRA_EMAIL ?? ""}:${JIRA_API_TOKEN ?? ""}`,
    ).toString("base64")}`,
    Accept: "application/json",
  };
}

async function searchJira(jql: string): Promise<JiraIssue[]> {
  const { data } = await axios.get<JiraSearchResponse>(
    `${JIRA_BASE_URL}${APP_CONFIG.jira.apiSearchPath}`,
    {
      params: {
        jql,
        maxResults: APP_CONFIG.jira.maxResults,
        fields: APP_CONFIG.jira.issueFields,
      },
      headers: jiraHeaders(),
    },
  );

  return data.issues ?? [];
}

async function getIssueComments(key: string): Promise<JiraComment[]> {
  const { data } = await axios.get<JiraCommentsResponse>(
    `${JIRA_BASE_URL}${formatPath(APP_CONFIG.jira.issueCommentPathTemplate, { key })}`,
    {
      params: { maxResults: APP_CONFIG.jira.maxResults },
      headers: jiraHeaders(),
    },
  );

  return data.comments ?? [];
}

function isMyComment(comment: JiraComment): boolean {
  const candidates = [
    comment.author?.emailAddress,
    comment.author?.accountId,
    comment.author?.displayName,
    comment.updateAuthor?.emailAddress,
    comment.updateAuthor?.accountId,
    comment.updateAuthor?.displayName,
  ]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());

  const expected = [JIRA_EMAIL, JIRA_ACCOUNT_ID, JIRA_DISPLAY_NAME]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());

  return expected.some((value) => candidates.includes(value));
}

async function getJiraBullets(progress: ProgressTracker): Promise<string[]> {
  if (!INTEGRATIONS.jira || !hasJiraConfig()) return [];

  const worked = await searchJira(APP_CONFIG.jira.jql.workedToday);
  const updated = await searchJira(APP_CONFIG.jira.jql.updatedToday);

  const issuesByKey = new Map<string, JiraIssue>();
  [...worked, ...updated].forEach((issue) => issuesByKey.set(issue.key, issue));

  const bullets = worked.map(
    (issue) =>
      `${SOURCE.JIRA}: Worked on ${issue.key} - ${cleanText(issue.fields?.summary)}`,
  );

  for (const issue of issuesByKey.values()) {
    progress.log(`Checking Jira comments for ${issue.key}`);

    const comments = await getIssueComments(issue.key);
    const mine = comments.filter(
      (comment) => isTodayInTZ(comment.created) && isMyComment(comment),
    );

    for (const comment of mine) {
      const text = truncate(
        extractTextFromADF(comment.body),
        APP_CONFIG.summary.truncation.jiraCommentMax,
      );
      bullets.push(
        text
          ? `${SOURCE.JIRA}: Commented on ${issue.key} - ${text}`
          : `${SOURCE.JIRA}: Commented on ${issue.key}`,
      );
    }
  }

  return uniq(bullets);
}

async function getWakaTimeBullets(): Promise<string[]> {
  if (!INTEGRATIONS.wakatime || !WAKATIME_API_KEY) return [];

  const auth = Buffer.from(WAKATIME_API_KEY).toString("base64");
  const { data } = await axios.get<WakaTimeDurationsResponse>(
    APP_CONFIG.wakatime.durationsUrl,
    {
      params: {
        date: todayIsoDate(),
        slice_by: APP_CONFIG.wakatime.sliceBy,
      },
      headers: { Authorization: `Basic ${auth}` },
    },
  );

  const rows = data.data ?? [];
  if (rows.length === 0) return [];

  const filesByProject = new Map<string, Set<string>>();

  for (const row of rows) {
    const project = cleanText(
      row.project || APP_CONFIG.wakatime.unknownProjectName,
    );
    const entity = row.entity ?? "";
    const file = entity.split(/[\\/]/).pop();

    if (!filesByProject.has(project)) {
      filesByProject.set(project, new Set<string>());
    }

    if (file && !file.startsWith(".")) {
      filesByProject.get(project)?.add(file);
    }
  }

  const bullets: string[] = [];

  for (const [project, fileSet] of filesByProject.entries()) {
    const files = [...fileSet].slice(0, APP_CONFIG.wakatime.maxFilesPerProject);

    if (files.length > 0) {
      bullets.push(
        `${SOURCE.WAKATIME}: ${project} - files: ${files.join(", ")}`,
      );
    } else {
      bullets.push(`${SOURCE.WAKATIME}: ${project}`);
    }
  }

  return bullets;
}

function splitRepo(repo: string): [string, string] {
  const [owner, name] = repo.split("/");

  if (!owner || !name) {
    throw new Error(`Invalid GitHub repo format: ${repo}`);
  }

  return [owner, name];
}

function formatPath(
  template: string,
  values: Record<string, string | number>,
): string {
  return Object.entries(values).reduce(
    (result, [key, value]) => result.replace(`{${key}}`, String(value)),
    template,
  );
}

async function getPulls(
  repo: string,
  state: "open" | "all" = "all",
): Promise<GitHubPullRequest[]> {
  const [owner, name] = splitRepo(repo);

  const { data } = await github.get<GitHubPullRequest[]>(
    formatPath(APP_CONFIG.github.pullsPathTemplate, { owner, name }),
    {
      params: {
        state,
        sort: APP_CONFIG.github.pullsSort,
        direction: APP_CONFIG.github.pullsDirection,
        per_page: APP_CONFIG.github.pullsPerPage,
      },
    },
  );

  return data;
}

async function getCreatedPRs(repo: string): Promise<GitHubPullRequest[]> {
  if (!GITHUB_USERNAME) return [];

  const pulls = await getPulls(repo, "all");

  return pulls.filter(
    (pr) =>
      pr.user?.login?.toLowerCase() === GITHUB_USERNAME.toLowerCase() &&
      isTodayInTZ(pr.created_at),
  );
}

async function getReviewedPRs(
  repo: string,
  progress: ProgressTracker,
): Promise<GitHubReviewResult[]> {
  if (!GITHUB_USERNAME) return [];

  const [owner, name] = splitRepo(repo);
  const pulls = await getPulls(repo, "all");
  const results: GitHubReviewResult[] = [];

  for (const pr of pulls) {
    progress.log(`Checking reviews for ${repo} PR #${pr.number}`);

    const reviewsRes = await github.get<GitHubReview[]>(
      formatPath(APP_CONFIG.github.pullReviewsPathTemplate, {
        owner,
        name,
        number: pr.number,
      }),
    );

    const myReviewsToday = reviewsRes.data.filter(
      (review) =>
        review.user?.login?.toLowerCase() === GITHUB_USERNAME.toLowerCase() &&
        isTodayInTZ(review.submitted_at),
    );

    for (const review of myReviewsToday) {
      results.push({
        repo,
        number: pr.number,
        title: pr.title,
        state: review.state,
        body: cleanText(review.body),
      });
    }
  }

  return results;
}

async function getReviewComments(repo: string): Promise<GitHubPullComment[]> {
  if (!GITHUB_USERNAME) return [];

  const [owner, name] = splitRepo(repo);
  const { data } = await github.get<GitHubPullComment[]>(
    `/repos/${owner}/${name}${APP_CONFIG.github.reviewCommentPath}`,
    {
      params: {
        sort: APP_CONFIG.github.pullsSort,
        direction: APP_CONFIG.github.pullsDirection,
        per_page: APP_CONFIG.github.commentsPerPage,
      },
    },
  );

  return data.filter(
    (comment) =>
      comment.user?.login?.toLowerCase() === GITHUB_USERNAME.toLowerCase() &&
      isTodayInTZ(comment.created_at),
  );
}

async function getPRConversationComments(
  repo: string,
  progress: ProgressTracker,
): Promise<GitHubConversationCommentResult[]> {
  if (!GITHUB_USERNAME) return [];

  const [owner, name] = splitRepo(repo);
  const pulls = await getPulls(repo, "all");
  const results: GitHubConversationCommentResult[] = [];

  for (const pr of pulls) {
    progress.log(`Checking conversation comments for ${repo} PR #${pr.number}`);

    const commentsRes = await github.get<GitHubIssueComment[]>(
      formatPath(APP_CONFIG.github.issueCommentPathTemplate, {
        owner,
        name,
        number: pr.number,
      }),
      {
        params: {
          per_page: APP_CONFIG.github.commentsPerPage,
        },
      },
    );

    const mineToday = commentsRes.data.filter(
      (comment) =>
        comment.user?.login?.toLowerCase() === GITHUB_USERNAME.toLowerCase() &&
        isTodayInTZ(comment.created_at),
    );

    for (const comment of mineToday) {
      results.push({
        repo,
        number: pr.number,
        title: pr.title,
        body: cleanText(comment.body),
      });
    }
  }

  return results;
}

async function getUpdatedPRsByMyCommits(
  repo: string,
  progress: ProgressTracker,
): Promise<GitHubUpdatedPrResult[]> {
  if (!GITHUB_USERNAME) return [];

  const [owner, name] = splitRepo(repo);
  const pulls = await getPulls(repo, "open");
  const results: GitHubUpdatedPrResult[] = [];

  for (const pr of pulls) {
    progress.log(`Checking commits for ${repo} PR #${pr.number}`);

    const commitsRes = await github.get<GitHubPullCommit[]>(
      formatPath(APP_CONFIG.github.pullCommitsPathTemplate, {
        owner,
        name,
        number: pr.number,
      }),
    );

    const myCommitsToday = commitsRes.data.filter((commit) => {
      const authorLogin = commit.author?.login?.toLowerCase() ?? "";
      const commitDate = commit.commit?.author?.date;

      return (
        authorLogin === GITHUB_USERNAME.toLowerCase() && isTodayInTZ(commitDate)
      );
    });

    if (myCommitsToday.length > 0) {
      results.push({
        repo,
        number: pr.number,
        title: pr.title,
        commits: myCommitsToday.length,
      });
    }
  }

  return results;
}

async function getGitHubBullets(progress: ProgressTracker): Promise<string[]> {
  if (!INTEGRATIONS.github || !hasGitHubConfig()) return [];

  const repos = (GITHUB_REPOS ?? "")
    .split(",")
    .map((repo) => repo.trim())
    .filter(Boolean);

  const bullets: string[] = [];

  for (const repo of repos) {
    progress.log(`Processing repo ${repo}`);

    const created = await getCreatedPRs(repo);
    const reviewed = await getReviewedPRs(repo, progress);
    const inlineComments = await getReviewComments(repo);
    const conversationComments = await getPRConversationComments(
      repo,
      progress,
    );
    const updatedByCommits = await getUpdatedPRsByMyCommits(repo, progress);

    for (const pr of created) {
      bullets.push(
        `${SOURCE.GITHUB}: Created PR in ${repo} - #${pr.number} ${cleanText(pr.title)}`,
      );
    }

    for (const review of reviewed) {
      if (review.body) {
        bullets.push(
          `${SOURCE.GITHUB}: Reviewed PR in ${repo} - #${review.number} ${cleanText(review.title)} [${review.state}] - ${truncate(review.body, APP_CONFIG.github.reviewBodyMaxLength)}`,
        );
      } else {
        bullets.push(
          `${SOURCE.GITHUB}: Reviewed PR in ${repo} - #${review.number} ${cleanText(review.title)} [${review.state}]`,
        );
      }
    }

    for (const comment of inlineComments) {
      const prNumber = comment.pull_request_url.split("/").pop() ?? "";
      const suffix = comment.path ? ` (${comment.path})` : "";
      bullets.push(
        `${SOURCE.GITHUB}: Inline comment in ${repo} - PR #${prNumber}${suffix}`,
      );
    }

    for (const comment of conversationComments) {
      if (comment.body) {
        bullets.push(
          `${SOURCE.GITHUB}: Commented on PR in ${repo} - #${comment.number} ${truncate(comment.body, APP_CONFIG.summary.truncation.jiraCommentMax)}`,
        );
      } else {
        bullets.push(
          `${SOURCE.GITHUB}: Commented on PR in ${repo} - #${comment.number}`,
        );
      }
    }

    for (const pr of updatedByCommits) {
      bullets.push(
        `${SOURCE.GITHUB}: Pushed changes to PR in ${repo} - #${pr.number} ${cleanText(pr.title)}`,
      );
    }
  }

  return uniq(bullets);
}

async function main(): Promise<void> {
  const enabledSources = [
    {
      enabled: INTEGRATIONS.googleCalendar,
      label: APP_CONFIG.summary.progressLabels.meetings,
    },
    { enabled: INTEGRATIONS.jira, label: APP_CONFIG.summary.progressLabels.jira },
    {
      enabled: INTEGRATIONS.wakatime,
      label: APP_CONFIG.summary.progressLabels.wakatime,
    },
    {
      enabled: INTEGRATIONS.github,
      label: APP_CONFIG.summary.progressLabels.github,
    },
  ].filter((source) => source.enabled);

  const progress = createProgress(enabledSources.length || 1);

  let meetings: string[] = [];
  if (INTEGRATIONS.googleCalendar) {
    progress.step(APP_CONFIG.summary.progressLabels.meetings);
    meetings = await getMeetings().catch((error: unknown) => {
      const err = error as { response?: { data?: unknown }; message?: string };
      console.error("Meetings error:", err.response?.data || err.message);
      return [];
    });
  }

  let jira: string[] = [];
  if (INTEGRATIONS.jira) {
    progress.step(APP_CONFIG.summary.progressLabels.jira);
    jira = await getJiraBullets(progress).catch((error: unknown) => {
      const err = error as { response?: { data?: unknown }; message?: string };
      console.error("Jira error:", err.response?.data || err.message);
      return [];
    });
  }

  let waka: string[] = [];
  if (INTEGRATIONS.wakatime) {
    progress.step(APP_CONFIG.summary.progressLabels.wakatime);
    waka = await getWakaTimeBullets().catch((error: unknown) => {
      const err = error as { response?: { data?: unknown }; message?: string };
      console.error("WakaTime error:", err.response?.data || err.message);
      return [];
    });
  }

  let githubBullets: string[] = [];
  if (INTEGRATIONS.github) {
    progress.step(APP_CONFIG.summary.progressLabels.github);
    githubBullets = await getGitHubBullets(progress).catch(
      (error: unknown) => {
        const err = error as {
          response?: { data?: unknown };
          message?: string;
        };
        console.error("GitHub error:", err.response?.data || err.message);
        return [];
      },
    );
  }

  const bullets = uniq([...meetings, ...jira, ...waka, ...githubBullets]);

  if (bullets.length === 0) {
    console.log(APP_CONFIG.summary.noActivityMessage);
    return;
  }

  const text =
    `${APP_CONFIG.summary.titlePrefix} (${dayjs().tz(TZ).format(APP_CONFIG.summary.dateFormat)})\n\n` +
    bullets.map((bullet) => `${APP_CONFIG.summary.bullet} ${bullet}`).join("\n");

  await webhook.send({ text });

  console.log(APP_CONFIG.summary.successMessage);
  console.log(text);
}

main().catch((error: unknown) => {
  const err = error as { response?: { data?: unknown }; message?: string };
  console.error("Fatal error:", err.response?.data || err.message);
});
