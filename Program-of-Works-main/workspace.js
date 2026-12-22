(function () {
  let activeUser = null;
  const submissionRestrictedDepartments = new Set([
    "procurement",
    "budget",
    "omm",
    "omm department"
  ]);

  function approvalStageForUser(user) {
    if (user?.role !== "department") return null;
    const department = (user.department || "").trim().toLowerCase();
    if (department === "procurement") return "procurement";
    if (department === "budget") return "budget";
    if (department === "omm" || department === "omm department") return "omm";
    return null;
  }

  function setWorkspaceUser(user) {
    if (
      !user ||
      !["admin", "department"].includes(user.role) ||
      typeof user.username !== "string"
    ) return;
    activeUser = user;
    const submissionRestricted = submissionRestrictedDepartments.has(
      (user.department || "").trim().toLowerCase()
    ) && user.role === "department";
    const canSubmit = user.role === "department" && !submissionRestricted;
    document.querySelectorAll("[data-add-program-link]").forEach((link) => {
      link.hidden = !canSubmit;
    });
    const departmentSubmissionForm = document.querySelector("#program-form");
    if (departmentSubmissionForm) departmentSubmissionForm.hidden = !canSubmit;
  }

  window.addEventListener("storage", (event) => {
    if (event.key !== "portal-session-user" || !activeUser) return;
    const savedUser = EventApp.cachedSessionUser();
    if (
      !savedUser ||
      savedUser.username !== activeUser.username ||
      savedUser.role !== activeUser.role
    ) {
      window.location.replace("index.html");
      return;
    }
    activeUser = savedUser;
  });

  const cachedUser = EventApp.cachedSessionUser();
  if (cachedUser) setWorkspaceUser(cachedUser);

  EventApp.setWorkspaceUser = setWorkspaceUser;
  EventApp.approvalStageForUser = approvalStageForUser;
})();
