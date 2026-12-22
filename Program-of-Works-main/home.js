const signInStatus = document.querySelector("#sign-in-status");
const createStatus = document.querySelector("#create-status");
const forgotStatus = document.querySelector("#forgot-status");
const resetStatus = document.querySelector("#reset-status");
const adminEmailStatus = document.querySelector("#admin-email-status");
const adminProgramStatus = document.querySelector("#admin-program-status");
const dataStatus = document.querySelector("#data-status");
const passwordInput = document.querySelector("#password");
const toggleButton = document.querySelector(".toggle-password");
const card = document.querySelector(".card");
const portalShell = document.querySelector("#portal-shell");
const programForm = document.querySelector("#program-form");
const programAttachmentsInput = document.querySelector("#program-attachments");
const selectedAttachmentsList = document.querySelector("#selected-attachments");
const noAttachmentsMessage = document.querySelector("#attachments-empty");
const views = Array.from(document.querySelectorAll(".view"));
let resetToken = "";
let selectedProgramFiles = [];
let programSubmissionInProgress = false;

function formatSelectedFileSize(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function renderSelectedAttachments() {
  selectedAttachmentsList.replaceChildren();
  noAttachmentsMessage.hidden = selectedProgramFiles.length > 0;
  selectedAttachmentsList.hidden = selectedProgramFiles.length === 0;
  selectedProgramFiles.forEach((file, index) => {
    const item = document.createElement("li");
    item.className = "selected-attachment";
    const name = document.createElement("span");
    name.className = "selected-attachment-name";
    name.textContent = `${file.name} (${formatSelectedFileSize(file.size)})`;
    const removeButton = document.createElement("button");
    removeButton.className = "remove-attachment";
    removeButton.type = "button";
    removeButton.textContent = "Remove";
    removeButton.setAttribute("aria-label", `Remove ${file.name}`);
    removeButton.disabled = programSubmissionInProgress;
    removeButton.addEventListener("click", () => {
      selectedProgramFiles.splice(index, 1);
      renderSelectedAttachments();
    });
    item.append(name, removeButton);
    selectedAttachmentsList.append(item);
  });
  programAttachmentsInput.disabled = programSubmissionInProgress;
}

programAttachmentsInput.addEventListener("change", () => {
  selectedProgramFiles.push(...Array.from(programAttachmentsInput.files || []));
  programAttachmentsInput.value = "";
  renderSelectedAttachments();
});

function showView(viewId, animate = false) {
  const activeView = document.getElementById(viewId);
  const shouldAnimate =
    animate || viewId === "sign-in-view" || viewId === "create-view";
  views.forEach((view) => {
    view.classList.remove("view-enter");
    view.hidden = view.id !== viewId;
  });
  card.classList.toggle("dashboard-open", viewId === "dashboard-view");
  portalShell.classList.toggle("dashboard-mode", viewId === "dashboard-view");
  portalShell.hidden = false;
  if (shouldAnimate && viewId !== "dashboard-view" && activeView) {
    requestAnimationFrame(() => {
      if (!activeView.hidden) activeView.classList.add("view-enter");
    });
  }
}

function prefetchDashboardData(user) {
  const paths = ["/api/submissions", "/api/calendar"];
  if (user.role === "admin") paths.push("/api/admin/departments");
  paths.forEach((path) => {
    EventApp.prefetch(path).catch((error) => {
      console.warn(`Could not prefetch ${path}: ${error.message}`);
    });
  });
}

document.querySelectorAll("[data-view]").forEach((control) => {
  control.addEventListener("click", (event) => {
    event.preventDefault();
    showView(control.dataset.view, true);
  });
});

toggleButton.addEventListener("click", () => {
  const showingPassword = passwordInput.type === "password";
  passwordInput.type = showingPassword ? "text" : "password";
  toggleButton.textContent = showingPassword ? "Hide" : "Show";
  toggleButton.setAttribute("aria-pressed", String(showingPassword));
});

function showDashboard(user) {
  EventApp.setWorkspaceUser(user);
  prefetchDashboardData(user);
  if (user.role === "admin") {
    window.location.replace("review.html");
    return;
  }
  if (EventApp.approvalStageForUser(user)) {
    window.location.replace("review.html");
    return;
  }

  const isAdmin = user.role === "admin";
  document.querySelector("#current-department").textContent = user.department || "Administrator";
  document.querySelector("#admin-review-link").hidden = !isAdmin;
  document.querySelector("#reviewed-link").hidden = !isAdmin;
  document.querySelector("#department-status-link").hidden = isAdmin;
  const department = (user.department || "").trim().toLowerCase();
  const canDepartmentSubmit = user.role === "department" &&
    !EventApp.approvalStageForUser(user);
  document.querySelector("#program-form").hidden = !canDepartmentSubmit;
  document.querySelector("#add-program-home-link").hidden =
    user.role === "department" && !canDepartmentSubmit;
  document.querySelector("#admin-dashboard").hidden = !isAdmin;
  document.querySelector("#admin-email").value = isAdmin ? user.email || "" : "";
  document.querySelector("#logout-button").hidden = false;
  document.querySelector("#logout-button").disabled = false;
  showView("dashboard-view");
  if (isAdmin) loadAdminDepartments();
}

function renderAdminDepartments(departments) {
  const departmentSelect = document.querySelector("#admin-program-department");
  departmentSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select a department";
  placeholder.disabled = true;
  placeholder.selected = true;
  departmentSelect.append(placeholder);
  departments.forEach((department) => {
    const option = document.createElement("option");
    option.value = department;
    option.textContent = department;
    departmentSelect.append(option);
  });
}

async function loadAdminDepartments() {
  const cachedDepartments = EventApp.cachedRequest("/api/admin/departments");
  if (cachedDepartments) renderAdminDepartments(cachedDepartments.departments);
  try {
    const result = await EventApp.request("/api/admin/departments");
    if (!Array.isArray(result.departments)) {
      throw new Error("The server returned invalid departments.");
    }
    renderAdminDepartments(result.departments);
  } catch (error) {
    adminProgramStatus.textContent = `Could not load departments: ${error.message}`;
    adminProgramStatus.classList.add("error");
  }
}

document.querySelector("#sign-in-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  signInStatus.textContent = "";
  signInStatus.classList.remove("error");
  submitButton.disabled = true;
  try {
    const result = await EventApp.request("/api/login", {
      method: "POST",
      body: JSON.stringify({
        username: values.get("username"),
        password: values.get("password")
      })
    });
    form.reset();
    showDashboard(result.user);
  } catch (error) {
    signInStatus.textContent = error.message;
    signInStatus.classList.add("error");
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#create-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  createStatus.textContent = "";
  createStatus.classList.remove("error");
  signInStatus.textContent = "";
  signInStatus.classList.remove("error");
  signInStatus.classList.remove("warning");
  submitButton.disabled = true;
  try {
    const result = await EventApp.request("/api/signup", {
      method: "POST",
      body: JSON.stringify({
        username: values.get("username"),
        department: values.get("department"),
        email: values.get("email"),
        password: values.get("password")
      })
    });
    document.querySelector("#username").value = values.get("username");
    form.reset();
    const notificationFailed = result.notification_sent === false;
    signInStatus.textContent = notificationFailed
      ? `Your account was created successfully. You can sign in now. ${result.notification_warning}`
      : result.message;
    signInStatus.classList.toggle("warning", notificationFailed);
    showView("sign-in-view");
    document.querySelector("#password").focus();
  } catch (error) {
    createStatus.textContent = error.message;
    createStatus.classList.add("error");
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#forgot-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  forgotStatus.textContent = "";
  forgotStatus.classList.remove("error");
  submitButton.disabled = true;
  try {
    const result = await EventApp.request("/api/password-reset/request", {
      method: "POST",
      body: JSON.stringify({ email: values.get("email") })
    });
    forgotStatus.textContent = result.message;
  } catch (error) {
    forgotStatus.textContent = error.message;
    forgotStatus.classList.add("error");
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#reset-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  resetStatus.textContent = "";
  resetStatus.classList.remove("error");
  if (values.get("password") !== values.get("confirm-password")) {
    resetStatus.textContent = "The passwords do not match.";
    resetStatus.classList.add("error");
    return;
  }

  submitButton.disabled = true;
  try {
    const result = await EventApp.request("/api/password-reset/confirm", {
      method: "POST",
      body: JSON.stringify({ token: resetToken, password: values.get("password") })
    });
    resetToken = "";
    form.reset();
    signInStatus.textContent = result.notification_warning
      ? `${result.message} ${result.notification_warning}`
      : result.message;
    signInStatus.classList.toggle("error", Boolean(result.notification_warning));
    history.replaceState(null, "", location.pathname + location.search);
    showView("sign-in-view");
    document.querySelector("#password").focus();
  } catch (error) {
    resetStatus.textContent = error.message;
    resetStatus.classList.add("error");
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#admin-email-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const email = new FormData(form).get("email");
  adminEmailStatus.textContent = "";
  adminEmailStatus.classList.remove("error");
  submitButton.disabled = true;
  try {
    const result = await EventApp.request("/api/admin/email", {
      method: "POST",
      body: JSON.stringify({ email })
    });
    adminEmailStatus.textContent = result.message;
  } catch (error) {
    adminEmailStatus.textContent = error.message;
    adminEmailStatus.classList.add("error");
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#admin-program-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  adminProgramStatus.textContent = "";
  adminProgramStatus.classList.remove("error");
  const optimisticId = -Date.now();
  const optimisticSubmission = {
    id: optimisticId,
    username: EventApp.cachedSessionUser()?.username || "",
    department: values.get("department"),
    type: values.get("type"),
    name: String(values.get("name")).trim(),
    date: values.get("date"),
    status: "Pending",
    comment: "",
    attachments: [],
    updated_at: Math.floor(Date.now() / 1000)
  };
  EventApp.mutateSubmissionsCache((submissions) => [
    optimisticSubmission,
    ...submissions.filter((submission) => submission.id !== optimisticId)
  ]);
  submitButton.disabled = true;
  adminProgramStatus.textContent = "Submitting your program...";
  try {
    const result = await EventApp.request("/api/submissions", {
      method: "POST",
      body: JSON.stringify({
        department: values.get("department"),
        type: values.get("type"),
        name: values.get("name"),
        date: values.get("date")
      })
    });
    EventApp.mutateSubmissionsCache((submissions) => submissions.map((submission) =>
      submission.id === optimisticId ? result.submission : submission
    ));
    form.reset();
    adminProgramStatus.textContent =
      `${result.submission.type} submitted for ${result.submission.department} and added to the pending review queue.`;
  } catch (error) {
    EventApp.mutateSubmissionsCache((submissions) =>
      submissions.filter((submission) => submission.id !== optimisticId)
    );
    adminProgramStatus.textContent = error.message;
    adminProgramStatus.classList.add("error");
  } finally {
    submitButton.disabled = false;
  }
});

programForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (programSubmissionInProgress) return;
  const form = event.currentTarget;
  const submitButton = form.querySelector('button[type="submit"]');
  programSubmissionInProgress = true;
  submitButton.disabled = true;
  dataStatus.textContent = "Submitting your program...";
  const values = new FormData(form);
  values.delete("attachments");
  selectedProgramFiles.forEach((file) => {
    values.append("attachments", file, file.name);
  });
  const optimisticId = -Date.now();
  const cachedUser = EventApp.cachedSessionUser();
  const optimisticSubmission = {
    id: optimisticId,
    username: cachedUser?.username || "",
    department: cachedUser?.department || "",
    type: values.get("type"),
    name: String(values.get("name")).trim(),
    date: values.get("date"),
    status: "Pending",
    comment: "",
    attachments: [],
    updated_at: Math.floor(Date.now() / 1000)
  };
  EventApp.mutateSubmissionsCache((submissions) => [
    optimisticSubmission,
    ...submissions.filter((submission) => submission.id !== optimisticId)
  ]);
  renderSelectedAttachments();
  try {
    const result = await EventApp.request("/api/submissions", {
      method: "POST",
      body: values
    });
    EventApp.mutateSubmissionsCache((submissions) => submissions.map((submission) =>
      submission.id === optimisticId ? result.submission : submission
    ));
    selectedProgramFiles = [];
    renderSelectedAttachments();
    sessionStorage.setItem(
      "portal-message",
      result.notification_warning
        ? `Submission saved. ${result.notification_warning}`
        : "Submission saved and sent to the Admin review queue."
    );
    window.location.assign("submissions.html");
  } catch (error) {
    EventApp.mutateSubmissionsCache((submissions) =>
      submissions.filter((submission) => submission.id !== optimisticId)
    );
    dataStatus.textContent = error.message;
  } finally {
    programSubmissionInProgress = false;
    renderSelectedAttachments();
    submitButton.disabled = false;
  }
});

document.querySelector("#logout-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await EventApp.request("/api/logout", { method: "POST", body: "{}" });
    showView("sign-in-view");
    signInStatus.textContent = "You have been signed out.";
    document.querySelector("#logout-button").hidden = true;
  } catch (error) {
    dataStatus.textContent = error.message;
    button.disabled = false;
  }
});

EventApp.showFlash(dataStatus);
const resetHash = location.hash.match(/^#reset=([^&]+)$/);
if (resetHash) {
  resetToken = resetHash[1];
  history.replaceState(null, "", location.pathname + location.search);
  showView("reset-view");
} else {
  // The cached user is a rendering hint; the server session remains authoritative.
  const cachedUser = EventApp.cachedSessionUser();
  const displayedCachedDashboard = cachedUser?.role === "department";
  if (cachedUser) showDashboard(cachedUser);

  EventApp.session()
    .then((user) => {
      if (user) {
        if (
          !displayedCachedDashboard ||
          user.role !== cachedUser.role ||
          user.department !== cachedUser.department
        ) showDashboard(user);
      } else showView("sign-in-view");
    })
    .catch((error) => {
      if (displayedCachedDashboard) {
        dataStatus.textContent = `Unable to verify your sign-in: ${error.message}`;
      } else {
        dataStatus.textContent = `Unable to check your sign-in: ${error.message}`;
        portalShell.hidden = false;
      }
    });
}
