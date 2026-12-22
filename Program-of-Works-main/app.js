const pageType = document.body.dataset.page;
const dataStatus = document.querySelector("#data-status");
const reviewList = document.querySelector("#review-list");
const approvedList = document.querySelector("#approved-list");
const returnPanel = document.querySelector("#return-panel");
const returnForm = document.querySelector("#return-form");
const returnProgramSelect = document.querySelector("#return-submission");
const approvedTab = document.querySelector("#approved-tab");
const returnTab = document.querySelector("#return-tab");
const APPROVED_SUBMISSIONS_CACHE_KEY = "portal-approved-submissions-v1";
const PENDING_SUBMISSIONS_CACHE_KEY = "portal-review-pending-submissions-v2";
let currentSubmissions = [];
let lastSubmissionsSnapshot = null;
let refreshInProgress = false;
let isAdminSessionVerified = false;
let hasFullSubmissionsCache = false;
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

function getCachedPendingSubmissions() {
  const serialized = sessionStorage.getItem(PENDING_SUBMISSIONS_CACHE_KEY);
  if (!serialized) return null;
  try {
    const cached = JSON.parse(serialized);
    if (
      cached &&
      Array.isArray(cached.submissions) &&
      cached.submissions.every(
        (submission) =>
          submission?.status === "Pending" && submission.can_review === true
      ) &&
      cached.count === cached.submissions.length
    ) return cached;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  sessionStorage.removeItem(PENDING_SUBMISSIONS_CACHE_KEY);
  return null;
}

function cachePendingSubmissions(submissions) {
  const pending = submissions.filter(
    (submission) => submission.status === "Pending" && submission.can_review
  );
  try {
    sessionStorage.setItem(
      PENDING_SUBMISSIONS_CACHE_KEY,
      JSON.stringify({ submissions: pending, count: pending.length })
    );
  } catch (error) {
    console.warn(`Could not cache pending submissions: ${error.message}`);
  }
}

function renderPendingSubmissions(pending) {
  document.querySelector("#pending-count").textContent = `${pending.length} pending`;
  renderList(reviewList, pending, true, "No submissions are awaiting your review.");
  focusSubmissionFromHash();
}

function configureReviewDashboard(user) {
  document.querySelectorAll("[data-add-program-link]").forEach((link) => link.remove());
  const approvalStage = EventApp.approvalStageForUser(user);
  if (!approvalStage) return;
  const stageName = approvalStage === "omm"
    ? "OMM"
    : approvalStage[0].toUpperCase() + approvalStage.slice(1);
  document.querySelector("#review-eyebrow").textContent = `${stageName} workspace`;
  document.querySelector("#review-title").textContent = `${stageName} Review Queue`;
  document.querySelector("#review-intro").textContent =
    `Review submissions currently assigned to the ${stageName} stage.`;
  document.querySelector("#review-guidance").textContent =
    "Approve submissions to send them to the next stage, or decline them with correction remarks.";
  document.querySelector("#reviewed-link").href = "department.html";
}

function canAccessReviewDashboard(user) {
  return user?.role === "admin" || Boolean(EventApp.approvalStageForUser(user));
}

function focusSubmissionFromHash() {
  if (pageType !== "review") return;
  const match = window.location.hash.match(/^#submission-(\d+)$/);
  if (!match) return;
  const submissionId = Number(match[1]);
  const item = document.getElementById(`submission-${submissionId}`);
  if (!item) return;
  item.scrollIntoView({ behavior: "smooth", block: "center" });
  history.replaceState(null, "", `${location.pathname}${location.search}`);
}

function renderSubmissions(submissions, persistCache = true) {
  const snapshot = JSON.stringify(submissions);
  const visibleSubmissions = pageType === "reviewed"
    ? getApprovedSubmissions(submissions)
    : submissions;
  allSubmissions = submissions;
  currentSubmissions = visibleSubmissions;
  if (persistCache) {
    if (hasFullSubmissionsCache) EventApp.cacheSubmissions(submissions);
    if (pageType === "review") cachePendingSubmissions(submissions);
    if (pageType === "reviewed") cacheApprovedSubmissions(visibleSubmissions);
  }
  if (snapshot === lastSubmissionsSnapshot) return;
  lastSubmissionsSnapshot = snapshot;

  if (pageType === "review") {
    const pending = submissions.filter(
      (submission) => submission.status === "Pending" && submission.can_review
    );
    renderPendingSubmissions(pending);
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
  item.id = `submission-${submission.id}`;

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
  const stage = document.createElement("div");
  stage.className = "entry-department";
  const stageName = submission.current_stage === "completed"
    ? "Completed"
    : submission.current_stage
      ? submission.current_stage[0].toUpperCase() + submission.current_stage.slice(1)
      : "Procurement";
  stage.textContent = `Approval stage: ${stageName}`;
  const statusBadge = document.createElement("span");
  statusBadge.className = "status-badge";
  if (submission.status === "Approved") statusBadge.classList.add("approved");
  if (submission.status === "Declined") statusBadge.classList.add("declined");
  statusBadge.textContent = submission.status;
  details.append(name, department, date, stage, statusBadge);
  item.append(kind, details);
  const attachments = EventApp.createAttachmentLinks(submission.attachments);
  if (attachments) item.append(attachments);

  if (submission.approval_history?.length) {
    const history = document.createElement("div");
    history.className = "review-comment";
    history.textContent = `Approval history: ${submission.approval_history.map((entry) => {
      const department = entry.department[0].toUpperCase() + entry.department.slice(1);
      const remarks = entry.remarks ? ` — ${entry.remarks}` : "";
      return `${department} ${entry.action}${remarks}`;
    }).join("; ")}`;
    item.append(history);
  }
  if (allowReview && submission.can_review) {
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

    saveButton.disabled = true;
    message.textContent = "";
    const previousSubmissions = EventApp.cachedRequest("/api/submissions")?.submissions ||
      currentSubmissions;
    const previousSubmission = previousSubmissions.find((item) => item.id === submission.id) ||
      submission;
    const savedComment = commentInput.value.trim();
    const nextStages = {
      procurement: "budget",
      budget: "omm",
      omm: "admin",
      admin: "completed"
    };
    const optimisticStatus = decision === "Declined"
      ? "Declined"
      : nextStages[submission.current_stage] === "completed" ? "Approved" : "Pending";
    const optimisticStage = decision === "Approved"
      ? nextStages[submission.current_stage]
      : submission.current_stage;
    const optimisticUpdatedAt = Math.floor(Date.now() / 1000);
    pendingReviewUpdates.set(submission.id, {
      status: optimisticStatus,
      comment: savedComment,
      current_stage: optimisticStage
    });
    const optimisticSubmissions = EventApp.mutateSubmissionsCache((items) => items.map((item) =>
      item.id === submission.id
        ? {
            ...item,
            status: optimisticStatus,
            comment: savedComment,
            last_remarks: savedComment,
            current_stage: optimisticStage,
            can_review: false,
            updated_at: optimisticUpdatedAt
          }
        : item
    ));
    renderSubmissions(optimisticSubmissions);

    try {
      const result = await EventApp.request(`/api/submissions/${submission.id}/review`, {
        method: "POST",
        body: JSON.stringify({ status: decision, comment: commentInput.value })
      });
      if (result.submission) {
        const reconciledSubmissions = EventApp.mutateSubmissionsCache((items) => items.map((item) =>
          item.id === submission.id
            ? {
                ...item,
                status: result.submission.status,
                comment: result.submission.comment,
                last_remarks: result.submission.last_remarks,
                current_stage: result.submission.current_stage,
                approval_history: result.submission.approval_history,
                can_review: result.submission.can_review,
                updated_at: result.submission.updated_at
              }
            : item
        ));
        renderSubmissions(reconciledSubmissions);
      }
      const decisionMessage = decision === "Declined"
        ? `${submission.name} was declined and returned to ${submission.department} for correction.`
        : result.submission.status === "Pending"
          ? `${submission.name} was approved by ${submission.current_stage} and forwarded to ${result.submission.current_stage}.`
          : `${submission.name} was approved.`;
      dataStatus.textContent = result.notification_warning
        ? `${decisionMessage} ${result.notification_warning}`
        : decisionMessage;
      if (!hasFullSubmissionsCache) refreshSubmissions();
    } catch (error) {
      pendingReviewUpdates.delete(submission.id);
      const restoredSubmissions = error.status === 401
        ? previousSubmissions
        : EventApp.mutateSubmissionsCache((items) => items.map((item) =>
            item.id === submission.id ? previousSubmission : item
          ));
      renderSubmissions(restoredSubmissions, error.status !== 401);
      saveButton.disabled = false;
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
  const optionsSignature = JSON.stringify(approved.map((submission) => ({
    id: submission.id,
    type: submission.type,
    name: submission.name,
    department: submission.department,
    date: submission.date
  })));
  if (returnProgramSelect.dataset.optionsSignature !== optionsSignature) {
    const selectedId = returnProgramSelect.value;
    const existingOptions = Array.from(returnProgramSelect.options);
    const placeholder = existingOptions.find((option) => option.value === "") ||
      document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select an Approved program of works";
    placeholder.disabled = true;
    const optionsById = new Map(
      existingOptions
        .filter((option) => option.value)
        .map((option) => [option.value, option])
    );
    const desiredOptions = [placeholder];
    approved.forEach((submission) => {
      const id = String(submission.id);
      let option = optionsById.get(id);
      if (!option) {
        option = document.createElement("option");
        option.value = id;
      }
      const text =
        `${submission.type} — ${submission.name} (${submission.department}, ${EventApp.formatDate(submission.date)})`;
      if (option.textContent !== text) option.textContent = text;
      desiredOptions.push(option);
    });
    desiredOptions.forEach((option, index) => {
      const currentOption = returnProgramSelect.options[index];
      if (currentOption !== option) {
        returnProgramSelect.insertBefore(option, currentOption || null);
      }
    });
    while (returnProgramSelect.options.length > desiredOptions.length) {
      returnProgramSelect.remove(returnProgramSelect.options.length - 1);
    }
    if (approved.some((submission) => String(submission.id) === selectedId)) {
      returnProgramSelect.value = selectedId;
    } else {
      returnProgramSelect.value = "";
    }
    returnProgramSelect.dataset.optionsSignature = optionsSignature;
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
    const submitButton = returnForm.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    dataStatus.textContent = "";
    const submission = currentSubmissions.find(
      (item) => item.id === Number(returnProgramSelect.value) && item.status === "Approved"
    );
    if (!submission) {
      dataStatus.textContent = "Choose an approved program or event to return.";
      return;
    }

    const comment = new FormData(returnForm).get("comment");
    if (typeof comment !== "string" || !comment.trim()) {
      dataStatus.textContent = "Add a comment explaining what needs correction.";
      return;
    }
    submitButton.disabled = true;
    const savedComment = comment.trim();
    const previousSubmissions = allSubmissions.slice();
    const previousSubmission = allSubmissions.find((item) => item.id === submission.id) ||
      submission;
    const optimisticUpdatedAt = Math.floor(Date.now() / 1000);
    pendingReturnUpdates.set(submission.id, {
      status: "Declined",
      comment: savedComment
    });
    returnForm.reset();
    const optimisticSubmissions = EventApp.mutateSubmissionsCache((items) => items.map((item) =>
      item.id === submission.id
        ? { ...item, status: "Declined", comment: savedComment, updated_at: optimisticUpdatedAt }
        : item
    ));
    renderSubmissions(optimisticSubmissions);

    try {
      const response = await EventApp.request(`/api/submissions/${submission.id}/return`, {
        method: "POST",
        body: JSON.stringify({ comment: savedComment })
      });
      if (
        !response.submission ||
        response.submission.id !== submission.id ||
        response.submission.status !== "Declined"
      ) {
        throw new Error("The server returned an invalid return response.");
      }
      const reconciledSubmissions = EventApp.mutateSubmissionsCache((items) => items.map((item) =>
        item.id === submission.id
          ? {
              ...item,
              status: response.submission.status,
              comment: response.submission.comment,
              updated_at: response.submission.updated_at
            }
          : item
      ));
      renderSubmissions(reconciledSubmissions);
      if (response.notification_warning) {
        dataStatus.textContent = response.notification_warning;
      }
      if (!hasFullSubmissionsCache) refreshSubmissions();
    } catch (error) {
      pendingReturnUpdates.delete(submission.id);
      const restoredSubmissions = error.status === 401
        ? previousSubmissions
        : EventApp.mutateSubmissionsCache((items) =>
            items.map((item) => item.id === submission.id ? previousSubmission : item)
          );
      renderSubmissions(restoredSubmissions, error.status !== 401);
      activateReviewedTab(returnTab);
      returnProgramSelect.value = String(submission.id);
      returnForm.querySelector('textarea[name="comment"]').value = comment;
      submitButton.disabled = false;
      dataStatus.textContent = "";
      showReviewErrorToast(error.message);
    }
  });
}

function renderList(list, entries, allowReview, emptyMessage) {
  if (!list) return;
  if (entries.length === 0) {
    const currentEmpty = list.firstElementChild;
    if (
      list.childElementCount === 1 &&
      currentEmpty?.dataset.emptyMessage === emptyMessage
    ) return;
    const empty = document.createElement("li");
    empty.className = "entry-department";
    empty.textContent = emptyMessage;
    empty.dataset.emptyMessage = emptyMessage;
    list.replaceChildren(empty);
    return;
  }

  const existingById = new Map(
    Array.from(list.children)
      .filter((item) => item.dataset.submissionId)
      .map((item) => [item.dataset.submissionId, item])
  );
  const desiredItems = entries.map((submission) => {
    const id = String(submission.id);
    const signature = JSON.stringify(submission);
    let item = existingById.get(id);
    if (!item || item.dataset.renderSignature !== signature) {
      item = createSubmissionCard(submission, allowReview);
      item.dataset.submissionId = id;
      item.dataset.renderSignature = signature;
    }
    return item;
  });

  desiredItems.forEach((item, index) => {
    const currentItem = list.children[index];
    if (currentItem !== item) list.insertBefore(item, currentItem || null);
  });
  while (list.children.length > desiredItems.length) list.lastElementChild.remove();
}

async function loadSubmissions() {
  const result = await EventApp.request("/api/submissions");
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
  hasFullSubmissionsCache = true;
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
    if (lastSubmissionsSnapshot === null) {
      dataStatus.textContent = `Could not load submissions: ${error.message}`;
    }
  } finally {
    refreshInProgress = false;
  }
}

const cachedUser = EventApp.cachedSessionUser();
if (pageType === "review" && canAccessReviewDashboard(cachedUser)) {
  document.body.classList.add("role-verified");
  configureReviewDashboard(cachedUser);
}
const canUseSubmissionsCache =
  pageType === "review" && canAccessReviewDashboard(cachedUser) ||
  pageType === "reviewed" && cachedUser?.role === "admin";
const cachedSubmissionsResponse = canUseSubmissionsCache
  ? EventApp.cachedRequest("/api/submissions")
  : null;
if (cachedSubmissionsResponse) {
  const cachedSubmissions = cachedSubmissionsResponse.submissions;
  hasFullSubmissionsCache = true;
  allSubmissions = cachedSubmissions;
  renderSubmissions(cachedSubmissions);
} else if (pageType === "review" && canAccessReviewDashboard(cachedUser)) {
  const cachedPending = getCachedPendingSubmissions();
  if (cachedPending) {
    currentSubmissions = cachedPending.submissions;
    allSubmissions = cachedPending.submissions;
    lastSubmissionsSnapshot = JSON.stringify(cachedPending.submissions);
    renderPendingSubmissions(cachedPending.submissions);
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

EventApp.requireRole(pageType === "reviewed" ? "admin" : "reviewer")
  .then((user) => {
    if (!user) return;
    isAdminSessionVerified = user.role === "admin";
    document.body.classList.add("role-verified");
    EventApp.setWorkspaceUser(user);
    configureReviewDashboard(user);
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
