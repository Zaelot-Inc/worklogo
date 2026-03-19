import type { AppConfig } from "./types.js";

export const APP_CONFIG: AppConfig = {
  paths: {
    googleCredentialsFile: "credentials.json",
    googleTokenFile: "token.json",
  },
  sourceLabels: {
    CALENDAR: "Google Calendar",
    JIRA: "JIRA",
    WAKATIME: "VS Code",
    GITHUB: "GitHub",
  },
  googleCalendar: {
    defaultCalendarId: "primary",
    listOptions: {
      singleEvents: true,
      orderBy: "startTime",
    },
  },
  jira: {
    apiSearchPath: "/rest/api/3/search/jql",
    issueCommentPathTemplate: "/rest/api/3/issue/{key}/comment",
    issueFields: "summary,updated",
    maxResults: 100,
    jql: {
      workedToday:
        "status CHANGED BY currentUser() AFTER startOfDay() ORDER BY updated DESC",
      updatedToday: "updated >= startOfDay() ORDER BY updated DESC",
    },
  },
  wakatime: {
    durationsUrl: "https://api.wakatime.com/api/v1/users/current/durations",
    sliceBy: "entity",
    maxFilesPerProject: 6,
    unknownProjectName: "Unknown project",
  },
  github: {
    apiBaseUrl: "https://api.github.com",
    apiVersion: "2022-11-28",
    acceptHeader: "application/vnd.github+json",
    pullsPerPage: 50,
    commentsPerPage: 100,
    pullsSort: "updated",
    pullsDirection: "desc",
    pullsPathTemplate: "/repos/{owner}/{name}/pulls",
    reviewCommentPath: "/pulls/comments",
    issueCommentPathTemplate: "/repos/{owner}/{name}/issues/{number}/comments",
    pullReviewsPathTemplate: "/repos/{owner}/{name}/pulls/{number}/reviews",
    pullCommitsPathTemplate: "/repos/{owner}/{name}/pulls/{number}/commits",
    reviewBodyMaxLength: 80,
  },
  summary: {
    timezone: "America/Argentina/Buenos_Aires",
    dateFormat: "DD/MM/YYYY",
    bullet: "-",
    titlePrefix: "Activities today",
    noActivityMessage: "No activity",
    successMessage: "Sent!",
    progressLabels: {
      meetings: "Meetings",
      jira: "Jira",
      wakatime: "Waka",
      github: "GitHub",
    },
    logPrefix: "   ->",
    truncation: {
      defaultMax: 100,
      jiraCommentMax: 80,
    },
  },
};
