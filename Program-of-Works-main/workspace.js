(function () {
  let activeUser = null;

  function setWorkspaceUser(user) {
    if (
      !user ||
      !["admin", "department"].includes(user.role) ||
      typeof user.username !== "string"
    ) return;
    activeUser = user;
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
})();
