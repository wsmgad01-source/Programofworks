(function () {
  const SESSION_USER_CACHE_KEY = "portal-session-user";
  const API_RESPONSE_CACHE_KEYS = {
    "/api/submissions": "portal-api-cache:submissions",
    "/api/calendar": "portal-api-cache:calendar",
    "/api/admin/departments": "portal-api-cache:admin-departments",
    approvedSubmissions: "portal-approved-submissions-v1",
    departmentStatus: "portal-department-status-v1",
    pendingSubmissions: "portal-admin-pending-submissions-v1"
  };
  const inFlightGetRequests = new Map();
  let sessionCacheVersion = 0;
  let submissionsCacheVersion = 0;
  let calendarCacheVersion = 0;
  const prefetchedPages = new Map();
  const PREFETCHABLE_PAGES = new Set([
    "review.html",
    "reviewed.html",
    "department.html",
    "calendar.html",
    "index.html"
  ]);

  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  }

  function normalizeSessionUser(user) {
    if (
      !user ||
      typeof user !== "object" ||
      !["admin", "department"].includes(user.role) ||
      typeof user.username !== "string" ||
      (user.department !== null && typeof user.department !== "string")
    ) return null;

    return {
      department: user.department,
      role: user.role,
      username: user.username
    };
  }

  function clearCachedSessionUser() {
    localStorage.removeItem(SESSION_USER_CACHE_KEY);
    clearCachedApiResponses();
  }

  function clearCachedApiResponses() {
    sessionCacheVersion += 1;
    Object.values(API_RESPONSE_CACHE_KEYS).forEach((key) => {
      sessionStorage.removeItem(key);
    });
  }

  function cacheSessionUser(user) {
    const normalizedUser = normalizeSessionUser(user);
    if (!normalizedUser) {
      clearCachedSessionUser();
      return;
    }
    const previousUser = cachedSessionUser();
    if (
      !previousUser ||
      previousUser.username !== normalizedUser.username ||
      previousUser.role !== normalizedUser.role ||
      previousUser.department !== normalizedUser.department
    ) clearCachedApiResponses();
    localStorage.setItem(SESSION_USER_CACHE_KEY, JSON.stringify(normalizedUser));
  }

  function cachedSessionUser() {
    const serializedUser = localStorage.getItem(SESSION_USER_CACHE_KEY);
    if (!serializedUser) return null;

    try {
      const user = normalizeSessionUser(JSON.parse(serializedUser));
      if (user) return user;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    clearCachedSessionUser();
    return null;
  }

  function cachedRequest(path) {
    const key = API_RESPONSE_CACHE_KEYS[path];
    if (!key) return null;
    const serialized = sessionStorage.getItem(key);
    if (!serialized) return null;

    try {
      const result = JSON.parse(serialized);
      if (
        path === "/api/admin/departments" &&
        result &&
        Array.isArray(result.departments)
      ) return result;
      if (
        ["/api/submissions", "/api/calendar"].includes(path) &&
        result &&
        Array.isArray(result.submissions)
      ) return result;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }

    sessionStorage.removeItem(key);
    return null;
  }

  function cacheSubmissions(submissions) {
    if (!Array.isArray(submissions)) {
      throw new TypeError("Submissions must be an array.");
    }
    try {
      sessionStorage.setItem(
        API_RESPONSE_CACHE_KEYS["/api/submissions"],
        JSON.stringify({ submissions })
      );
    } catch (error) {
      console.warn(`Could not cache /api/submissions: ${error.message}`);
    }
  }

  function cacheRoleSubmissions(submissions) {
    const approved = [];
    const pending = [];
    const declined = [];
    submissions.forEach((submission) => {
      if (submission.status === "Approved") approved.push(submission);
      if (submission.status === "Pending") pending.push(submission);
      if (submission.status === "Declined") declined.push(submission);
    });
    return {
      [API_RESPONSE_CACHE_KEYS.approvedSubmissions]: JSON.stringify(approved),
      [API_RESPONSE_CACHE_KEYS.pendingSubmissions]: JSON.stringify({
        submissions: pending,
        count: pending.length
      }),
      [API_RESPONSE_CACHE_KEYS.departmentStatus]: JSON.stringify({
        submissions,
        lists: { approved, pending, declined },
        counts: {
          approved: approved.length,
          pending: pending.length,
          declined: declined.length
        }
      })
    };
  }

  function calendarEvent(submission) {
    return {
      id: submission.id,
      department: submission.department,
      type: submission.type,
      name: submission.name,
      date: submission.date
    };
  }

  function sameCalendarEvent(left, right) {
    return left.date === right.date &&
      left.name === right.name &&
      left.type === right.type &&
      left.department === right.department;
  }

  function updateCalendarCache(previous, next) {
    const previousById = new Map(previous.map((submission) => [submission.id, submission]));
    const nextById = new Map(next.map((submission) => [submission.id, submission]));
    let affected = false;

    previous.forEach((submission) => {
      if (submission.status !== "Approved") return;
      const updated = nextById.get(submission.id);
      if (!updated || updated.status !== "Approved") {
        affected = true;
      } else if (!sameCalendarEvent(submission, updated)) {
        affected = true;
      }
    });

    next.forEach((submission) => {
      if (submission.status !== "Approved") return;
      const previousSubmission = previousById.get(submission.id);
      if (
        !previousSubmission ||
        previousSubmission.status !== "Approved" ||
        !sameCalendarEvent(previousSubmission, submission)
      ) {
        affected = true;
      }
    });

    if (!affected) return { affected, entry: null };
    const cachedCalendar = cachedRequest("/api/calendar");
    if (!cachedCalendar) return { affected, entry: null };
    const calendarById = new Map(
      cachedCalendar.submissions.map((submission) => [submission.id, submission])
    );
    previous.forEach((submission) => {
      if (submission.status !== "Approved") return;
      const updated = nextById.get(submission.id);
      if (!updated || updated.status !== "Approved") {
        calendarById.delete(submission.id);
      } else if (!sameCalendarEvent(submission, updated)) {
        calendarById.set(submission.id, calendarEvent(updated));
      }
    });
    next.forEach((submission) => {
      if (submission.status !== "Approved") return;
      const previousSubmission = previousById.get(submission.id);
      if (
        !previousSubmission ||
        previousSubmission.status !== "Approved" ||
        !sameCalendarEvent(previousSubmission, submission)
      ) {
        calendarById.set(submission.id, calendarEvent(submission));
      }
    });
    const submissions = Array.from(calendarById.values()).sort((left, right) =>
      left.date.localeCompare(right.date) || Number(left.id) - Number(right.id)
    );
    return {
      affected,
      entry: [
        API_RESPONSE_CACHE_KEYS["/api/calendar"],
        JSON.stringify({ ...cachedCalendar, submissions })
      ]
    };
  }

  function knownCachedSubmissions() {
    const all = cachedRequest("/api/submissions")?.submissions;
    if (all) return all;
    const byId = new Map();
    const add = (items) => {
      if (Array.isArray(items)) {
        items.forEach((submission) => byId.set(submission.id, submission));
      }
    };
    try {
      add(JSON.parse(sessionStorage.getItem(API_RESPONSE_CACHE_KEYS.approvedSubmissions) || "[]"));
      add(JSON.parse(sessionStorage.getItem(API_RESPONSE_CACHE_KEYS.pendingSubmissions) || "{}").submissions);
      add(JSON.parse(sessionStorage.getItem(API_RESPONSE_CACHE_KEYS.departmentStatus) || "{}").submissions);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    return Array.from(byId.values());
  }

  function writeCacheTransaction(entries) {
    const previous = new Map();
    try {
      entries.forEach(([key]) => previous.set(key, sessionStorage.getItem(key)));
      entries.forEach(([key, value]) => {
        if (value === null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, value);
      });
    } catch (error) {
      previous.forEach((value, key) => {
        try {
          if (value === null) sessionStorage.removeItem(key);
          else sessionStorage.setItem(key, value);
        } catch (rollbackError) {
          console.warn(`Could not restore ${key} after a cache update failure: ${rollbackError.message}`);
        }
      });
      console.warn(`Could not update submission caches: ${error.message}`);
    }
  }

  function mutateSubmissionsCache(updaterFn) {
    if (typeof updaterFn !== "function") {
      throw new TypeError("Submission cache updates require an updater function.");
    }
    const existing = knownCachedSubmissions();
    const next = updaterFn(existing.slice());
    if (!Array.isArray(next)) {
      throw new TypeError("The submission cache updater must return an array.");
    }
    const calendarUpdate = updateCalendarCache(existing, next);

    const entries = [
      [API_RESPONSE_CACHE_KEYS["/api/submissions"], JSON.stringify({ submissions: next })],
      ...Object.entries(cacheRoleSubmissions(next))
    ];
    if (calendarUpdate.entry) entries.push(calendarUpdate.entry);
    writeCacheTransaction(entries);
    let pendingCount = 0;
    let approvedCount = 0;
    let declinedCount = 0;
    next.forEach((submission) => {
      if (submission.status === "Pending") pendingCount += 1;
      if (submission.status === "Approved") approvedCount += 1;
      if (submission.status === "Declined") declinedCount += 1;
    });
    const pendingCountElement = document.querySelector("#pending-count");
    const approvedCountElement = document.querySelector("#approved-count");
    const returnCountElement = document.querySelector("#return-count");
    const pendingTabCount = document.querySelector("#pending-tab-count");
    const approvedTabCount = document.querySelector("#approved-tab-count");
    const declinedTabCount = document.querySelector("#declined-tab-count");
    if (pendingCountElement) pendingCountElement.textContent = `${pendingCount} pending`;
    if (approvedCountElement) approvedCountElement.textContent = String(approvedCount);
    if (returnCountElement) returnCountElement.textContent = String(approvedCount);
    if (pendingTabCount) pendingTabCount.textContent = String(pendingCount);
    if (approvedTabCount) approvedTabCount.textContent = String(approvedCount);
    if (declinedTabCount) {
      declinedTabCount.textContent = String(declinedCount);
    }
    submissionsCacheVersion += 1;
    if (calendarUpdate.affected) calendarCacheVersion += 1;
    return next;
  }

  window.addEventListener("storage", (event) => {
    if (event.key === SESSION_USER_CACHE_KEY) clearCachedApiResponses();
  });

  function request(path, options) {
    const settings = options || {};
    const method = (settings.method || "GET").toUpperCase();
    const requestKey = method === "GET" && API_RESPONSE_CACHE_KEYS[path]
      ? `${sessionCacheVersion}:${path}`
      : null;
    if (requestKey && inFlightGetRequests.has(requestKey)) {
      return inFlightGetRequests.get(requestKey);
    }

    const pendingRequest = performRequest(path, settings);
    if (!requestKey) return pendingRequest;

    const sharedRequest = pendingRequest.finally(() => {
      inFlightGetRequests.delete(requestKey);
    });
    inFlightGetRequests.set(requestKey, sharedRequest);
    return sharedRequest;
  }

  async function performRequest(path, settings, retryOnStateChange = true) {
    const method = (settings.method || "GET").toUpperCase();
    const requestSessionVersion = sessionCacheVersion;
    const requestCacheVersion = path === "/api/submissions"
      ? submissionsCacheVersion
      : null;
    const requestCalendarCacheVersion = path === "/api/calendar"
      ? calendarCacheVersion
      : null;
    const headers = new Headers(settings.headers || {});
    if (settings.body !== undefined && !(settings.body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
    }

    const response = await fetch(path, {
      ...settings,
      headers,
      credentials: "include"
    });
    let payload = {};
    try {
      payload = await response.json();
    } catch (error) {
      if (response.ok) {
        throw new Error("The server returned an invalid response.");
      }
    }

    if (method === "GET" && requestSessionVersion !== sessionCacheVersion) {
      if (retryOnStateChange) {
        return performRequest(path, settings, false);
      }
      throw new ApiError("The session changed while loading. Please try again.", 409);
    }
    if (
      method === "GET" &&
      path === "/api/calendar" &&
      requestCalendarCacheVersion !== calendarCacheVersion
    ) {
      if (retryOnStateChange) return performRequest(path, settings, false);
      throw new ApiError("The calendar changed while loading. Please try again.", 409);
    }

    if (!response.ok) {
      if (response.status === 401) clearCachedSessionUser();
      throw new ApiError(payload.error || `Request failed (${response.status}).`, response.status);
    }
    if (
      method === "GET" &&
      API_RESPONSE_CACHE_KEYS[path] &&
      requestSessionVersion === sessionCacheVersion
    ) {
      if (path !== "/api/submissions" || requestCacheVersion === submissionsCacheVersion) {
        if (path !== "/api/calendar" || requestCalendarCacheVersion === calendarCacheVersion) {
          try {
            sessionStorage.setItem(API_RESPONSE_CACHE_KEYS[path], JSON.stringify(payload));
          } catch (error) {
            console.warn(`Could not cache ${path}: ${error.message}`);
          }
        }
      }
    }
    if (path === "/api/login") {
      clearCachedApiResponses();
      cacheSessionUser(payload.user);
    }
    if (path === "/api/logout" || path === "/api/password-reset/confirm") {
      clearCachedSessionUser();
    }
    return payload;
  }

  function prefetch(path) {
    const cached = cachedRequest(path);
    return cached === null ? request(path) : Promise.resolve(cached);
  }

  function prefetchPage(path) {
    if (!PREFETCHABLE_PAGES.has(path)) {
      return Promise.reject(new Error("Page prefetch is not allowed for this path."));
    }
    if (!prefetchedPages.has(path)) {
      const pending = fetch(path, {
        credentials: "include",
        cache: "force-cache"
      }).then((response) => {
        if (!response.ok) throw new Error(`Could not prefetch ${path} (${response.status}).`);
        return response.arrayBuffer();
      }).finally(() => prefetchedPages.delete(path));
      prefetchedPages.set(path, pending);
    }
    return prefetchedPages.get(path);
  }

  function prefetchNavigationData(path, user) {
    const apiPaths = [];
    if (path === "calendar.html" || path === "index.html") {
      apiPaths.push("/api/calendar", "/api/submissions");
    } else if (
      path === "review.html" &&
      (user?.role === "admin" || EventApp.approvalStageForUser(user))
    ) {
      apiPaths.push("/api/submissions");
    } else if (user?.role === "admin" && path === "reviewed.html") {
      apiPaths.push("/api/submissions");
    } else if (user?.role === "department" && path === "department.html") {
      apiPaths.push("/api/submissions");
    }
    if (user?.role === "admin" && path === "index.html") {
      apiPaths.push("/api/admin/departments");
    }
    apiPaths.forEach((apiPath) => {
      prefetch(apiPath).catch((error) => {
        console.warn(`Could not prefetch ${apiPath}: ${error.message}`);
      });
    });
  }

  function prefetchNavigation(event) {
    const link = event.target.closest?.(".site-nav a[href], .header-actions a[href]");
    if (!link) return;
    const path = new URL(link.href, location.href).pathname.split("/").pop();
    if (!PREFETCHABLE_PAGES.has(path)) return;
    prefetchPage(path).catch((error) => {
      console.warn(`Could not prefetch ${path}: ${error.message}`);
    });
    prefetchNavigationData(path, cachedSessionUser());
  }

  document.addEventListener("pointerenter", prefetchNavigation, true);
  document.addEventListener("pointerdown", prefetchNavigation, true);
  document.addEventListener("focusin", prefetchNavigation, true);
  document.addEventListener("touchstart", prefetchNavigation, { capture: true, passive: true });

  async function session() {
    try {
      const result = await request("/api/session");
      cacheSessionUser(result.user);
      return result.user;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearCachedSessionUser();
        return null;
      }
      throw error;
    }
  }

  function showFlash(element) {
    const message = sessionStorage.getItem("portal-message");
    if (!message) return;
    sessionStorage.removeItem("portal-message");
    if (element) element.textContent = message;
  }

  async function requireRole(role) {
    const user = await session();
    const hasRequiredRole = role === "reviewer"
      ? user?.role === "admin" || Boolean(EventApp.approvalStageForUser(user))
      : role === "authenticated"
        ? Boolean(user)
        : !role || user?.role === role;
    if (!user || !hasRequiredRole) {
      if (user) {
        sessionStorage.setItem(
          "portal-message",
          role === "admin" || role === "reviewer"
            ? "This page is only available to Admin and approval-stage reviewers."
            : "This page is only available to department accounts."
        );
      }
      window.location.replace("index.html");
      return null;
    }
    return user;
  }

  function bindLogout(statusElement) {
    const button = document.querySelector("#logout-button");
    if (!button) return;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await request("/api/logout", { method: "POST", body: "{}" });
        sessionStorage.setItem("portal-message", "You have been signed out.");
        window.location.replace("index.html");
      } catch (error) {
        if (statusElement) statusElement.textContent = error.message;
        button.disabled = false;
      }
    });
  }

  function formatDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day).toLocaleDateString();
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  let movedPreviewImage = null;
  let movedPreviewImageParent = null;
  let movedPreviewImageNextSibling = null;
  let movedPreviewImageAlt = "";

  function restorePreviewImage() {
    if (!movedPreviewImage) return;
    const parent = movedPreviewImageParent;
    const nextSibling = movedPreviewImageNextSibling;
    movedPreviewImage.alt = movedPreviewImageAlt;
    if (parent) {
      parent.insertBefore(
        movedPreviewImage,
        nextSibling?.parentNode === parent ? nextSibling : null
      );
    }
    movedPreviewImage = null;
    movedPreviewImageParent = null;
    movedPreviewImageNextSibling = null;
    movedPreviewImageAlt = "";
  }

  function createAttachmentLinks(attachments) {
    if (!Array.isArray(attachments) || attachments.length === 0) return null;
    const container = document.createElement("div");
    container.className = "entry-attachments";
    const header = document.createElement("div");
    header.className = "attachments-heading";
    const label = document.createElement("strong");
    label.textContent = "Attachments";
    const count = document.createElement("span");
    count.textContent = `${attachments.length} ${attachments.length === 1 ? "file" : "files"}`;
    header.append(label, count);
    const list = document.createElement("div");
    list.className = "attachment-grid";
    attachments.forEach((attachment) => {
      const id = Number(attachment.id);
      const size = Number(attachment.size);
      if (
        !Number.isSafeInteger(id) ||
        id < 1 ||
        !Number.isFinite(size) ||
        size < 0 ||
        typeof attachment.name !== "string"
      ) return;
      const item = document.createElement("article");
      item.className = "attachment-card";
      item.dataset.attachmentId = String(id);
      const extension = attachment.name.includes(".")
        ? attachment.name.split(".").pop().toUpperCase()
        : "FILE";
      const mimeType = typeof attachment.mime_type === "string" ? attachment.mime_type : "";
      const url = `/api/attachments/${id}`;
      const extensionLower = extension.toLowerCase();
      const previewable = mimeType === "application/pdf" ||
        mimeType === "image/jpeg" ||
        mimeType === "image/png" ||
        extensionLower === "pdf" ||
        extensionLower === "jpg" ||
        extensionLower === "jpeg" ||
        extensionLower === "png";

      const preview = document.createElement("button");
      preview.type = "button";
      preview.className = "attachment-preview";
      preview.setAttribute("aria-label", `Preview ${attachment.name}`);
      if (mimeType === "image/jpeg" || mimeType === "image/png") {
        const image = document.createElement("img");
        image.alt = "";
        image.loading = "lazy";
        image.decoding = "async";
        image.src = url;
        preview.append(image);
      } else {
        const icon = document.createElement("span");
        icon.className = "attachment-file-icon";
        icon.textContent = extension === "PDF" ? "PDF" : extension.slice(0, 4);
        preview.append(icon);
      }

      const details = document.createElement("div");
      details.className = "attachment-details";
      const name = document.createElement("strong");
      name.className = "attachment-name";
      name.textContent = attachment.name;
      name.title = attachment.name;
      const meta = document.createElement("span");
      meta.className = "attachment-meta";
      meta.textContent = `${extension} · ${formatFileSize(size)}`;
      details.append(name, meta);

      const actions = document.createElement("div");
      actions.className = "attachment-actions";
      const previewButton = document.createElement("button");
      previewButton.type = "button";
      previewButton.className = "attachment-open";
      previewButton.textContent = previewable ? "Preview" : "Open";
      previewButton.addEventListener("click", () =>
        openAttachmentPreview(attachment, url, preview.querySelector("img"))
      );
      const download = document.createElement("a");
      download.className = "attachment-download";
      download.href = `${url}?download=1`;
      download.textContent = "Download";
      actions.append(previewButton, download);
      item.append(preview, details, actions);
      preview.addEventListener("click", () =>
        openAttachmentPreview(attachment, url, preview.querySelector("img"))
      );
      list.append(item);
    });
    if (list.childElementCount === 0) return null;
    container.append(header, list);
    return container;
  }

  function openAttachmentPreview(attachment, url, previewImage) {
    let dialog = document.querySelector("#attachment-preview-dialog");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "attachment-preview-dialog";
      dialog.className = "attachment-preview-dialog";
      dialog.innerHTML = `
        <div class="attachment-dialog-header">
          <div>
            <strong id="attachment-dialog-name"></strong>
            <span id="attachment-dialog-meta"></span>
          </div>
          <button type="button" class="attachment-dialog-close" aria-label="Close preview">Close</button>
        </div>
        <div class="attachment-dialog-content"></div>
        <div class="attachment-dialog-actions">
          <a class="attachment-dialog-open" target="_blank" rel="noopener">Open in new tab</a>
          <a class="attachment-dialog-download">Download</a>
        </div>`;
      document.body.append(dialog);
      dialog.querySelector(".attachment-dialog-close").addEventListener("click", () => dialog.close());
      dialog.addEventListener("close", restorePreviewImage);
      dialog.addEventListener("click", (event) => {
        if (event.target === dialog) dialog.close();
      });
    }

    const mimeType = typeof attachment.mime_type === "string" ? attachment.mime_type : "";
    const extension = attachment.name.includes(".")
      ? attachment.name.split(".").pop().toLowerCase()
      : "";
    const name = dialog.querySelector("#attachment-dialog-name");
    const meta = dialog.querySelector("#attachment-dialog-meta");
    const content = dialog.querySelector(".attachment-dialog-content");
    name.textContent = attachment.name;
    meta.textContent = formatFileSize(Number(attachment.size));
    content.replaceChildren();

    if (
      mimeType === "image/jpeg" ||
      mimeType === "image/png" ||
      extension === "jpg" ||
      extension === "jpeg" ||
      extension === "png"
    ) {
      if (
        typeof dialog.showModal === "function" &&
        previewImage?.complete &&
        previewImage.naturalWidth > 0
      ) {
        movedPreviewImage = previewImage;
        movedPreviewImageParent = previewImage.parentNode;
        movedPreviewImageNextSibling = previewImage.nextSibling;
        movedPreviewImageAlt = previewImage.alt;
        previewImage.alt = attachment.name;
        content.append(previewImage);
      } else {
        const image = document.createElement("img");
        image.alt = attachment.name;
        image.decoding = "async";
        image.src = url;
        content.append(image);
      }
    } else if (mimeType === "application/pdf" || extension === "pdf") {
      const frame = document.createElement("iframe");
      frame.src = url;
      frame.title = `Preview of ${attachment.name}`;
      content.append(frame);
    } else {
      const fallback = document.createElement("div");
      fallback.className = "attachment-preview-fallback";
      fallback.innerHTML = "<strong>In-browser preview unavailable</strong><span>Open or download this file to review it.</span>";
      content.append(fallback);
    }

    const open = dialog.querySelector(".attachment-dialog-open");
    open.href = url;
    const download = dialog.querySelector(".attachment-dialog-download");
    download.href = `${url}?download=1`;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else window.open(url, "_blank", "noopener");
  }

  window.EventApp = {
    request,
    prefetch,
    prefetchPage,
    mutateSubmissionsCache,
    cachedRequest,
    cacheSubmissions,
    session,
    cachedSessionUser,
    requireRole,
    showFlash,
    bindLogout,
    formatDate,
    createAttachmentLinks
  };
})();
