const pageType = document.body.dataset.page;
const dataStatus = document.querySelector("#data-status");
const reviewList = document.querySelector("#review-list");
const approvedList = document.querySelector("#approved-list");
const returnPanel = document.querySelector("#return-panel");
const returnForm = document.querySelector("#return-form");
const returnProgramSelect = document.querySelector("#return-submission");
const returnStatus = document.querySelector("#return-status");
const approvedTab = document.querySelector("#approved-tab");
const returnTab = document.querySelector("#return-tab");
const APPROVED_SUBMISSIONS_CACHE_KEY = "portal-approved-submissions-v1";
let currentSubmissions = [];
let lastSubmissionsSnapshot = null;
let refreshInProgress = false;
let isAdminSessionVerified = false;
let submissionsVersion = 0;
let allSubmissions = [];
const pendingReviewUpdates = new Map();
const pendingReturnUpdates = new Map();

EventApp.bindLogout(dataStatus);

function getApprovedSubmissions(submissions) {
  if (!Array.isArray(submissions)) return [];
  return submissions.filter((submission) =>
    submission &&
    submission.status === "Approved" &&
    Number.isSafeInteger(submission.id) &&
    typeof submission.type === "string" &&
    typeof submission.name === "string" &&
    typeof submission.department === "string" &&
    typeof submission.date === "string" &&
    (submission.attachments === undefined || Array.isArray(submission.attachments))
  );
}

function getCachedApprovedSubmissions() {
  const serialized = sessionStorage.getItem(APPROVED_SUBMISSIONS_CACHE_KEY);
  if (!serialized) return null;
  try {
    const cached = JSON.parse(serialized);
    if (Array.isArray(cached)) return getApprovedSubmissions(cached);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  sessionStorage.removeItem(APPROVED_SUBMISSIONS_CACHE_KEY);
  return null;
}

function cacheApprovedSubmissions(submissions) {
  const serialized = JSON.stringify(getApprovedSubmissions(submissions));
  try {
    sessionStorage.setItem(APPROVED_SUBMISSIONS_CACHE_KEY, serialized);
  } catch (error) {
    dataStatus.textContent = `Could not cache approved submissions: ${error.message}`;
  }
}

function renderSubmissions(submissions, persistCache = true) {
  const snapshot = JSON.stringify(submissions);
  const visibleSubmissions = pageType === "reviewed"
    ? getApprovedSubmissions(submissions)
    : submissions;
  allSubmissions = submissions;
  currentSubmissions = visibleSubmissions;
  if (persistCache) {
    EventApp.cacheSubmissions(submissions);
    if (pageType === "reviewed") cacheApprovedSubmissions(visibleSubmissions);
  }
  if (snapshot === lastSubmissionsSnapshot) return;
  lastSubmissionsSnapshot = snapshot;

  if (pageType === "review") {
    const pending = submissions.filter((submission) => submission.status === "Pending");
    document.querySelector("#pending-count").textContent = `${pending.length} pending`;
    renderList(reviewList, pending, true, "No pending programs or events from any department.");
  } else {
    updateReturnOptions(visibleSubmissions);
    renderList(
      approvedList,
      visibleSubmissions,
      false,
      "No approved programs or events yet."
    );
  }
}

function showReviewErrorToast(message) {
  const toast = document.querySelector("#review-toast");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(showReviewErrorToast.timeout);
  showReviewErrorToast.timeout = window.setTimeout(() => {
    if (toast.textContent !== message) return;
    toast.hidden = true;
    toast.textContent = "";
  }, 5000);
}

function activateReviewedTab(tab) {
  const isReturnTab = tab === returnTab;
  if (!tab || (isReturnTab && tab.disabled)) return;

  if (isReturnTab) {
    const cachedResponse = EventApp.cachedRequest("/api/submissions");
    const cachedSubmissions = cachedResponse?.submissions.map((submission) => {
      const pendingUpdate = pendingReturnUpdates.get(submission.id);
      return pendingUpdate ? { ...submission, ...pendingUpdate } : submission;
    });
    const approved = cachedSubmissions
      ? getApprovedSubmissions(cachedSubmissions)
      : getCachedApprovedSubmissions();
    if (approved) {
      currentSubmissions = approved;
      updateReturnOptions(approved);
      if (returnTab.disabled) return;
    }
  }

  approvedTab.classList.toggle("is-active", !isReturnTab);
  approvedTab.setAttribute("aria-selected", String(!isReturnTab));
  approvedTab.tabIndex = isReturnTab ? -1 : 0;
  returnTab.classList.toggle("is-active", isReturnTab);
  returnTab.setAttribute("aria-selected", String(isReturnTab));
  returnTab.tabIndex = isReturnTab ? 0 : -1;
  document.querySelector("#approved-section").hidden = isReturnTab;
  returnPanel.hidden = !isReturnTab;
}

if (approvedTab && returnTab) {
  [approvedTab, returnTab].forEach((tab) => {
    tab.addEventListener("click", () => activateReviewedTab(tab));
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const nextTab = tab === approvedTab ? returnTab : approvedTab;
      if (nextTab.disabled) return;
      nextTab.focus();
      activateReviewedTab(nextTab);
    });
  });
}

function createSubmissionCard(submission, allowReview) {
  const item = document.createElement("li");
  item.className = "entry";

  const kind = document.createElement("span");
  kind.className = "entry-kind";
  kind.textContent = submission.type;

  const details = document.createElement("div");
  const name = document.createElement("div");
  name.className = "entry-name";
  name.textContent = submission.name;
  const department = document.createElement("div");
  department.className = "entry-department";
  department.textContent = `Department: ${submission.department}`;
  const date = document.createElement("div");
  date.className = "entry-department";
  date.textContent = `Date: ${EventApp.formatDate(submission.date)}`;
  const statusBadge = document.createElement("span");
  statusBadge.className = "status-badge";
  if (submission.status === "Approved") statusBadge.classList.add("approved");
  if (submission.status === "Declined") statusBadge.classList.add("declined");
  statusBadge.textContent = submission.status;
  details.append(name, department, date, statusBadge);
  item.append(kind, details);
  const attachments = EventApp.createAttachmentLinks(submission.attachments);
  if (attachments) item.append(attachments);

  if (allowReview) {
    item.append(createReviewControls(submission));
  } else if (submission.comment) {
    const comment = document.createElement("div");
    comment.className = "review-comment";
    comment.textContent = `Admin comment: ${submission.comment}`;
    item.append(comment);
  }
  return item;
}

function createReviewControls(submission) {
  const review = document.createElement("div");
  review.className = "entry-review";
  const actions = document.createElement("div");
  actions.className = "review-actions";
  const message = document.createElement("p");
  message.className = "review-message";
  message.setAttribute("role", "status");

  let decision = "";
  const approveButton = document.createElement("button");
  approveButton.type = "button";
  approveButton.className = "approve-button";
  approveButton.textContent = "Approve";
  const declineButton = document.createElement("button");
  declineButton.type = "button";
  declineButton.className = "decline-button";
  declineButton.textContent = "Decline";

  function chooseDecision(value) {
    decision = value;
    approveButton.classList.toggle("is-selected", value === "Approved");
    approveButton.setAttribute("aria-pressed", String(value === "Approved"));
    declineButton.classList.toggle("is-selected", value === "Declined");
    declineButton.setAttribute("aria-pressed", String(value === "Declined"));
  }

  approveButton.setAttribute("aria-pressed", "false");
  declineButton.setAttribute("aria-pressed", "false");
  approveButton.addEventListener("click", () => chooseDecision("Approved"));
  declineButton.addEventListener("click", () => chooseDecision("Declined"));

  const commentField = document.createElement("div");
  const commentLabel = document.createElement("label");
  commentLabel.textContent = "Comment";
  const commentInput = document.createElement("textarea");
  commentInput.maxLength = 2000;
  commentInput.placeholder = "Enter approval or decline comments";
  commentInput.defaultValue = submission.comment || "";
  commentInput.value = commentInput.defaultValue;
  commentField.append(commentLabel, commentInput);

  const saveButton = document.createElement("button");
  saveButton.type = "button";
  saveButton.className = "save-comment";
  saveButton.textContent = "Save";
  saveButton.addEventListener("click", async () => {
    if (!decision) {
      message.textContent = "Choose Approve or Decline before saving.";
      return;
    }

    message.textContent = "";
    const previousSubmissions = EventApp.cachedRequest("/api/submissions")?.submissions ||
      currentSubmissions;
    const savedComment = commentInput.value.trim();
    const optimisticSubmissions = previousSubmissions.map((item) =>
      item.id === submission.id
        ? { ...item, status: decision, comment: savedComment }
        : item
    );
    submissionsVersion += 1;
    pendingReviewUpdates.set(submission.id, { status: decision, comment: savedComment });
    EventApp.cacheSubmissions(optimisticSubmissions);
    cacheApprovedSubmissions(optimisticSubmissions);
    renderSubmissions(optimisticSubmissions);

    try {
      const result = await EventApp.request(`/api/submissions/${submission.id}/review`, {
        method: "POST",
        body: JSON.stringify({ status: decision, comment: commentInput.value })
      });
      if (result.submission) {
        const latestSubmissions = EventApp.cachedRequest("/api/submissions")?.submissions ||
          optimisticSubmissions;
        const reconciledSubmissions = latestSubmissions.map((item) =>
          item.id === submission.id
            ? {
                ...item,
                status: result.submission.status,
                comment: result.submission.comment
              }
            : item
        );
        renderSubmissions(reconciledSubmissions);
      }
      const decisionMessage = decision === "Declined"
        ? `${submission.name} was declined and returned to ${submission.department} for correction.`
        : `${submission.name} was approved.`;
      dataStatus.textContent = result.notification_warning
        ? `${decisionMessage} ${result.notification_warning}`
        : decisionMessage;
    } catch (error) {
      pendingReviewUpdates.delete(submission.id);
      renderSubmissions(previousSubmissions, error.status !== 401);
      showReviewErrorToast(error.message);
    }
  });

  actions.append(approveButton, declineButton);
  review.append(actions, commentField, saveButton, message);
  return review;
}

function updateReturnOptions(submissions) {
  if (!returnPanel) return;
  const approved = getApprovedSubmissions(submissions);
  const selectedId = returnProgramSelect.value;
  returnProgramSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select an Approved program of works";
  placeholder.disabled = true;
  placeholder.selected = true;
  returnProgramSelect.append(placeholder);
  approved.forEach((submission) => {
    const option = document.createElement("option");
    option.value = String(submission.id);
    option.textContent =
      `${submission.type} — ${submission.name} (${submission.department}, ${EventApp.formatDate(submission.date)})`;
    returnProgramSelect.append(option);
  });
  if (approved.some((submission) => String(submission.id) === selectedId)) {
    returnProgramSelect.value = selectedId;
  }
  document.querySelector("#approved-count").textContent = String(approved.length);
  document.querySelector("#return-count").textContent = String(approved.length);
  returnTab.disabled = approved.length === 0;
  returnTab.setAttribute("aria-disabled", String(approved.length === 0));
  returnProgramSelect.disabled = approved.length === 0;
  returnForm.querySelector('button[type="submit"]').disabled = approved.length === 0;
  if (approved.length === 0 && returnTab.getAttribute("aria-selected") === "true") {
    activateReviewedTab(approvedTab);
  }
}

if (returnForm) {
  returnForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submission = currentSubmissions.find(
      (item) => item.id === Number(returnProgramSelect.value) && item.status === "Approved"
    );
    if (!submission) {
      returnStatus.textContent = "Choose an approved program or event to return.";
      return;
    }

    const comment = new FormData(returnForm).get("comment");
    if (typeof comment !== "string" || !comment.trim()) {
      returnStatus.textContent = "Add a comment explaining what needs correction.";
      return;
    }
    const savedComment = comment.trim();
    const previousSubmission = allSubmissions.find((item) => item.id === submission.id) ||
      submission;
    const optimisticSubmissions = allSubmissions.map((item) =>
      item.id === submission.id
        ? { ...item, status: "Declined", comment: savedComment }
        : item
    );
    submissionsVersion += 1;
    pendingReturnUpdates.set(submission.id, {
      status: "Declined",
      comment: savedComment
    });
    returnStatus.textContent = "";
    returnForm.reset();
    renderSubmissions(optimisticSubmissions);
    const returnMessage =
      `${submission.name} was returned to ${submission.department} for correction.`;
    returnStatus.textContent = returnMessage;
    dataStatus.textContent = returnMessage;

    try {
      const response = await EventApp.request(`/api/submissions/${submission.id}/return`, {
        method: "POST",
        body: JSON.stringify({ comment: savedComment })
      });
      if (response.submission) {
        const reconciledSubmissions = allSubmissions.map((item) =>
          item.id === submission.id
            ? {
                ...item,
                status: response.submission.status,
                comment: response.submission.comment
              }
            : item
        );
        renderSubmissions(reconciledSubmissions);
      }
      if (response.notification_warning) {
        dataStatus.textContent = `${returnMessage} ${response.notification_warning}`;
      }
    } catch (error) {
      pendingReturnUpdates.delete(submission.id);
      const restoredSubmissions = allSubmissions.map((item) =>
        item.id === submission.id ? previousSubmission : item
      );
      renderSubmissions(restoredSubmissions, error.status !== 401);
      activateReviewedTab(returnTab);
      returnProgramSelect.value = String(submission.id);
      returnForm.querySelector('textarea[name="comment"]').value = comment;
      returnStatus.textContent = "";
      dataStatus.textContent = "";
      showReviewErrorToast(error.message);
    }
  });
}

function renderList(list, entries, allowReview, emptyMessage) {
  if (!list) return;
  list.replaceChildren();
  if (entries.length === 0) {
    const empty = document.createElement("li");
    empty.className = "entry-department";
    empty.textContent = emptyMessage;
    list.append(empty);
    return;
  }
  entries.forEach((submission) => {
    list.append(createSubmissionCard(submission, allowReview));
  });
}

async function loadSubmissions() {
  const requestVersion = submissionsVersion;
  const result = await EventApp.request("/api/submissions");
  if (requestVersion !== submissionsVersion) {
    renderSubmissions(allSubmissions);
    return;
  }
  const submissions = result.submissions.map((submission) => {
    const pendingUpdate = pendingReviewUpdates.get(submission.id) ||
      pendingReturnUpdates.get(submission.id);
    if (
      pendingUpdate &&
      submission.status === pendingUpdate.status &&
      submission.comment === pendingUpdate.comment
    ) {
      pendingReviewUpdates.delete(submission.id);
      pendingReturnUpdates.delete(submission.id);
      return submission;
    }
    return pendingUpdate ? { ...submission, ...pendingUpdate } : submission;
  });
  renderSubmissions(submissions);
  if (pageType === "reviewed" && isAdminSessionVerified) {
    cacheApprovedSubmissions(currentSubmissions);
  }
}

async function refreshSubmissions() {
  if (
    refreshInProgress ||
    document.visibilityState === "hidden" ||
    pageType === "review" &&
    (
      reviewList.querySelector(".approve-button.is-selected, .decline-button.is-selected") ||
      Array.from(reviewList.querySelectorAll(".entry-review textarea")).some(
        (commentInput) =>
          commentInput === document.activeElement ||
          commentInput.value !== commentInput.defaultValue
      )
    )
  ) return;

  refreshInProgress = true;
  try {
    await loadSubmissions();
    if (dataStatus.textContent.startsWith("Could not load submissions:")) {
      dataStatus.textContent = "";
    }
  } catch (error) {
    dataStatus.textContent = `Could not load submissions: ${error.message}`;
  } finally {
    refreshInProgress = false;
  }
}

const cachedUser = EventApp.cachedSessionUser();
const cachedSubmissionsResponse = cachedUser?.role === "admin"
  ? EventApp.cachedRequest("/api/submissions")
  : null;
if (cachedSubmissionsResponse) {
  const cachedSubmissions = cachedSubmissionsResponse.submissions;
  allSubmissions = cachedSubmissions;
  lastSubmissionsSnapshot = JSON.stringify(cachedSubmissions);
  currentSubmissions = pageType === "reviewed"
    ? getApprovedSubmissions(cachedSubmissions)
    : cachedSubmissions;
  if (pageType === "review") {
    const pending = cachedSubmissions.filter((submission) => submission.status === "Pending");
    document.querySelector("#pending-count").textContent = `${pending.length} pending`;
    renderList(
      reviewList,
      pending,
      true,
      "No pending programs or events from any department."
    );
  } else {
    updateReturnOptions(currentSubmissions);
    renderList(
      approvedList,
      currentSubmissions,
      false,
      "No approved programs or events yet."
    );
  }
} else if (pageType === "reviewed" && cachedUser?.role === "admin") {
  const cachedApproved = getCachedApprovedSubmissions();
  if (cachedApproved) {
    allSubmissions = cachedApproved;
    currentSubmissions = cachedApproved;
    updateReturnOptions(cachedApproved);
    renderList(
      approvedList,
      cachedApproved,
      false,
      "No approved programs or events yet."
    );
  }
}
const startedInitialRefresh = cachedUser?.role !== "department";
if (startedInitialRefresh) refreshSubmissions();

EventApp.requireRole("admin")
  .then((user) => {
    if (!user) return;
    isAdminSessionVerified = true;
    if (pageType === "reviewed" && lastSubmissionsSnapshot !== null) {
      cacheApprovedSubmissions(currentSubmissions);
    }
    if (!startedInitialRefresh || lastSubmissionsSnapshot === null) {
      refreshSubmissions();
    }
    if (pageType === "review" || pageType === "reviewed") {
      window.setInterval(refreshSubmissions, 15000);
    }
  })
  .catch((error) => {
    dataStatus.textContent = `Could not load submissions: ${error.message}`;
  });

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshSubmissions();
});
