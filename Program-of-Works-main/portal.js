const dataStatus = document.querySelector("#data-status");
const calendarLink = document.querySelector("#calendar-link");
const addProgramLink = document.querySelector("#add-program-link");
EventApp.showFlash(dataStatus);
EventApp.bindLogout(dataStatus);

function showNavigation(user) {
  EventApp.setWorkspaceUser(user);
  const isAdmin = user.role === "admin";
  const canSubmit = user.role === "department" &&
    !EventApp.approvalStageForUser(user);
  document.querySelector("#admin-review-link").hidden = !isAdmin;
  document.querySelector("#reviewed-link").hidden = !isAdmin;
  document.querySelector("#department-status-link").hidden = isAdmin;
  if (addProgramLink) addProgramLink.hidden = !canSubmit;
  if (calendarLink) calendarLink.hidden = false;
}

const cachedUser = EventApp.cachedSessionUser();
if (cachedUser) showNavigation(cachedUser);

EventApp.session()
  .then((user) => {
    if (!user) {
      window.location.replace("index.html");
      return;
    }

    showNavigation(user);
  })
  .catch((error) => {
    dataStatus.textContent = `Unable to check your sign-in: ${error.message}`;
  });
