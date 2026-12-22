const pendingList = document.querySelector("#pending-list");
const approvedList = document.querySelector("#approved-list");
const declinedList = document.querySelector("#declined-list");
const departmentStatus = document.querySelector("#department-status");
const DEPARTMENT_STATUS_CACHE_KEY = "portal-department-status-v1";
let editFieldId = 0;
let departmentRequestInProgress = false;
let lastDepartmentSnapshot = null;
let departmentMutationVersion = 0;
let optimisticCorrections = new Map();
let departmentSubmissions = [];
let currentDepartmentUser = EventApp.cachedSessionUser();
let currentDepartmentStage = EventApp.approvalStageForUser(currentDepartmentUser);

EventApp.bindLogout(departmentStatus);

function configureDepartmentDashboard(user) {
  const stage = EventApp.approvalStageForUser(user);
  currentDepartmentStage = stage;
  if (!stage) return;

  document.querySelectorAll("[data-add-program-link]").forEach((link) => {
    link.hidden = true;
  });
  const stageName = stage === "omm"
    ? "OMM"
    : stage[0].toUpperCase() + stage.slice(1);

  document.body.classList.add("stage-review-dashboard");
  const reviewLink = document.querySelector("#stage-review-link");
  reviewLink.hidden = false;
  reviewLink.href = "review.html";
  document.querySelector("#department-eyebrow").textContent =
    `${stageName} workspace`;
  document.querySelector("#department-title").textContent =
    `${stageName} Department`;
  document.querySelector("#department-intro").textContent =
    `Review submissions currently assigned to the ${stageName} approval stage.`;
  document.querySelector("#department-status-label").textContent =
    "Awaiting review";
  document.querySelector("#department-status-badge").textContent =
    "0 pending";
  document.querySelector("#department-section-title").textContent =
    "Pending submissions";
  document.querySelector("#department-section-subtitle").textContent =
    "Review submissions assigned to this department.";
  document.querySelector(".department-status-tabs")?.setAttribute("hidden", "");
  document.querySelectorAll(".department-status-grid > .status-section").forEach((section) => {
    const pendingSection = section.querySelector("#pending-list");
    section.hidden = !pendingSection;
  });
}

function getDepartmentStatusLists(submissions) {
  const lists = { approved: [], pending: [], declined: [] };
  submissions.forEach((submission) => {
    if (submission.status === "Approved") lists.approved.push(submission);
    if (submission.status === "Pending") lists.pending.push(submission);
    if (submission.status === "Declined") lists.declined.push(submission);
  });
  return lists;
}

function cacheDepartmentStatusViews(submissions) {
  const lists = getDepartmentStatusLists(submissions);
  const counts = {
    approved: lists.approved.length,
    pending: lists.pending.length,
    declined: lists.declined.length
  };
  try {
    sessionStorage.setItem(
      DEPARTMENT_STATUS_CACHE_KEY,
      JSON.stringify({ submissions, lists, counts })
    );
  } catch (error) {
    console.warn(`Could not cache department status tabs: ${error.message}`);
  }
}

function cachedDepartmentSubmissions() {
  const serialized = sessionStorage.getItem(DEPARTMENT_STATUS_CACHE_KEY);
  if (!serialized) return null;
  try {
    const cached = JSON.parse(serialized);
    const statuses = ["approved", "pending", "declined"];
    if (
      cached &&
      Array.isArray(cached.submissions) &&
      cached.lists &&
      cached.counts &&
      statuses.every((status) =>
        Array.isArray(cached.lists[status]) &&
        cached.counts[status] === cached.lists[status].length
      )
    ) return cached.submissions;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  sessionStorage.removeItem(DEPARTMENT_STATUS_CACHE_KEY);
  return null;
}

document.querySelectorAll(".department-status-tabs .status-heading-button").forEach((button) => {
  button.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabs = Array.from(document.querySelectorAll(".department-status-tabs .status-heading-button"));
    const currentIndex = tabs.indexOf(button);
    let nextIndex = currentIndex;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;
    tabs[nextIndex].focus();
    tabs[nextIndex].click();
  });

  button.addEventListener("click", () => {
    document.querySelectorAll(".department-status-tabs .status-heading-button").forEach((otherButton) => {
      otherButton.setAttribute("aria-selected", "false");
      otherButton.classList.remove("is-active");
    });
    document.querySelectorAll(".department-status-grid > .status-section").forEach((section) => {
      section.classList.remove("is-selected");
    });

    button.setAttribute("aria-selected", "true");
    button.classList.add("is-active");
    document.querySelectorAll(".department-status-tabs .status-heading-button").forEach((tab) => {
      tab.tabIndex = tab === button ? 0 : -1;
    });
    const list = document.getElementById(button.dataset.statusSection);
    const section = list ? list.closest(".status-section") : null;
    document.querySelectorAll(".department-status-grid > .status-section").forEach((otherSection) => {
      otherSection.hidden = otherSection !== section;
      otherSection.classList.remove("is-selected");
    });
    if (section) section.classList.add("is-selected");
  });
});

function createField(labelText, control) {
  const wrapper = document.createElement("div");
  const label = document.createElement("label");
  const id = `edit-field-${editFieldId++}`;
  label.htmlFor = id;
  label.textContent = labelText;
  control.id = id;
  wrapper.append(label, control);
  return wrapper;
}

function formatFileSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function createEditForm(submission) {
  const form = document.createElement("form");
  form.className = "entry-edit-form";

  const typeSelect = document.createElement("select");
  typeSelect.name = "type";
  typeSelect.required = true;
  const types = ["Program", "Meeting", "Benchmarking"];
  const hasLegacyType = !types.includes(submission.type);
  if (hasLegacyType) {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select a type";
    placeholder.disabled = true;
    placeholder.selected = true;
    typeSelect.append(placeholder);
  }
  types.forEach((type) => {
    const option = document.createElement("option");
    option.value = type;
    option.textContent = type;
    option.selected = !hasLegacyType && submission.type === type;
    typeSelect.append(option);
  });

  const nameInput = document.createElement("input");
  nameInput.name = "name";
  nameInput.type = "text";
  nameInput.maxLength = 200;
  nameInput.value = submission.name;
  nameInput.required = true;

  const dateInput = document.createElement("input");
  dateInput.name = "date";
  dateInput.type = "date";
  dateInput.value = submission.date;
  dateInput.required = true;

  const attachmentInput = document.createElement("input");
  attachmentInput.name = "attachments";
  attachmentInput.type = "file";
  attachmentInput.multiple = true;
  attachmentInput.accept =
    ".pdf,.doc,.docx,.jpg,.jpeg,.png,application/pdf,application/msword," +
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png";
  const attachmentField = createField("Add attachments (optional)", attachmentInput);
  const attachmentHint = document.createElement("p");
  attachmentHint.className = "correction-attachment-hint";
  attachmentHint.textContent =
    "Remove existing attachments instantly, or add replacement files in batches.";
  const attachmentList = document.createElement("ul");
  attachmentList.className = "correction-attachment-list";
  attachmentList.setAttribute("aria-label", "New attachments");
  attachmentList.setAttribute("aria-live", "polite");
  const noAttachmentsMessage = document.createElement("p");
  noAttachmentsMessage.className = "correction-attachment-empty";
  noAttachmentsMessage.textContent = "No new files added.";
  attachmentField.append(attachmentHint, noAttachmentsMessage, attachmentList);
  let selectedFiles = [];
  let isSaving = false;

  const existingAttachmentField = document.createElement("div");
  existingAttachmentField.className = "existing-attachment-field";
  const existingLabel = document.createElement("strong");
  existingLabel.textContent = "Existing attachments";
  const existingList = document.createElement("ul");
  existingList.className = "correction-existing-attachment-list";
  existingList.setAttribute("aria-live", "polite");
  existingAttachmentField.append(existingLabel, existingList);

  function renderSubmissionAttachments() {
    const submissionCard = document.getElementById(`submission-${submission.id}`);
    if (!submissionCard) return;
    const currentAttachments = Array.from(submissionCard.children).find((child) =>
      child.classList.contains("entry-attachments")
    );
    const updatedAttachments = EventApp.createAttachmentLinks(submission.attachments);
    if (currentAttachments) {
      if (updatedAttachments) currentAttachments.replaceWith(updatedAttachments);
      else currentAttachments.remove();
      return;
    }
    if (updatedAttachments) {
      const insertionPoint = Array.from(submissionCard.children).find((child) =>
        child.classList.contains("review-comment") ||
        child.classList.contains("secondary-button") ||
        child.classList.contains("entry-edit-form")
      );
      submissionCard.insertBefore(updatedAttachments, insertionPoint || null);
    }
  }

  function removeSubmissionAttachmentCard(attachmentId) {
    const submissionCard = document.getElementById(`submission-${submission.id}`);
    const attachmentContainer = Array.from(submissionCard?.children || []).find((child) =>
      child.classList.contains("entry-attachments")
    );
    const attachmentCard = attachmentContainer?.querySelector(
      `.attachment-card[data-attachment-id="${attachmentId}"]`
    );
    if (!attachmentContainer || !attachmentCard) return;
    attachmentCard.remove();
    if (submission.attachments.length === 0) {
      attachmentContainer.remove();
      return;
    }
    const count = attachmentContainer.querySelector(".attachments-heading span");
    if (count) {
      count.textContent =
        `${submission.attachments.length} ${submission.attachments.length === 1 ? "file" : "files"}`;
    }
  }

  function renderExistingAttachments() {
    existingList.replaceChildren();
    const availableAttachments = submission.attachments || [];
    if (availableAttachments.length === 0) {
      const empty = document.createElement("li");
      empty.className = "correction-attachment-empty";
      empty.textContent = "All existing attachments removed.";
      existingList.append(empty);
      return;
    }
    availableAttachments.forEach((attachment) => {
      const item = document.createElement("li");
      item.className = "correction-attachment-item";
      const name = document.createElement("span");
      name.className = "correction-attachment-name";
      name.textContent = `${attachment.name} (${formatFileSize(Number(attachment.size))})`;
      const removeButton = document.createElement("button");
      removeButton.className = "correction-attachment-remove";
      removeButton.type = "button";
      removeButton.textContent = "Remove";
      removeButton.setAttribute("aria-label", `Remove existing file ${attachment.name}`);
      removeButton.disabled = isSaving;
      removeButton.addEventListener("click", async () => {
        if (isSaving) return;
        const attachmentIndex = (submission.attachments || []).findIndex(
          (item) => Number(item.id) === Number(attachment.id)
        );
        if (attachmentIndex === -1) return;
        const [removedAttachment] = submission.attachments.splice(attachmentIndex, 1);
        isSaving = true;
        departmentMutationVersion += 1;
        EventApp.mutateSubmissionsCache((submissions) => submissions.map((item) =>
          item.id === submission.id
            ? {
                ...item,
                attachments: (item.attachments || []).filter(
                  (existing) => Number(existing.id) !== Number(removedAttachment.id)
                )
              }
            : item
        ));
        cacheDepartmentStatusViews(departmentSubmissions);
        renderExistingAttachments();
        removeSubmissionAttachmentCard(Number(removedAttachment.id));
        departmentStatus.textContent = `Removing ${attachment.name}...`;
        try {
          await EventApp.request(`/api/attachments/${Number(attachment.id)}`, {
            method: "DELETE"
          });
          departmentStatus.textContent = `${attachment.name} was removed.`;
          departmentMutationVersion += 1;
        } catch (error) {
          departmentMutationVersion += 1;
          departmentStatus.textContent = error.message;
          if (
            !submission.attachments.some(
              (item) => Number(item.id) === Number(removedAttachment.id)
            )
          ) {
            submission.attachments.splice(attachmentIndex, 0, removedAttachment);
          }
          EventApp.mutateSubmissionsCache((submissions) => submissions.map((item) =>
            item.id === submission.id
              ? { ...item, attachments: [...submission.attachments] }
              : item
          ));
          cacheDepartmentStatusViews(departmentSubmissions);
          renderSubmissionAttachments();
        } finally {
          isSaving = false;
          renderExistingAttachments();
        }
      });
      item.append(name, removeButton);
      existingList.append(item);
    });
  }
  renderExistingAttachments();

  function renderSelectedFiles() {
    attachmentList.replaceChildren();
    noAttachmentsMessage.hidden = selectedFiles.length > 0;
    selectedFiles.forEach((file, index) => {
      const item = document.createElement("li");
      item.className = "correction-attachment-item";
      const name = document.createElement("span");
      name.className = "correction-attachment-name";
      name.textContent = `${file.name} (${formatFileSize(file.size)})`;
      const removeButton = document.createElement("button");
      removeButton.className = "correction-attachment-remove";
      removeButton.type = "button";
      removeButton.textContent = "Remove";
      removeButton.setAttribute("aria-label", `Remove ${file.name}`);
      removeButton.disabled = isSaving;
      removeButton.addEventListener("click", () => {
        selectedFiles.splice(index, 1);
        renderSelectedFiles();
      });
      item.append(name, removeButton);
      attachmentList.append(item);
    });
    attachmentInput.disabled = isSaving;
  }

  attachmentInput.addEventListener("change", () => {
    selectedFiles.push(...Array.from(attachmentInput.files || []));
    attachmentInput.value = "";
    renderSelectedFiles();
  });

  const saveButton = document.createElement("button");
  saveButton.className = "save-comment";
  saveButton.type = "submit";
  saveButton.textContent = "Resubmit for review";

  form.append(
    createField("Program", typeSelect),
    createField("Name", nameInput),
    createField("Date", dateInput),
    existingAttachmentField,
    attachmentField,
    saveButton
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const editingCard = form.closest(".entry");
    saveButton.disabled = true;
    departmentStatus.textContent = "";
    const values = new FormData(form);
    values.delete("attachments");
    selectedFiles.forEach((file) => {
      values.append("attachments", file, file.name);
    });
    const optimisticSubmission = {
      ...submission,
      type: values.get("type"),
      name: String(values.get("name")).trim(),
      date: values.get("date"),
      status: "Pending",
      comment: "",
      attachments: [...(submission.attachments || [])]
    };
    optimisticCorrections.set(submission.id, optimisticSubmission);
    departmentMutationVersion += 1;
    EventApp.mutateSubmissionsCache((submissions) => submissions.map((item) =>
      item.id === submission.id ? optimisticSubmission : item
    ));
    renderDepartmentSubmissions(
      departmentSubmissions.map((item) =>
        item.id === submission.id ? optimisticSubmission : item
      )
    );
    document.querySelector("#pending-tab").click();
    isSaving = true;
    renderSelectedFiles();
    try {
      const result = await EventApp.request(`/api/submissions/${submission.id}/correction`, {
        method: "POST",
        body: values
      });
      if (!result.submission) {
        throw new Error("The server returned an invalid correction response.");
      }
      selectedFiles = [];
      renderSelectedFiles();
      optimisticCorrections.delete(submission.id);
      departmentMutationVersion += 1;
      EventApp.mutateSubmissionsCache((submissions) => submissions.map((item) =>
        item.id === submission.id ? result.submission : item
      ));
      renderDepartmentSubmissions(
        departmentSubmissions.map((item) =>
          item.id === submission.id ? result.submission : item
        )
      );
      departmentStatus.textContent = result.notification_warning
        ? `Correction saved and sent back to the admin review queue. ${result.notification_warning}`
        : "Correction saved and sent back to the admin review queue.";
    } catch (error) {
      optimisticCorrections.delete(submission.id);
      departmentMutationVersion += 1;
      EventApp.mutateSubmissionsCache((submissions) => submissions.map((item) =>
        item.id === submission.id ? submission : item
      ));
      renderDepartmentSubmissions(
        departmentSubmissions.map((item) =>
          item.id === submission.id ? submission : item
        )
      );
      const restoredCard = Array.from(declinedList.querySelectorAll(".entry")).find(
        (card) => card.dataset.submissionId === String(submission.id)
      );
      if (restoredCard && editingCard) restoredCard.replaceWith(editingCard);
      departmentStatus.textContent = `Could not resubmit for review: ${error.message}`;
      saveButton.disabled = false;
    } finally {
      isSaving = false;
      renderSelectedFiles();
      renderExistingAttachments();
    }
  });
  return form;
}

function createSubmissionCard(submission) {
  const item = document.createElement("li");
  item.className = "entry";
  item.dataset.submissionId = String(submission.id);
  item.id = `submission-${submission.id}`;
  const kind = document.createElement("span");
  kind.className = "entry-kind";
  kind.textContent = submission.type;

  const details = document.createElement("div");
  const name = document.createElement("div");
  name.className = "entry-name";
  name.textContent = submission.name;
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
  const status = document.createElement("span");
  status.className = "status-badge";
  if (submission.status === "Approved") status.classList.add("approved");
  if (submission.status === "Declined") status.classList.add("declined");
  status.textContent = submission.status;
  details.append(name, date, stage, status);
  item.append(kind, details);
  const attachments = EventApp.createAttachmentLinks(submission.attachments);
  if (attachments) item.append(attachments);

  if (submission.comment) {
    const comment = document.createElement("div");
    comment.className = "review-comment";
    comment.textContent = `Review remarks: ${submission.comment}`;
    item.append(comment);
  }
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
  if (currentDepartmentStage && submission.status === "Pending") {
    const reviewLink = document.createElement("a");
    reviewLink.className = "secondary-button";
    reviewLink.href = `review.html#submission-${submission.id}`;
    reviewLink.textContent = "Open in review queue";
    item.append(reviewLink);
  }
  if (submission.status === "Declined") {
    const editButton = document.createElement("button");
    editButton.className = "secondary-button";
    editButton.type = "button";
    editButton.textContent = "Edit and correct";
    editButton.setAttribute("aria-expanded", "false");
    item.append(editButton);
    editButton.addEventListener("click", () => {
      const existingForm = item.querySelector(".entry-edit-form");
      if (existingForm) {
        existingForm.remove();
        editButton.setAttribute("aria-expanded", "false");
        return;
      }
      item.append(createEditForm(submission));
      editButton.setAttribute("aria-expanded", "true");
    });
  }
  return item;
}

function renderDepartmentList(list, submissions, emptyMessage) {
  if (submissions.length === 0) {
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
  const desiredItems = submissions.map((submission) => {
    const id = String(submission.id);
    const signature = JSON.stringify(submission);
    let item = existingById.get(id);
    if (!item || item.dataset.renderSignature !== signature) {
      item = createSubmissionCard(submission);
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

async function loadDepartmentSubmissions() {
  if (
    departmentRequestInProgress ||
    document.visibilityState === "hidden" ||
    document.querySelector(".entry-edit-form")
  ) return;
  departmentRequestInProgress = true;
  const mutationVersion = departmentMutationVersion;
  try {
    const result = await EventApp.request("/api/submissions");
    if (!Array.isArray(result.submissions)) {
      throw new Error("The server returned invalid department submissions.");
    }
    if (mutationVersion !== departmentMutationVersion) {
      EventApp.cacheSubmissions(departmentSubmissions);
      cacheDepartmentStatusViews(departmentSubmissions);
      return;
    }
    renderDepartmentSubmissions(result.submissions);
  } catch (error) {
    if (lastDepartmentSnapshot === null) {
      departmentStatus.textContent =
        `Could not load department submissions: ${error.message}`;
    }
  } finally {
    departmentRequestInProgress = false;
  }
}

function renderDepartmentSubmissions(submissions) {
  departmentStatus.textContent = "";
  const visibleSubmissions = submissions.map((submission) =>
    optimisticCorrections.get(submission.id) || submission
  );
  const stage = currentDepartmentStage ||
    EventApp.approvalStageForUser(currentDepartmentUser);
  const departmentItems = stage
    ? visibleSubmissions.filter((submission) =>
        submission.status === "Pending" && submission.can_review
      )
    : currentDepartmentUser?.department
      ? visibleSubmissions.filter((submission) =>
          submission.department?.trim().toLowerCase() ===
          currentDepartmentUser.department.trim().toLowerCase()
        )
      : visibleSubmissions;
  const snapshot = JSON.stringify(departmentItems);
  if (snapshot === lastDepartmentSnapshot) {
    focusSubmissionFromHash();
    return;
  }
  lastDepartmentSnapshot = snapshot;
  departmentSubmissions = departmentItems;
  EventApp.cacheSubmissions(departmentItems);
  cacheDepartmentStatusViews(departmentItems);
  const { pending, approved, declined } = getDepartmentStatusLists(departmentItems);
  renderDepartmentList(
    pendingList,
    pending,
    stage ? "No submissions are awaiting your review." : "No pending submissions."
  );
  renderDepartmentList(approvedList, approved, "No approved submissions.");
  renderDepartmentList(declinedList, declined, "No declined submissions.");
  document.querySelector("#pending-tab-count").textContent = String(pending.length);
  document.querySelector("#approved-tab-count").textContent = String(approved.length);
  document.querySelector("#declined-tab-count").textContent = String(declined.length);
  if (stage) {
    document.querySelector("#department-status-badge").textContent =
      `${pending.length} pending`;
  }
  focusSubmissionFromHash();
}

function focusSubmissionFromHash() {
  const match = window.location.hash.match(/^#submission-(\d+)$/);
  if (!match) return;
  const submissionId = Number(match[1]);
  const submission = departmentSubmissions.find((item) => item.id === submissionId);
  if (!submission) return;
  const tabId = submission.status === "Approved"
    ? "approved-tab"
    : submission.status === "Declined" ? "declined-tab" : "pending-tab";
  document.getElementById(tabId).click();
  document.getElementById(`submission-${submissionId}`)?.scrollIntoView({
    behavior: "smooth",
    block: "center"
  });
  history.replaceState(null, "", `${location.pathname}${location.search}`);
}

const cachedUser = EventApp.cachedSessionUser();
if (cachedUser?.role === "department") {
  document.body.classList.add("role-verified");
  configureDepartmentDashboard(cachedUser);
  document.querySelector("#department-status-badge").textContent =
    EventApp.approvalStageForUser(cachedUser)
      ? "0 pending"
      : cachedUser.department;
  const cachedSubmissions = EventApp.cachedRequest("/api/submissions");
  if (cachedSubmissions) {
    renderDepartmentSubmissions(cachedSubmissions.submissions);
  } else {
    const cachedStatuses = cachedDepartmentSubmissions();
    if (cachedStatuses) renderDepartmentSubmissions(cachedStatuses);
  }
}

if (cachedUser?.role !== "admin") loadDepartmentSubmissions();

EventApp.requireRole("department")
  .then((user) => {
    if (!user) return;
    currentDepartmentUser = user;
    document.body.classList.add("role-verified");
    EventApp.setWorkspaceUser(user);
    configureDepartmentDashboard(user);
    if (!EventApp.approvalStageForUser(user)) {
      document.querySelector("#department-status-badge").textContent =
        user.department;
    }
    if (lastDepartmentSnapshot === null) loadDepartmentSubmissions();
    window.setInterval(loadDepartmentSubmissions, 15000);
  })
  .catch((error) => {
    departmentStatus.textContent = `Could not load department submissions: ${error.message}`;
  });

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadDepartmentSubmissions();
});
