(function () {
  const NOTIFICATION_STATE_PREFIX = "portal-notifications-v1:";
  const REVIEWED_STATUSES = new Set(["Approved", "Declined"]);
  const ADMIN_PENDING_CACHE_KEY = "portal-admin-pending-submissions-v1";
  const DEPARTMENT_STATUS_CACHE_KEY = "portal-department-status-v1";
  const MAX_VISIBLE_NOTIFICATIONS = 20;
  let activeUser = null;
  let submissions = [];
  let identityControls = null;
  let roleBadge = null;
  let notificationSummary = null;
  let notificationCount = null;
  let notificationList = null;
  let notificationDetails = null;
  let refreshInProgress = false;
  let lastNotificationSnapshot = null;

  function stateKey() {
    return `${NOTIFICATION_STATE_PREFIX}${activeUser.username}`;
  }

  function readState() {
    try {
      const state = JSON.parse(localStorage.getItem(stateKey()) || "{}");
      return state && state.read && typeof state.read === "object" ? state.read : {};
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      localStorage.removeItem(stateKey());
      return {};
    }
  }

  function submissionRevision(submission) {
    return `${submission.updated_at ?? ""}|${submission.status}|${submission.comment || ""}|${submission.date || ""}`;
  }

  function unreadDepartmentSubmissions() {
    const read = readState();
    return submissions.filter((submission) =>
      REVIEWED_STATUSES.has(submission.status) &&
      read[String(submission.id)] !== submissionRevision(submission)
    );
  }

  function currentNotifications() {
    const notifications = activeUser.role === "admin"
      ? submissions.filter((submission) => submission.status === "Pending")
      : unreadDepartmentSubmissions();
    return notifications.sort(
      (left, right) => (right.updated_at || 0) - (left.updated_at || 0)
    );
  }

  function buildNotificationControls(host) {
    if (!host) return;
    identityControls = document.createElement("div");
    identityControls.className = "workspace-identity-controls";
    roleBadge = document.createElement("span");
    roleBadge.className = "workspace-role-badge";
    identityControls.append(roleBadge);

    notificationDetails = document.createElement("details");
    notificationDetails.className = "workspace-notifications";
    notificationSummary = document.createElement("summary");
    notificationSummary.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="M15 7a5 5 0 0 0-10 0c0 6-2 6-2 8h14c0-2-2-2-2-8M8 18h4"/></svg>';
    notificationCount = document.createElement("span");
    notificationCount.className = "workspace-notification-count";
    notificationSummary.append(notificationCount);

    const panel = document.createElement("section");
    panel.className = "workspace-notification-panel";
    const heading = document.createElement("h2");
    heading.textContent = "Notifications";
    notificationList = document.createElement("ul");
    notificationList.className = "workspace-notification-list";
    panel.append(heading, notificationList);
    notificationDetails.append(notificationSummary, panel);
    identityControls.append(notificationDetails);
    host.append(identityControls);
  }

  function ensureHeaderControls() {
    if (roleBadge) return;
    const footer = document.querySelector(".site-sidebar-footer");
    const headerActions = document.querySelector(".dashboard-header .header-actions");
    if (footer) {
      buildNotificationControls(footer);
      const logoutButton = footer.querySelector(".site-logout");
      if (logoutButton) {
        footer.insertBefore(identityControls, logoutButton);
      }
      if (document.body.dataset.page === "calendar") {
        const pageLead = document.querySelector(".page-lead > div");
        if (pageLead) pageLead.append(roleBadge);
      }
      return;
    }
    if (headerActions) buildNotificationControls(headerActions);
    if (headerActions) {
      ["#add-program-home-link", "#calendar-link"].forEach((selector) => {
        const link = headerActions.querySelector(selector);
        if (link) identityControls.append(link);
      });
      headerActions.insertBefore(identityControls, headerActions.firstElementChild);
    }
  }

  function updateStatusTabCounters(unread) {
    const counts = {
      approved: unread.filter((submission) => submission.status === "Approved").length,
      declined: unread.filter((submission) => submission.status === "Declined").length
    };
    Object.entries(counts).forEach(([status, count]) => {
      const badge = document.querySelector(`#${status}-unread-count`);
      if (!badge) return;
      badge.textContent = count > 0 ? `New ${count}` : "";
      badge.hidden = count === 0;
    });
  }

  function markRead(items) {
    if (!activeUser || activeUser.role !== "department") return;
    const state = readState();
    items.forEach((submission) => {
      if (REVIEWED_STATUSES.has(submission.status)) {
        state[String(submission.id)] = submissionRevision(submission);
      }
    });
    try {
      localStorage.setItem(stateKey(), JSON.stringify({ read: state }));
    } catch (error) {
      console.warn(`Could not save notification read state: ${error.message}`);
    }
    renderNotifications();
  }

  function renderNotifications() {
    if (!activeUser || !notificationCount || !notificationList) return;
    const unread = activeUser.role === "department" ? unreadDepartmentSubmissions() : [];
    const notifications = currentNotifications();
    notificationCount.textContent = notifications.length > 99 ? "99+" : String(notifications.length);
    notificationCount.hidden = notifications.length === 0;
    notificationSummary.setAttribute(
      "aria-label",
      `${notifications.length} ${activeUser.role === "admin" ? "submissions awaiting review" : "unread review updates"}`
    );
    updateStatusTabCounters(unread);
    const snapshot = JSON.stringify(notifications);
    if (snapshot === lastNotificationSnapshot) return;
    lastNotificationSnapshot = snapshot;
    notificationList.replaceChildren();

    if (notifications.length === 0) {
      const empty = document.createElement("li");
      empty.className = "workspace-notification-empty";
      empty.textContent = activeUser.role === "admin"
        ? "No submissions are awaiting review."
        : "No new review updates.";
      notificationList.append(empty);
      return;
    }

    notifications.slice(0, MAX_VISIBLE_NOTIFICATIONS).forEach((submission) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.href = activeUser.role === "admin"
        ? `review.html#submission-${submission.id}`
        : `department.html#submission-${submission.id}`;
      link.className = "workspace-notification-link";
      const title = document.createElement("strong");
      title.textContent = submission.name;
      const detail = document.createElement("span");
      detail.textContent = activeUser.role === "admin"
        ? `${submission.department} · Awaiting review`
        : `${submission.status} · ${submission.comment || "Review decision received"}`;
      link.append(title, detail);
      item.append(link);
      if (activeUser.role === "department") {
        const markButton = document.createElement("button");
        markButton.type = "button";
        markButton.className = "workspace-mark-read";
        markButton.textContent = "Mark as read";
        markButton.addEventListener("click", () => markRead([submission]));
        item.append(markButton);
      }
      notificationList.append(item);
    });
    if (notifications.length > MAX_VISIBLE_NOTIFICATIONS) {
      const remainder = document.createElement("li");
      remainder.className = "workspace-notification-empty";
      remainder.textContent =
        `Showing the latest ${MAX_VISIBLE_NOTIFICATIONS} of ${notifications.length} notifications.`;
      notificationList.append(remainder);
    }
  }

  function loadCachedNotifications() {
    const cached = EventApp.cachedRequest("/api/submissions");
    if (cached && Array.isArray(cached.submissions)) {
      submissions = cached.submissions;
      renderNotifications();
      return;
    }
    const cacheKey = activeUser.role === "admin"
      ? ADMIN_PENDING_CACHE_KEY
      : DEPARTMENT_STATUS_CACHE_KEY;
    const serialized = sessionStorage.getItem(cacheKey);
    if (!serialized) {
      submissions = [];
      renderNotifications();
      return;
    }
    try {
      const cachedView = JSON.parse(serialized);
      submissions = Array.isArray(cachedView.submissions) ? cachedView.submissions : [];
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      sessionStorage.removeItem(cacheKey);
      submissions = [];
    }
    renderNotifications();
  }

  function refreshNotifications() {
    if (!activeUser) return;
    const cached = EventApp.cachedRequest("/api/submissions");
    if (cached && Array.isArray(cached.submissions)) {
      submissions = cached.submissions;
      renderNotifications();
    }
    if (refreshInProgress || document.visibilityState === "hidden") return;
    refreshInProgress = true;
    window.setTimeout(async () => {
      try {
        const result = await EventApp.request("/api/submissions");
        if (!Array.isArray(result.submissions)) {
          throw new Error("The server returned invalid submissions for notifications.");
        }
        submissions = EventApp.cachedRequest("/api/submissions")?.submissions ||
          result.submissions;
        renderNotifications();
      } catch (error) {
        console.warn(`Could not refresh notifications: ${error.message}`);
      } finally {
        refreshInProgress = false;
      }
    }, 0);
  }

  function setWorkspaceUser(user) {
    if (!user || !["admin", "department"].includes(user.role) ||
      typeof user.username !== "string") return;
    const changedUser = !activeUser ||
      activeUser.username !== user.username ||
      activeUser.role !== user.role;
    activeUser = user;
    if (changedUser) lastNotificationSnapshot = null;
    ensureHeaderControls();
    if (!roleBadge) return;
    const savedUser = EventApp.cachedSessionUser();
    const savedDepartment = savedUser?.username === user.username
      ? savedUser.department
      : null;
    const department = typeof user.department === "string" && user.department.trim()
      ? user.department.trim()
      : typeof savedDepartment === "string" && savedDepartment.trim()
        ? savedDepartment.trim()
        : "";
    roleBadge.textContent = user.role === "admin"
      ? "Reviewer / Admin"
      : department
        ? `DEPARTMENT / ${department}`
        : "DEPARTMENT";
    notificationDetails.hidden = false;
    if (changedUser) loadCachedNotifications();
    refreshNotifications();
  }

  window.addEventListener("storage", (event) => {
    if (event.key === "portal-session-user" && activeUser) {
      const savedUser = EventApp.cachedSessionUser();
      if (
        !savedUser ||
        savedUser.username !== activeUser.username ||
        savedUser.role !== activeUser.role
      ) {
        window.location.replace("index.html");
        return;
      }
      if (savedUser.department !== activeUser.department) {
        setWorkspaceUser(savedUser);
      }
    }
    if (activeUser && event.key === stateKey()) renderNotifications();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshNotifications();
  });
  window.setInterval(refreshNotifications, 15000);

  const cachedUser = EventApp.cachedSessionUser();
  if (cachedUser) setWorkspaceUser(cachedUser);

  EventApp.setWorkspaceUser = setWorkspaceUser;
  EventApp.markNotificationsRead = markRead;
  EventApp.refreshNotifications = refreshNotifications;
})();
