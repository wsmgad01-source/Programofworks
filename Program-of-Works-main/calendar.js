const monthLabel = document.querySelector("#calendar-month");
const calendarDays = document.querySelector("#calendar-days");
const calendarAgenda = document.querySelector("#calendar-agenda");
const calendarStatus = document.querySelector("#data-status");
let submissions = [];
let eventsByMonth = new Map();
let calendarRequestInProgress = false;
let hasLoadedCalendar = false;
let calendarLoadFailed = false;
const now = new Date();
let visibleMonth = new Date(now.getFullYear(), now.getMonth(), 1);

function dateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validCalendarSubmissions(submissions) {
  return submissions.filter((submission) =>
    submission &&
    typeof submission.date === "string" &&
    isValidCalendarDate(submission.date) &&
    typeof submission.name === "string" &&
    typeof submission.department === "string" &&
    typeof submission.type === "string"
  );
}

function indexCalendarSubmissions(items) {
  const index = new Map();
  items.forEach((submission) => {
    const monthKey = submission.date.slice(0, 7);
    if (!index.has(monthKey)) {
      index.set(monthKey, { submissions: [], byDate: new Map() });
    }
    const month = index.get(monthKey);
    month.submissions.push(submission);
    if (!month.byDate.has(submission.date)) month.byDate.set(submission.date, []);
    month.byDate.get(submission.date).push(submission);
  });
  return index;
}

function sameCalendarSubmissions(current, updated) {
  return current.length === updated.length &&
    current.every((submission, index) => {
      const nextSubmission = updated[index];
      return submission.id === nextSubmission.id &&
        submission.date === nextSubmission.date &&
        submission.name === nextSubmission.name &&
        submission.department === nextSubmission.department &&
        submission.type === nextSubmission.type;
    });
}

function createCalendarEvent(submission, compact) {
  const item = document.createElement(compact ? "div" : "li");
  item.className = compact ? "calendar-event" : "calendar-agenda-item";

  if (!compact) {
    const date = document.createElement("time");
    date.className = "calendar-agenda-date";
    date.dateTime = submission.date;
    date.textContent = EventApp.formatDate(submission.date);
    item.append(date);
  }

  const details = document.createElement("span");
  details.className = "calendar-event-details";
  const name = document.createElement("strong");
  name.className = "calendar-event-name";
  name.textContent = submission.name;
  const department = document.createElement("small");
  department.textContent = `${submission.department} · ${submission.type}`;
  details.append(name, department);
  item.append(details);
  return item;
}

function renderCalendar() {
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthData = eventsByMonth.get(monthKey) || { submissions: [], byDate: new Map() };
  const monthEvents = monthData.submissions;

  monthLabel.textContent = visibleMonth.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric"
  });
  calendarDays.replaceChildren();

  const firstDayOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cellCount = Math.ceil((firstDayOffset + daysInMonth) / 7) * 7;
  const todayKey = dateKey(new Date());

  for (let index = 0; index < cellCount; index += 1) {
    const date = new Date(year, month, index - firstDayOffset + 1);
    const key = dateKey(date);
    const events = monthData.byDate.get(key) || [];
    const cell = document.createElement("article");
    cell.className = "calendar-day";
    if (date.getMonth() !== month) cell.classList.add("is-outside-month");
    if (key === todayKey) cell.classList.add("is-today");
    cell.setAttribute(
      "aria-label",
      `${date.toLocaleDateString(undefined, { dateStyle: "full" })}, ${events.length} approved items`
    );

    const dateLabel = document.createElement("time");
    dateLabel.className = "calendar-day-number";
    dateLabel.dateTime = key;
    dateLabel.textContent = String(date.getDate());
    cell.append(dateLabel);
    events.slice(0, 2).forEach((submission) => {
      cell.append(createCalendarEvent(submission, true));
    });
    if (events.length > 2) {
      const more = document.createElement("span");
      more.className = "calendar-more";
      more.textContent = `+${events.length - 2} more`;
      cell.append(more);
    }
    calendarDays.append(cell);
  }

  calendarAgenda.replaceChildren();
  if (monthEvents.length === 0) {
    const empty = document.createElement("li");
    empty.className = "calendar-empty";
    empty.textContent = !hasLoadedCalendar
      ? calendarLoadFailed
        ? "Calendar items could not be loaded."
        : "Loading approved programs…"
      : "No approved programs or events this month.";
    calendarAgenda.append(empty);
    return;
  }
  monthEvents.forEach((submission) => {
    calendarAgenda.append(createCalendarEvent(submission, false));
  });
}

document.querySelector("#previous-month").addEventListener("click", () => {
  visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1);
  renderCalendar();
});

document.querySelector("#next-month").addEventListener("click", () => {
  visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1);
  renderCalendar();
});

async function loadCalendar() {
  if (calendarRequestInProgress || document.visibilityState === "hidden") return;
  calendarRequestInProgress = true;
  try {
    const result = await EventApp.request("/api/calendar");
    if (!Array.isArray(result.submissions)) {
      throw new Error("The server returned an invalid calendar.");
    }
    const updatedSubmissions = validCalendarSubmissions(result.submissions);
    const changed = !hasLoadedCalendar ||
      !sameCalendarSubmissions(submissions, updatedSubmissions);
    if (changed) {
      submissions = updatedSubmissions;
      eventsByMonth = indexCalendarSubmissions(updatedSubmissions);
    }
    hasLoadedCalendar = true;
    calendarLoadFailed = false;
    if (changed) renderCalendar();
    calendarStatus.textContent = "";
  } catch (error) {
    calendarLoadFailed = true;
    if (!hasLoadedCalendar) renderCalendar();
    calendarStatus.textContent = `Could not load the calendar: ${error.message}`;
  } finally {
    calendarRequestInProgress = false;
  }
}

function configureCalendarWorkspace(user) {
  const stage = EventApp.approvalStageForUser(user);
  const stageName = stage === "omm"
    ? "OMM"
    : stage
      ? stage[0].toUpperCase() + stage.slice(1)
      : null;
  const workspaceName = stageName || (
    user.role === "admin" ? "Admin" : user.department
  );
  const isAdmin = user.role === "admin";
  const reviewLink = document.querySelector("#admin-review-link");
  const reviewedLink = document.querySelector("#reviewed-link");
  const departmentLink = document.querySelector("#department-status-link");

  reviewLink.hidden = !isAdmin && !stage;
  reviewedLink.hidden = !isAdmin;
  departmentLink.hidden = isAdmin;
  EventApp.setWorkspaceUser(user);

  if (stage) {
    reviewedLink.hidden = true;
    departmentLink.href = "department.html";
  }

  document.querySelector("#calendar-eyebrow").textContent =
    `${workspaceName} workspace`;
  document.querySelector("#calendar-intro").textContent = stage
    ? `Browse approved programs while staying in the ${stageName} workspace.`
    : "Browse approved programs from all departments.";
  document.title = `Calendar | ${workspaceName} Workspace`;
}

function renderCachedCalendar() {
  const cachedCalendar = EventApp.cachedRequest("/api/calendar");
  if (!cachedCalendar || !Array.isArray(cachedCalendar.submissions)) return false;

  submissions = validCalendarSubmissions(cachedCalendar.submissions);
  eventsByMonth = indexCalendarSubmissions(submissions);
  hasLoadedCalendar = true;
  renderCalendar();
  return true;
}

const cachedUser = EventApp.cachedSessionUser();
if (cachedUser) {
  configureCalendarWorkspace(cachedUser);
  if (!renderCachedCalendar()) renderCalendar();
  document.body.classList.add("role-verified");
} else {
  renderCalendar();
}

loadCalendar();

EventApp.requireRole("authenticated")
  .then((user) => {
    if (!user) return;
    configureCalendarWorkspace(user);
    document.body.classList.add("role-verified");

    if (!hasLoadedCalendar) loadCalendar();
    window.setInterval(loadCalendar, 15000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") loadCalendar();
    });
  })
  .catch((error) => {
    calendarStatus.textContent = `Could not verify your sign-in: ${error.message}`;
  });
